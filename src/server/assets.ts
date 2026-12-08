import {createHash} from "node:crypto";
import {basename, join} from "node:path";
import {PUBLIC_DIR, resolveAppEnv} from "./config";

/**
 * In-memory representation of a cached or bundled static asset with precomputed ETag and gzip bytes.
 */
export interface CachedAsset {
    /** Raw uncompressed asset bytes. */
    bytes: Uint8Array<ArrayBuffer>;
    /** Precompressed gzip payload when smaller than `bytes`, or `null`. */
    gzipBytes: Uint8Array<ArrayBuffer> | null;
    /** Quoted content-hash `ETag` header value. */
    etag: string;
    /** Source file modification timestamp in milliseconds since the Unix epoch. */
    lastModified: number;
    /** MIME `Content-Type` header value. */
    contentType: string;
    /** `Cache-Control` directive string for the asset. */
    cacheControl: string;
}

/**
 * Minimum byte length required before precomputing gzip-compressed asset bytes.
 */
const GZIP_MIN_BYTES = 1024;

/**
 * Immutable long-lived `Cache-Control` directive used for content-hashed production bundles.
 */
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable";

/**
 * Ordered CSS stylesheets concatenated into the main application production bundle.
 */
const APP_CSS_FILES = ["tokens.css", "layout.css", "cards.css", "modals.css"];

/**
 * Ordered CSS stylesheets concatenated into the fullscreen gallery production bundle.
 */
const GALLERY_CSS_FILES = [...APP_CSS_FILES, "gallery.css"];

/**
 * Ordered client scripts concatenated into the main application production bundle.
 */
const APP_JS_FILES = [
    "api.js",
    "carousel.js",
    "uploader.js",
    "grid.js",
    "detail.js",
    "app.js",
];

/**
 * Ordered client scripts concatenated into the fullscreen gallery production bundle.
 */
const GALLERY_JS_FILES = ["api.js", "carousel.js", "gallery.js"];

/**
 * Cache of individual unbundled static files keyed by absolute filesystem path.
 */
const assetCache = new Map<string, CachedAsset>();

/**
 * Built production bundle map keyed by request pathname once initialization completes.
 */
let prodBundleMap: Map<string, CachedAsset> | null = null;

/**
 * In-flight singleton promise deduplicating concurrent production bundle builds.
 */
let prodBundlePromise: Promise<Map<string, CachedAsset>> | null = null;

/**
 * Determines whether an HTTP `Content-Type` is eligible for gzip compression.
 *
 * @param contentType - Response MIME type string.
 * @returns `true` for text, JavaScript, JSON, and SVG media types.
 */
export function isCompressibleType(contentType: string): boolean {
    const lower = contentType.toLowerCase();
    return (
        lower.startsWith("text/") ||
        lower.startsWith("application/javascript") ||
        lower.startsWith("application/json") ||
        lower.startsWith("image/svg+xml")
    );
}

/**
 * Computes a truncated 12-character SHA-256 hex digest for cache-busting and ETags.
 *
 * @param bytes - Input byte buffer.
 * @returns Lowercase 12-character hex digest.
 */
function shortHash(bytes: Uint8Array): string {
    return createHash("sha256").update(bytes).digest("hex").slice(0, 12);
}

/**
 * Constructs a {@link CachedAsset} entry, precompressing eligible payloads larger than {@link GZIP_MIN_BYTES}.
 *
 * @param bytes - Uncompressed asset payload.
 * @param contentType - MIME `Content-Type` string.
 * @param cacheControl - HTTP `Cache-Control` directive.
 * @param lastModified - Asset timestamp in milliseconds.
 * @returns Populated {@link CachedAsset} record.
 */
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

/**
 * Minifies an in-memory JavaScript source string using `Bun.build`, falling back to raw UTF-8 bytes on error.
 *
 * @param virtualName - Virtual filename hint passed to `Bun.build`.
 * @param code - JavaScript source text.
 * @param iife - When `true`, wraps and fully minifies as an IIFE bundle; otherwise preserves top-level identifiers.
 * @returns Minified (or fallback raw) UTF-8 asset bytes.
 */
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

/**
 * Minifies an in-memory CSS source string using `Bun.build`, falling back to raw UTF-8 bytes on error.
 *
 * @param virtualName - Virtual filename hint passed to `Bun.build`.
 * @param css - CSS stylesheet source text.
 * @returns Minified (or fallback raw) UTF-8 asset bytes.
 */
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

/**
 * Rewrites HTML stylesheet link groups and deferred script groups to point to single hashed bundle URLs.
 *
 * @param html - Source HTML document text.
 * @param cssUrl - Content-hashed CSS bundle URL.
 * @param jsUrl - Content-hashed JS bundle URL.
 * @returns Updated HTML document text.
 */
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

/**
 * Reads and concatenates an ordered list of files under a subdirectory of {@link PUBLIC_DIR}.
 *
 * @param dir - Subdirectory name inside `public/`.
 * @param files - Ordered filenames to read and join with newlines.
 * @returns Concatenated UTF-8 file contents.
 */
async function readJoinedFiles(dir: string, files: string[]): Promise<string> {
    const parts = await Promise.all(
        files.map((file) => Bun.file(join(PUBLIC_DIR, dir, file)).text()),
    );
    return parts.join("\n");
}

/**
 * Builds and caches minified, content-hashed CSS/JS bundles and rewritten HTML entrypoints for production.
 *
 * @returns A map from public route pathname to {@link CachedAsset}.
 */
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

    /**
     * Registers a content-hashed bundle entry in the production asset map.
     *
     * @param prefix - Route prefix before the hash suffix.
     * @param ext - Bundle file extension (`"css"` or `"js"`).
     * @param bytes - Minified bundle bytes.
     * @param contentType - MIME `Content-Type` header value.
     * @returns The generated hashed route URL.
     */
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

/**
 * Retrieves a prebuilt production bundle asset when running in `"prod"` mode.
 *
 * @param pathname - Requested URL pathname.
 * @returns The matching {@link CachedAsset} in production, or `null` in test mode or on miss.
 */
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

/**
 * Loads, caches, and optionally minifies a static file from disk under {@link PUBLIC_DIR}.
 *
 * @remarks
 * In `"prod"` mode, cached entries are served directly from memory; in `"test"` mode, entries
 * revalidate against `file.lastModified`.
 *
 * @param fullPath - Verified absolute filesystem path to the static asset.
 * @param contentType - MIME `Content-Type` header value.
 * @param cacheControl - HTTP `Cache-Control` directive.
 * @returns The {@link CachedAsset} if the file exists, or `null` otherwise.
 */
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
