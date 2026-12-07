import { join } from "node:path";
import {
  clearLoginFailures,
  getLoginRetryAfterSec,
  isAdminRequest,
  recordLoginFailure,
  revokeAdminSession,
  verifyAdminLogin,
} from "./auth";
import {
  MAX_FILES_PER_ITEM,
  MAX_UPLOAD_BYTES,
  PORT,
  PUBLIC_DIR,
} from "./config";
import {
  type SortOrder,
  deleteItemById,
  getItemById,
  getStats,
  insertItem,
  queryItems,
  updateItemImages,
} from "./db";
import {
  UPLOAD_DIR,
  deleteStoredImage,
  ensureThumbnail,
  resolveSafeStoragePath,
  saveCompressedImage,
} from "./images";

const UPLOAD_CONCURRENCY = 3;

const ALLOWED_CATEGORIES = new Set([
  "Electronics",
  "Keys & Cards",
  "Bags & Bottles",
  "Clothing",
  "Other",
]);
const SAFE_ITEM_ID = /^[a-zA-Z0-9_-]{1,64}$/;

const STATIC_ROUTES = new Map<string, { file: string; contentType: string }>([
  ["/", { file: "index.html", contentType: "text/html; charset=utf-8" }],
  [
    "/styles/main.css",
    { file: "styles/main.css", contentType: "text/css; charset=utf-8" },
  ],
  [
    "/scripts/theme.js",
    {
      file: "scripts/theme.js",
      contentType: "application/javascript; charset=utf-8",
    },
  ],
  [
    "/scripts/app.js",
    {
      file: "scripts/app.js",
      contentType: "application/javascript; charset=utf-8",
    },
  ],
]);

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' https://cdn.jsdelivr.net 'unsafe-eval'",
    "style-src 'self'",
    "img-src 'self' blob:",
    "connect-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; "),
};

function withSecurityHeaders(res: Response): Response {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!res.headers.has(key)) {
      res.headers.set(key, value);
    }
  }
  return res;
}

function servePublicFile(relativePath: string, contentType: string): Response {
  const file = Bun.file(join(PUBLIC_DIR, relativePath));
  return withSecurityHeaders(
    new Response(file, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "no-cache",
      },
    }),
  );
}

async function processPhotoBatch(files: File[]): Promise<string[]> {
  const saved: string[] = new Array(files.length);
  let cursor = 0;

  async function worker() {
    while (cursor < files.length) {
      const idx = cursor++;
      const file = files[idx];
      if (!file) continue;
      saved[idx] = await saveCompressedImage(file);
    }
  }

  try {
    const workers = Array.from(
      { length: Math.min(UPLOAD_CONCURRENCY, files.length) },
      () => worker(),
    );
    await Promise.all(workers);
    return saved.filter(Boolean);
  } catch (err) {
    await Promise.all(
      saved.filter(Boolean).map((name) => deleteStoredImage(name)),
    );
    throw err;
  }
}

