import {createHash} from "node:crypto";
import {basename, join} from "node:path";
import {PUBLIC_DIR, resolveAppEnv} from "./config";

export interface CachedAsset {
    bytes: Uint8Array<ArrayBuffer>;
    gzipBytes: Uint8Array<ArrayBuffer> | null;
    etag: string;
    lastModified: number;
    contentType: string;
    cacheControl: string;
}

const GZIP_MIN_BYTES = 1024;
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

const APP_CSS_FILES = ["tokens.css", "layout.css", "cards.css", "modals.css"];
const GALLERY_CSS_FILES = [...APP_CSS_FILES, "gallery.css"];
const APP_JS_FILES = [
    "api.js",
    "carousel.js",
    "uploader.js",
    "grid.js",
    "detail.js",
    "app.js",
];
const GALLERY_JS_FILES = ["api.js", "carousel.js", "gallery.js"];

const assetCache = new Map<string, CachedAsset>();
let prodBundleMap: Map<string, CachedAsset> | null = null;
let prodBundlePromise: Promise<Map<string, CachedAsset>> | null = null;

export function isCompressibleType(contentType: string): boolean {
    const lower = contentType.toLowerCase();
    return (
        lower.startsWith("text/") ||
        lower.startsWith("application/javascript") ||
        lower.startsWith("application/json") ||
        lower.startsWith("image/svg+xml")
    );
}

function shortHash(bytes: Uint8Array): string {
    return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}

function buildCachedAsset(
    bytes: Uint8Array<ArrayBuffer>,
    contentType: string,
    cacheControl: string,
    lastModified: number,
): CachedAsset {
    let gzipBytes: Uint8Array<ArrayBuffer> | null = null;
    if (bytes.byteLength >= GZIP_MIN_BYTES && isCompressibleType(contentType)) {
        const compressed = Bun.gzipSync(bytes);
        if (compressed.byteLength < bytes.byteLength) {
            gzipBytes = compressed;
        }
    }
    return {
        bytes,
        gzipBytes,
        etag: `"${shortHash(bytes)}"`,
        lastModified,
        contentType,
        cacheControl,
    };
}

async function minifyVirtualJs(
    virtualName: string,
    code: string,
    iife: boolean,
): Promise<Uint8Array<ArrayBuffer>> {
    try {
        const result = await Bun.build({
            entrypoints: [`/${virtualName}`],
            files: {[`/${virtualName}`]: code},
            format: iife ? "iife" : "esm",
            minify: iife
                ? true
                : {whitespace: true, syntax: true, identifiers: false},
            target: "browser",
        });
        const output = result.outputs[0];
        if (result.success && output) {
            return new Uint8Array(await output.arrayBuffer());
        }
    } catch {
        // Fall back to unminified source
    }
    return new Uint8Array(new TextEncoder().encode(code));
}

async function minifyVirtualCss(
    virtualName: string,
    css: string,
): Promise<Uint8Array<ArrayBuffer>> {
    try {
        const result = await Bun.build({
            entrypoints: [`/${virtualName}`],
            files: {[`/${virtualName}`]: css},
            minify: true,
        });
        const output = result.outputs[0];
        if (result.success && output) {
            return new Uint8Array(await output.arrayBuffer());
        }
    } catch {
        // Fall back to unminified source
    }
    return new Uint8Array(new TextEncoder().encode(css));
}

function rewriteHtmlAssets(html: string, cssUrl: string, jsUrl: string): string {
    return html
        .replace(
            /(?:[ \t]*<link\b[^>]*rel="stylesheet"[^>]*>\r?\n?)+/,
            `    <link href="${cssUrl}" rel="stylesheet"/>\n`,
        )
        .replace(
            /(?:[ \t]*<script\b[^>]*\bdefer\b[^>]*><\/script>\r?\n?)+/,
            `    <script defer src="${jsUrl}"></script>\n`,
        );
}

async function readJoinedFiles(dir: string, files: string[]): Promise<string> {
    const parts = await Promise.all(
        files.map((file) => Bun.file(join(PUBLIC_DIR, dir, file)).text()),
    );
    return parts.join("\n");
}

