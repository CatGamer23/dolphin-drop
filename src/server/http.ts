import {join, resolve, sep} from "node:path";
import {PUBLIC_DIR} from "./config";

const SAFE_CSS_ASSET = /^\/styles\/([a-z0-9_-]{1,64}\.css)$/;
const SAFE_JS_ASSET = /^\/scripts\/([a-z0-9_-]{1,64}\.js)$/;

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

export function withSecurityHeaders(res: Response): Response {
    for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
        if (!res.headers.has(key)) {
            res.headers.set(key, value);
        }
    }
    return res;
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
): Promise<Response | null> {
    let relativePath: string | null = null;
    let contentType = "";

    if (pathname === "/") {
        relativePath = "index.html";
        contentType = "text/html; charset=utf-8";
    } else {
        const cssMatch = pathname.match(SAFE_CSS_ASSET);
        const jsMatch = pathname.match(SAFE_JS_ASSET);
        if (cssMatch?.[1]) {
            relativePath = join("styles", cssMatch[1]);
            contentType = "text/css; charset=utf-8";
        } else if (jsMatch?.[1]) {
            relativePath = join("scripts", jsMatch[1]);
            contentType = "application/javascript; charset=utf-8";
        }
    }

    if (!relativePath) return null;

    const fullPath = resolve(PUBLIC_DIR, relativePath);
    if (!fullPath.startsWith(PUBLIC_DIR + sep)) return null;

    const file = Bun.file(fullPath);
    if (!(await file.exists())) return null;

    return new Response(file, {
        headers: {
            "Content-Type": contentType,
            "Cache-Control": "no-cache",
        },
    });
}

export function serveJpegFile(filePath: string): Response {
    return new Response(Bun.file(filePath), {
        headers: {
            "Content-Type": "image/jpeg",
            "Cache-Control": "public, max-age=31536000, immutable",
        },
    });
}