export function startServer(port = PORT) {
  return Bun.serve({
    port,
    maxRequestBodySize: MAX_UPLOAD_BYTES * MAX_FILES_PER_ITEM + 2 * 1024 * 1024,
    async fetch(req, server) {
      const url = new URL(req.url);
      const { pathname } = url;

      if (req.method === "GET") {
        const staticAsset = STATIC_ROUTES.get(pathname);
        if (staticAsset) {
          return servePublicFile(staticAsset.file, staticAsset.contentType);
        }

        if (pathname.startsWith("/thumbs/")) {
          const thumbPath = await ensureThumbnail(
            pathname.slice("/thumbs/".length),
          );
          if (!thumbPath) {
            return withSecurityHeaders(
              new Response("Image not found", { status: 404 }),
            );
          }
          return withSecurityHeaders(
            new Response(Bun.file(thumbPath), {
              headers: {
                "Content-Type": "image/jpeg",
                "Cache-Control": "public, max-age=31536000, immutable",
              },
            }),
          );
        }

        if (pathname.startsWith("/uploads/")) {
          const safePath = resolveSafeStoragePath(
            UPLOAD_DIR,
            pathname.slice("/uploads/".length),
          );
          if (!safePath) {
            return withSecurityHeaders(
              new Response("Image not found", { status: 404 }),
            );
          }
          const file = Bun.file(safePath);
          if (!(await file.exists())) {
            return withSecurityHeaders(
              new Response("Image not found", { status: 404 }),
            );
          }
          return withSecurityHeaders(
            new Response(file, {
              headers: {
                "Content-Type": "image/jpeg",
                "Cache-Control": "public, max-age=31536000, immutable",
              },
            }),
          );
        }

        if (pathname === "/api/stats") {
          return withSecurityHeaders(Response.json(getStats()));
        }

        if (pathname === "/api/items") {
          const q = (url.searchParams.get("q") ?? "").slice(0, 120);
          const rawCat = url.searchParams.get("category") ?? "";
          const category = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : "";
          const sort = (url.searchParams.get("sort") ?? "newest") as SortOrder;
          const page = Number(url.searchParams.get("page") ?? 1);
          const limit = Number(url.searchParams.get("limit") ?? 36);
          return withSecurityHeaders(
            Response.json(queryItems({ q, category, sort, page, limit })),
          );
        }
      }

      if (req.method === "POST" && pathname === "/api/login") {
        const clientIp = server.requestIP(req)?.address ?? "local";
        const retryAfter = getLoginRetryAfterSec(clientIp);
        if (retryAfter > 0) {
          return withSecurityHeaders(
            Response.json(
              {
                error: `Too many failed attempts. Try again in ${retryAfter}s.`,
              },
              { status: 429, headers: { "Retry-After": String(retryAfter) } },
            ),
          );
        }

        const body = (await req.json().catch(() => ({}))) as {
          password?: unknown;
        };
        const token = verifyAdminLogin(body?.password);
        if (!token) {
          recordLoginFailure(clientIp);
          return withSecurityHeaders(
            Response.json({ error: "Invalid password" }, { status: 401 }),
          );
        }

        clearLoginFailures(clientIp);
        return withSecurityHeaders(Response.json({ token }));
      }

      if (req.method === "POST" && pathname === "/api/logout") {
        revokeAdminSession(req);
        return withSecurityHeaders(new Response(null, { status: 204 }));
      }

      if (req.method === "POST" && pathname === "/api/items") {
        if (!isAdminRequest(req)) {
          return withSecurityHeaders(
            Response.json({ error: "Unauthorized" }, { status: 401 }),
          );
        }

        try {
          const form = await req.formData();
          const title = String(form.get("title") ?? "").trim();
          const rawCategory = String(form.get("category") ?? "Other").trim();
          const category = ALLOWED_CATEGORIES.has(rawCategory)
            ? rawCategory
            : "Other";
          const location = String(form.get("location") ?? "").trim();
          const description = String(form.get("description") ?? "").trim();
          const rawPhotos = form.getAll("photos");

          if (!title || !location || !description) {
            return withSecurityHeaders(
              Response.json(
                { error: "Title, location, and description are required" },
                { status: 400 },
              ),
            );
          }

          if (
            title.length > 120 ||
            location.length > 120 ||
            description.length > 1000
          ) {
            return withSecurityHeaders(
              Response.json(
                {
                  error:
                    "Title/location max 120 chars; description max 1000 chars",
                },
                { status: 400 },
              ),
            );
          }

          const validFiles = rawPhotos.filter(
            (entry): entry is File => entry instanceof File && entry.size > 0,
          );

          if (validFiles.length > MAX_FILES_PER_ITEM) {
            return withSecurityHeaders(
              Response.json(
                { error: `Maximum ${MAX_FILES_PER_ITEM} photos per listing` },
                { status: 400 },
              ),
            );
          }

          const images = await processPhotoBatch(validFiles);

          const record = {
            id: crypto.randomUUID(),
            title,
            category,
            location,
            description,
            status: "Unclaimed" as const,
            images,
            created_at: new Date().toISOString(),
          };

          insertItem(record);
          return withSecurityHeaders(Response.json(record, { status: 201 }));
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : "Upload failed";
          return withSecurityHeaders(
            Response.json({ error: message }, { status: 400 }),
          );
        }
      }

      const addPhotosMatch = pathname.match(/^\/api\/items\/([^/]+)\/photos$/);
      if (req.method === "POST" && addPhotosMatch) {
        if (!isAdminRequest(req)) {
          return withSecurityHeaders(
            Response.json({ error: "Unauthorized" }, { status: 401 }),
          );
        }
        const id = addPhotosMatch[1] ?? "";
        if (!SAFE_ITEM_ID.test(id)) {
          return withSecurityHeaders(
            Response.json({ error: "Invalid item ID" }, { status: 400 }),
          );
        }

        const existing = getItemById(id);
        if (!existing) {
          return withSecurityHeaders(
            Response.json({ error: "Not found" }, { status: 404 }),
          );
        }

        try {
          const form = await req.formData();
          const rawPhotos = form.getAll("photos");
          const validFiles = rawPhotos.filter(
            (entry): entry is File => entry instanceof File && entry.size > 0,
          );

          if (validFiles.length === 0) {
            return withSecurityHeaders(
              Response.json(
                { error: "Select at least one valid photo to add" },
                { status: 400 },
              ),
            );
          }

          const remaining = MAX_FILES_PER_ITEM - existing.images.length;
          if (remaining <= 0) {
            return withSecurityHeaders(
              Response.json(
                { error: `Listing already has ${MAX_FILES_PER_ITEM} photos` },
                { status: 400 },
              ),
            );
          }

          if (validFiles.length > remaining) {
            return withSecurityHeaders(
              Response.json(
                {
                  error: `You can add up to ${remaining} more photo${remaining === 1 ? "" : "s"} to this listing`,
                },
                { status: 400 },
              ),
            );
          }

          const added = await processPhotoBatch(validFiles);
          const updatedImages = [...existing.images, ...added];
          updateItemImages(existing.id, updatedImages);
          return withSecurityHeaders(
            Response.json({ ...existing, images: updatedImages }),
          );
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : "Upload failed";
          return withSecurityHeaders(
            Response.json({ error: message }, { status: 400 }),
          );
        }
      }

      if (req.method === "DELETE" && pathname.startsWith("/api/items/")) {
        if (!isAdminRequest(req)) {
          return withSecurityHeaders(
            Response.json({ error: "Unauthorized" }, { status: 401 }),
          );
        }
        const id = pathname.slice("/api/items/".length);
        if (!SAFE_ITEM_ID.test(id)) {
          return withSecurityHeaders(
            Response.json({ error: "Invalid item ID" }, { status: 400 }),
          );
        }

        const existing = getItemById(id);
        if (!existing) {
          return withSecurityHeaders(
            Response.json({ error: "Not found" }, { status: 404 }),
          );
        }

        await Promise.all(
          existing.images.map((imgName) => deleteStoredImage(imgName)),
        );
        deleteItemById(id);
        return withSecurityHeaders(new Response(null, { status: 204 }));
      }

      return withSecurityHeaders(new Response("Not found", { status: 404 }));
    },
  });
}