async function buildProdBundles(): Promise<Map<string, CachedAsset>> {
    const [
        appCssRaw,
        galleryCssRaw,
        appJsRaw,
        galleryJsRaw,
        indexHtmlRaw,
        galleryHtmlRaw,
    ] = await Promise.all([
        readJoinedFiles("styles", APP_CSS_FILES),
        readJoinedFiles("styles", GALLERY_CSS_FILES),
        readJoinedFiles("scripts", APP_JS_FILES),
        readJoinedFiles("scripts", GALLERY_JS_FILES),
        Bun.file(join(PUBLIC_DIR, "index.html")).text(),
        Bun.file(join(PUBLIC_DIR, "gallery.html")).text(),
    ]);

    const [appCssBytes, galleryCssBytes, appJsBytes, galleryJsBytes] =
        await Promise.all([
            minifyVirtualCss("app.css", appCssRaw),
            minifyVirtualCss("gallery.css", galleryCssRaw),
            minifyVirtualJs("app.js", appJsRaw, true),
            minifyVirtualJs("gallery.js", galleryJsRaw, true),
        ]);

    const now = Date.now();
    const map = new Map<string, CachedAsset>();

    const registerBundle = (
        prefix: string,
        ext: "css" | "js",
        bytes: Uint8Array<ArrayBuffer>,
        contentType: string,
    ): string => {
        const url = `${prefix}-${shortHash(bytes)}.${ext}`;
        const asset = buildCachedAsset(bytes, contentType, IMMUTABLE_CACHE, now);
        map.set(url, asset);
        return url;
    };

    const appCssUrl = registerBundle(
        "/styles/app-bundle",
        "css",
        appCssBytes,
        "text/css; charset=utf-8",
    );
    const galleryCssUrl = registerBundle(
        "/styles/gallery-bundle",
        "css",
        galleryCssBytes,
        "text/css; charset=utf-8",
    );
    const appJsUrl = registerBundle(
        "/scripts/app-bundle",
        "js",
        appJsBytes,
        "application/javascript; charset=utf-8",
    );
    const galleryJsUrl = registerBundle(
        "/scripts/gallery-bundle",
        "js",
        galleryJsBytes,
        "application/javascript; charset=utf-8",
    );

    const indexBytes = new Uint8Array(
        new TextEncoder().encode(rewriteHtmlAssets(indexHtmlRaw, appCssUrl, appJsUrl)),
    );
    const galleryHtmlBytes = new Uint8Array(
        new TextEncoder().encode(
            rewriteHtmlAssets(galleryHtmlRaw, galleryCssUrl, galleryJsUrl),
        ),
    );

    map.set(
        "/",
        buildCachedAsset(indexBytes, "text/html; charset=utf-8", "no-cache", now),
    );
    const galleryAsset = buildCachedAsset(
        galleryHtmlBytes,
        "text/html; charset=utf-8",
        "no-cache",
        now,
    );
    map.set("/gallery", galleryAsset);
    map.set("/gallery.html", galleryAsset);

    return map;
}

export async function getProdBundleAsset(
    pathname: string,
): Promise<CachedAsset | null> {
    if (resolveAppEnv() !== "prod") return null;
    if (!prodBundleMap) {
        if (!prodBundlePromise) {
            prodBundlePromise = buildProdBundles().then((built) => {
                prodBundleMap = built;
                return built;
            });
        }
        await prodBundlePromise;
    }
    return prodBundleMap?.get(pathname) ?? null;
}

export async function loadPublicAsset(
    fullPath: string,
    contentType: string,
    cacheControl: string,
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

    let bytes = new Uint8Array(await file.arrayBuffer());
    if (isProd) {
        const name = basename(fullPath);
        if (name.endsWith(".js")) {
            bytes = await minifyVirtualJs(
                name,
                new TextDecoder().decode(bytes),
                false,
            );
        } else if (name.endsWith(".css")) {
            bytes = await minifyVirtualCss(name, new TextDecoder().decode(bytes));
        }
    }

    const next = buildCachedAsset(bytes, contentType, cacheControl, lastModified);
    assetCache.set(fullPath, next);
    return next;
}
