import {join, resolve, sep} from "node:path";
import {type CachedAsset, getProdBundleAsset, isCompressibleType, loadPublicAsset,} from "./assets";
import {PUBLIC_DIR} from "./config";

/**
 * Allowed pattern for public CSS asset paths under `/styles/`.
 */
const SAFE_CSS_ASSET = /^\/styles\/([a-z0-9_-]{1,64}\.css)$/;

/**
 * Allowed pattern for public JavaScript asset paths under `/scripts/`.
 */
const SAFE_JS_ASSET = /^\/scripts\/([a-z0-9_-]{1,64}\.js)$/;

/**
 * Allowed pattern for public image asset paths under `/images/`.
 */
const SAFE_IMG_ASSET = /^\/images\/([a-z0-9_-]{1,64}\.(svg|png|ico))$/;

/**
 * Lookup table mapping supported static image file extensions to HTTP `Content-Type` strings.
 */
const IMAGE_MIME_TYPES: Record<string, string> = {
    svg: "image/svg+xml; charset=utf-8",
    png: "image/png",
    ico: "image/x-icon",
};

/**
 * Default strict HTTP security headers applied to every outgoing response.
 */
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

/**
 * Minimum response body size in bytes before dynamic gzip compression is attempted.
 */
const GZIP_MIN_BYTES = 1024;

/**
 * Checks whether an incoming request advertises `gzip` in its `Accept-Encoding` header.
 *
 * @param req - Optional HTTP request object.
 * @returns `true` if `req` accepts gzip encoding.
 */
function acceptsGzip(req?: Request): boolean {
    if (!req) return false;
    return (req.headers.get("accept-encoding") ?? "")
        .toLowerCase()
        .includes("gzip");
}

/**
 * Evaluates whether an `If-None-Match` header value matches the asset's ETag.
 *
 * @param header - Raw `If-None-Match` request header value.
 * @param etag - Quoted strong ETag string of the target asset.
 * @returns `true` if the header is `"*"` or contains a matching strong/weak ETag.
 */
function etagMatches(header: string | null, etag: string): boolean {
    if (!header) return false;
    if (header.trim() === "*") return true;
    return header
        .split(",")
        .map((part) => part.trim().replace(/^W\//, ""))
        .includes(etag);
}

/**
 * Builds an HTTP `200` or `304 Not Modified` response for a {@link CachedAsset}.
 *
 * @param asset - Cached static asset metadata and byte buffers.
 * @param req - Optional request inspected for `If-None-Match` and `Accept-Encoding`.
 * @returns A constructed HTTP {@link Response}.
 */
function buildAssetResponse(asset: CachedAsset, req?: Request): Response {
    if (etagMatches(req?.headers.get("if-none-match") ?? null, asset.etag)) {
        return new Response(null, {
            status: 304,
            headers: {
                ETag: asset.etag,
                "Cache-Control": asset.cacheControl,
            },
        });
    }

    const headers: Record<string, string> = {
        "Content-Type": asset.contentType,
        "Cache-Control": asset.cacheControl,
        ETag: asset.etag,
    };

    if (asset.gzipBytes && acceptsGzip(req)) {
        headers["Content-Encoding"] = "gzip";
        headers.Vary = "Accept-Encoding";
        return new Response(asset.gzipBytes, {headers});
    }

    return new Response(asset.bytes, {headers});
}

/**
 * Applies default strict security headers onto `res` without overwriting existing headers.
 *
 * @param res - Outgoing HTTP response to mutate.
 * @returns The same response instance with security headers ensured.
 */
export function withSecurityHeaders(res: Response): Response {
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
        if (!res.headers.has(key)) {
            res.headers.set(key, value);
        }
    }
    return res;
}

/**
 * Gzip-compresses eligible `200` responses when the client accepts `gzip` and compression shrinks the payload.
 *
 * @param req - Incoming HTTP request checked for `Accept-Encoding`.
 * @param res - Outgoing HTTP response.
 * @returns Either the original response or a cloned response with compressed bytes and `Content-Encoding: gzip`.
 */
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

/**
 * Creates a JSON error response formatted as `{ error }`.
 *
 * @param error - Human-readable error message.
 * @param status - HTTP status code.
 * @param headers - Optional extra response headers (such as `Retry-After`).
 * @returns A JSON {@link Response} with the given status code.
 */
export function jsonError(
    error: string,
    status: number,
    headers?: HeadersInit,
): Response {
    return Response.json({error}, {status, headers});
}

/**
 * Resolves and serves an allowlisted public static asset or production bundle.
 *
 * @param pathname - Request URL pathname.
 * @param req - Optional request used for ETag and gzip negotiation.
 * @returns A matching static asset response, or `null` when the path is unrecognized, unsafe, or missing.
 */
export async function servePublicAsset(
    pathname: string,
    req?: Request,
): Promise<Response | null> {
    const bundled = await getProdBundleAsset(pathname);
    if (bundled) {
        return buildAssetResponse(bundled, req);
    }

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

    const asset = await loadPublicAsset(fullPath, contentType, cacheControl);
    return asset ? buildAssetResponse(asset, req) : null;
}

/**
 * Serves a JPEG file from disk with immutable one-year caching headers.
 *
 * @param filePath - Verified filesystem path to the JPEG file.
 * @returns A streaming {@link Response} with `Content-Type: image/jpeg`.
 */
export function serveJpegFile(filePath: string): Response {
    return new Response(Bun.file(filePath), {
        headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "public, max-age=31536000, immutable",
        },
    });
}
