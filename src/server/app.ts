import {resolveClientIp} from "./auth";
import {MAX_FILES_PER_ITEM, MAX_UPLOAD_BYTES, PORT, resolveAppEnv, UPLOAD_DIR,} from "./config";
import {db} from "./db/connection";
import {maybeCompressResponse, serveJpegFile, servePublicAsset, withSecurityHeaders,} from "./http";
import {ensureThumbnail, resolveSafeStoragePath} from "./images";
import {handleLogin, handleLogout, handleSession} from "./routes/auth";
import {
    handleAddItemPhotos,
    handleCreateItem,
    handleDeleteItem,
    handleDeleteItemPhoto,
    handleGetConfig,
    handleGetItem,
    handleGetItems,
    handleGetStats,
    handleUpdateItem,
} from "./routes/items";

/**
 * Handles `GET /health` and `GET /api/health` by checking SQLite database responsiveness.
 *
 * @returns A `200` health status JSON response with `Cache-Control: no-store`, or `503` if degraded.
 */
export function handleHealth(): Response {
    const headers = {"Cache-Control": "no-store"};
    try {
        const row = db.query("SELECT 1 AS ok").get() as { ok: number } | null;
        if (row?.ok !== 1) {
            return Response.json(
                {ok: false, status: "error", env: resolveAppEnv()},
                {status: 503, headers},
            );
        }
        return Response.json(
            {
                ok: true,
                status: "ok",
                env: resolveAppEnv(),
                uptimeSec: Math.round(process.uptime()),
            },
            {status: 200, headers},
        );
    } catch {
        return Response.json(
            {ok: false, status: "error", env: resolveAppEnv()},
            {status: 503, headers},
        );
    }
}

/**
 * Dispatches HTTP `GET` requests across public assets, stored photos, thumbnails, and API endpoints.
 *
 * @param req - Incoming HTTP `GET` request.
 * @param pathname - Normalized URL pathname.
 * @param url - Parsed request URL.
 * @returns Matched HTTP {@link Response}, or a `404` response if no route matched.
 */
async function routeGet(
    req: Request,
    pathname: string,
    url: URL,
): Promise<Response> {
    if (pathname === "/health" || pathname === "/api/health") {
        return handleHealth();
    }

    const staticAsset = await servePublicAsset(pathname, req);
    if (staticAsset) return staticAsset;

    if (pathname.startsWith("/thumbs/")) {
        const thumbPath = await ensureThumbnail(pathname.slice("/thumbs/".length));
        return thumbPath
            ? serveJpegFile(thumbPath)
            : new Response("Image not found", {status: 404});
    }

    if (pathname.startsWith("/uploads/")) {
        const safePath = resolveSafeStoragePath(
            UPLOAD_DIR,
            pathname.slice("/uploads/".length),
        );
        if (!safePath || !(await Bun.file(safePath).exists())) {
            return new Response("Image not found", {status: 404});
        }
        return serveJpegFile(safePath);
    }

    if (pathname === "/api/config") return handleGetConfig();
    if (pathname === "/api/session") return handleSession(req);
    if (pathname === "/api/stats") return handleGetStats();
    if (pathname === "/api/items") return handleGetItems(url);
    if (pathname.startsWith("/api/items/")) {
        return handleGetItem(pathname.slice("/api/items/".length));
    }

    return new Response("Not found", {status: 404});
}

/**
 * Dispatches HTTP `POST` requests to authentication and listing creation/photo endpoints.
 *
 * @param req - Incoming HTTP `POST` request.
 * @param pathname - Normalized URL pathname.
 * @param server - Running Bun server instance used to inspect peer IP addresses.
 * @returns Matched handler response (or promise), or `null` when no `POST` route matches.
 */
function routePost(
    req: Request,
    pathname: string,
    server: Bun.Server<unknown>,
): Promise<Response> | Response | null {
    if (pathname === "/api/login") {
        const clientIp = resolveClientIp(req, server.requestIP(req)?.address);
        return handleLogin(req, clientIp);
    }
    if (pathname === "/api/logout") {
        return handleLogout(req);
    }
    if (pathname === "/api/items") {
        return handleCreateItem(req);
    }
    const addPhotosMatch = pathname.match(/^\/api\/items\/([^/]+)\/photos$/);
    if (addPhotosMatch?.[1]) {
        return handleAddItemPhotos(req, addPhotosMatch[1]);
    }
    return null;
}

/**
 * Dispatches HTTP `DELETE` requests to photo removal and listing deletion handlers.
 *
 * @param req - Incoming HTTP `DELETE` request.
 * @param pathname - Normalized URL pathname.
 * @returns Promise resolving to the handler {@link Response}, or `null` when no `DELETE` route matches.
 */
function routeDelete(req: Request, pathname: string): Promise<Response> | null {
    const deletePhotoMatch = pathname.match(
        /^\/api\/items\/([^/]+)\/photos\/([^/]+)$/,
    );
    if (deletePhotoMatch?.[1] && deletePhotoMatch?.[2]) {
        let decodedName = deletePhotoMatch[2];
        try {
            decodedName = decodeURIComponent(deletePhotoMatch[2]);
        } catch {
            // Keep raw segment; sanitizeImageName will reject malformed strings
        }
        return handleDeleteItemPhoto(req, deletePhotoMatch[1], decodedName);
    }
    if (pathname.startsWith("/api/items/")) {
        return handleDeleteItem(req, pathname.slice("/api/items/".length));
    }
    return null;
}

/**
 * Routes an incoming HTTP request by method and pathname, returning a `404` response for unmatched routes.
 *
 * @param req - Incoming HTTP request.
 * @param server - Running Bun server instance.
 * @returns Promise resolving to the un-wrapped handler {@link Response}.
 */
async function routeRequest(
    req: Request,
    server: Bun.Server<unknown>,
): Promise<Response> {
    const url = new URL(req.url);
    const {pathname} = url;

    if (req.method === "GET") {
        return routeGet(req, pathname, url);
    }
    if (req.method === "POST") {
        return (await routePost(req, pathname, server)) ?? new Response("Not found", {status: 404});
    }
    if (req.method === "PATCH" && pathname.startsWith("/api/items/")) {
        return handleUpdateItem(req, pathname.slice("/api/items/".length));
    }
    if (req.method === "DELETE") {
        return (await routeDelete(req, pathname)) ?? new Response("Not found", {status: 404});
    }

    return new Response("Not found", {status: 404});
}

/**
 * Starts the Dolphin Drop `Bun.serve` HTTP server with gzip compression and strict security headers.
 *
 * @param port - TCP port to listen on (defaults to {@link PORT}, pass `0` for an ephemeral port).
 * @returns The active `Bun.Server` instance.
 */
export function startServer(port: number = PORT): Bun.Server<undefined> {
    return Bun.serve({
        port,
        maxRequestBodySize: MAX_UPLOAD_BYTES * MAX_FILES_PER_ITEM + 2 * 1024 * 1024,
        async fetch(req, server) {
            const response = await routeRequest(req, server);
            return withSecurityHeaders(await maybeCompressResponse(req, response));
        },
        error() {
            return withSecurityHeaders(
                new Response("Internal server error", {status: 500}),
            );
        },
    });
}
