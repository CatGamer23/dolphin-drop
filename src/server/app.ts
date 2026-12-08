import {resolveClientIp} from "./auth";
import {MAX_FILES_PER_ITEM, MAX_UPLOAD_BYTES, PORT, UPLOAD_DIR,} from "./config";
import {
    maybeCompressResponse,
    serveJpegFile,
    servePublicAsset,
    withSecurityHeaders,
} from "./http";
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

async function routeGet(
    req: Request,
    pathname: string,
    url: URL,
): Promise<Response> {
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
