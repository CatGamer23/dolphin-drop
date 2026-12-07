import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { isAdminRequest, verifyAdminLogin } from "./auth";
import { deleteItemById, getItemById, insertItem, listItems } from "./db";
import { UPLOAD_DIR, saveCompressedImage } from "./images";

const CLIENT_DIR = join(import.meta.dir, "..", "client");
const PORT = Number(process.env.PORT || 3000);
const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024;
const MAX_FILES_PER_ITEM = 8;

function serveClientFile(relativePath: string, contentType: string): Response {
  const file = Bun.file(join(CLIENT_DIR, relativePath));
  return new Response(file, {
    headers: {
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
    },
  });
}

Bun.serve({
  port: PORT,
  maxRequestBodySize: MAX_UPLOAD_BYTES * MAX_FILES_PER_ITEM + 1024 * 1024,
  async fetch(req) {
    const url = new URL(req.url);
    const { pathname } = url;

    if (req.method === "GET" && pathname === "/") {
      return serveClientFile("index.html", "text/html; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/styles.css") {
      return serveClientFile("styles.css", "text/css; charset=utf-8");
    }
    if (req.method === "GET" && pathname === "/app.js") {
      return serveClientFile("app.js", "application/javascript; charset=utf-8");
    }

    if (req.method === "GET" && pathname.startsWith("/uploads/")) {
      const safeName = pathname
        .replace("/uploads/", "")
        .replace(/[^a-zA-Z0-9._-]/g, "");
      const file = Bun.file(join(UPLOAD_DIR, safeName));
      if (!(await file.exists())) {
        return new Response("Image not found", { status: 404 });
      }
      return new Response(file, {
        headers: {
          "Content-Type": "image/jpeg",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "public, max-age=86400",
        },
      });
    }

    if (req.method === "POST" && pathname === "/api/login") {
      const body = await req.json().catch(() => ({}));
      const token = verifyAdminLogin(body.password);
      if (!token) {
        return Response.json({ error: "Invalid password" }, { status: 401 });
      }
      return Response.json({ token });
    }

    if (req.method === "GET" && pathname === "/api/items") {
      return Response.json(listItems());
    }

    if (req.method === "POST" && pathname === "/api/items") {
      if (!isAdminRequest(req)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }

      try {
        const form = await req.formData();
        const title = String(form.get("title") || "").trim();
        const category = String(form.get("category") || "Other").trim();
        const location = String(form.get("location") || "").trim();
        const description = String(form.get("description") || "").trim();
        const rawPhotos = form.getAll("photos");

        if (!title || !location || !description) {
          return Response.json(
            { error: "Title, location, and description are required" },
            { status: 400 },
          );
        }

        const validFiles = rawPhotos
          .filter(
            (entry): entry is File => entry instanceof File && entry.size > 0,
          )
          .slice(0, MAX_FILES_PER_ITEM);

        const images: string[] = [];
        for (const file of validFiles) {
          const savedName = await saveCompressedImage(file);
          images.push(savedName);
        }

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
        return Response.json(record, { status: 201 });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Upload failed";
        return Response.json({ error: message }, { status: 400 });
      }
    }

    if (req.method === "DELETE" && pathname.startsWith("/api/items/")) {
      if (!isAdminRequest(req)) {
        return Response.json({ error: "Unauthorized" }, { status: 401 });
      }
      const id = pathname.split("/").pop() || "";
      const existing = getItemById(id);
      if (!existing) {
        return Response.json({ error: "Not found" }, { status: 404 });
      }

      for (const imgName of existing.images) {
        const safeImg = imgName.replace(/[^a-zA-Z0-9._-]/g, "");
        if (safeImg) {
          await unlink(join(UPLOAD_DIR, safeImg)).catch(() => {});
        }
      }

      deleteItemById(id);
      return new Response(null, { status: 204 });
    }

    return new Response("Not found", { status: 404 });
  },
});

console.log(`Dolphin Drop running on http://localhost:${PORT}`);
