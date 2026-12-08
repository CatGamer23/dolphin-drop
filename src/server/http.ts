import {createHash} from "node:crypto";
import {join, resolve, sep} from "node:path";
import {PUBLIC_DIR, resolveAppEnv} from "./config";

const SAFE_CSS_ASSET = /^\/styles\/([a-z0-9_-]{1,64}\.css)$/;
const SAFE_JS_ASSET = /^\/scripts\/([a-z0-9_-]{1,64}\.js)$/;
const SAFE_IMG_ASSET = /^\/images\/([a-z0-9_-]{1,64}\.(svg|png|ico))$/;

const IMAGE_MIME_TYPES: Record<string, string> = {
    svg: "image/svg+xml; charset=utf-8",
    png: "image/png",
    ico: "image/x-icon",
};

const SECURITY_HEADERS: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": [
        "default-src 'self'",
        "script-src 'self'",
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

interface CachedAsset {
    bytes: Uint8Array<ArrayBuffer>;
    gzipBytes: Uint8Array<ArrayBuffer> | null;
    etag: string;
    lastModified: number;
}

const assetCache = new Map<string, CachedAsset>();
const GZIP_MIN_BYTES = 1024;

function isCompressibleType(contentType: string): boolean {
    const lower = contentType.toLowerCase();
    return (
        lower.startsWith("text/") ||
        lower.startsWith("application/javascript") ||
        lower.startsWith("application/json") ||
        lower.startsWith("image/svg+xml")
    );
}

function acceptsGzip(req?: Request): boolean {
    if (!req) return false;
    return (req.headers.get("accept-encoding") ?? "")
        .toLowerCase()
        .includes("gzip");
}

function computeEtag(bytes: Uint8Array): string {
    const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
    return `"${hash}"`;
}

function etagMatches(header: string | null, etag: string): boolean {
    if (!header) return false;
    if (header.trim() === "*") return true;
    return header
        .split(",")
        .map((part) => part.trim().replace(/^W\//, ""))
        .includes(etag);
}

async function loadPublicAsset(
    fullPath: string,
    contentType: string,
): Promise<CachedAsset | null> {
    const cached = assetCache.get(fullPath);
    const isProd = resolveAppEnv() === "prod";
    if (cached && isProd) {
        return cached;
    }

    const file = Bun.file(fullPath);
    if (!(await file.exists())) {
        assetCache.delete(fullPath);
        return null;
    }

    const lastModified = file.lastModified;
    if (cached && cached.lastModified === lastModified) {
        return cached;
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    let gzipBytes: Uint8Array<ArrayBuffer> | null = null;
    if (bytes.byteLength >= GZIP_MIN_BYTES && isCompressibleType(contentType)) {
        const compressed = Bun.gzipSync(bytes);
        if (compressed.byteLength < bytes.byteLength) {
            gzipBytes = compressed;
        }
    }

    const next: CachedAsset = {
        bytes,
        gzipBytes,
        etag: computeEtag(bytes),
        lastModified,
    };
    assetCache.set(fullPath, next);
    return next;
}

export function withSecurityHeaders(res: Response): Response {
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
        if (!res.headers.has(key)) {
            res.headers.set(key, value);
        }
    }
    return res;
}

export async function maybeCompressResponse(
    req: Request,
    res: Response,
): Promise<Response> {
    if (
        res.status !== 200 ||
        res.headers.has("Content-Encoding") ||
        !acceptsGzip(req)
    ) {
        return res;
    }
    const contentType = res.headers.get("Content-Type") ?? "";
    if (!isCompressibleType(contentType)) {
        return res;
    }

    const raw = new Uint8Array(await res.arrayBuffer());
    if (raw.byteLength < GZIP_MIN_BYTES) {
        return new Response(raw, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
        });
    }

    const compressed = Bun.gzipSync(raw);
    const headers = new Headers(res.headers);
    headers.delete("Content-Length");
    if (compressed.byteLength < raw.byteLength) {
        headers.set("Content-Encoding", "gzip");
        headers.set("Vary", "Accept-Encoding");
        return new Response(compressed, {
            status: res.status,
            statusText: res.statusText,
            headers,
        });
    }
    return new Response(raw, {
        status: res.status,
        statusText: res.statusText,
        headers,
    });
}

export function jsonError(
    error: string,
    status: number,
    headers?: HeadersInit,
): Response {
    return Response.json({error}, {status, headers});
}

export async function servePublicAsset(
    pathname: string,
    req?: Request,
): Promise<Response | null> {
    let relativePath: string | null = null;
    let contentType = "";
    let cacheControl = "no-cache";

    if (pathname === "/") {
        relativePath = "index.html";
        contentType = "text/html; charset=utf-8";
    } else if (pathname === "/gallery" || pathname === "/gallery.html") {
        relativePath = "gallery.html";
        contentType = "text/html; charset=utf-8";
    } else if (pathname === "/favicon.ico") {
        relativePath = "favicon.ico";
        contentType = "image/x-icon";
        cacheControl = "public, max-age=86400";
    } else {
        const cssMatch = pathname.match(SAFE_CSS_ASSET);
        const jsMatch = pathname.match(SAFE_JS_ASSET);
        const imgMatch = pathname.match(SAFE_IMG_ASSET);
        if (cssMatch?.[1]) {
            relativePath = join("styles", cssMatch[1]);
            contentType = "text/css; charset=utf-8";
        } else if (jsMatch?.[1]) {
            relativePath = join("scripts", jsMatch[1]);
            contentType = "application/javascript; charset=utf-8";
        } else if (imgMatch?.[1] && imgMatch[2]) {
            relativePath = join("images", imgMatch[1]);
            contentType = IMAGE_MIME_TYPES[imgMatch[2]] ?? "application/octet-stream";
            cacheControl = "public, max-age=86400";
        }
    }

    if (!relativePath) return null;

    const fullPath = resolve(PUBLIC_DIR, relativePath);
    if (!fullPath.startsWith(PUBLIC_DIR + sep)) return null;

    const asset = await loadPublicAsset(fullPath, contentType);
    if (!asset) return null;

    if (etagMatches(req?.headers.get("if-none-match") ?? null, asset.etag)) {
        return new Response(null, {
            status: 304,
            headers: {
                ETag: asset.etag,
                "Cache-Control": cacheControl,
            },
        });
    }

    const headers: Record<string, string> = {
        "Content-Type": contentType,
        "Cache-Control": cacheControl,
        ETag: asset.etag,
    };

    if (asset.gzipBytes && acceptsGzip(req)) {
        headers["Content-Encoding"] = "gzip";
        headers.Vary = "Accept-Encoding";
        return new Response(asset.gzipBytes, {headers});
    }

    return new Response(asset.bytes, {headers});
}

export function serveJpegFile(filePath: string): Response {
    return new Response(Bun.file(filePath), {
        headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "public, max-age=31536000, immutable",
        },
    });
}
