import {createHash} from "node:crypto";
import {basename, join} from "node:path";
import {
    DEFAULT_BRAND_LOGO_URL,
    getBrandAccentColor,
    getBrandLogoUrl,
    getBrandPrimaryColor,
    PUBLIC_DIR,
    resolveAppEnv,
} from "./config";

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
    /** Runtime branding signature active when the asset was built. */
    brandSignature?: string;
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
 * Parses a normalized `#rrggbb` hex color string into RGB channel values.
 *
 * @param hex - 7-character `#rrggbb` color string.
 * @returns `[r, g, b]` tuple in `0..255`.
 */
function hexToRgb(hex: string): [number, number, number] {
    return [
        Number.parseInt(hex.slice(1, 3), 16),
        Number.parseInt(hex.slice(3, 5), 16),
        Number.parseInt(hex.slice(5, 7), 16),
    ];
}

/**
 * Linearly blends a `#rrggbb` hex color toward a target `#rrggbb` color by `weight` (`0..1`).
 *
 * @param hex - Base `#rrggbb` color.
 * @param targetHex - Target `#rrggbb` color (e.g. `#000000` or `#ffffff`).
 * @param weight - Blend ratio in `[0, 1]`.
 * @returns Blended `#rrggbb` color string.
 */
function mixHex(hex: string, targetHex: string, weight: number): string {
    const [r1, g1, b1] = hexToRgb(hex);
    const [r2, g2, b2] = hexToRgb(targetHex);
    const channel = (a: number, b: number) =>
        Math.round(a + (b - a) * weight)
            .toString(16)
            .padStart(2, "0");
    return `#${channel(r1, r2)}${channel(g1, g2)}${channel(b1, b2)}`;
}

/**
 * Generates CSS custom property overrides for light and dark themes from configured brand colors.
 *
 * @param primaryHex - Normalized primary `#rrggbb` color or `""`.
 * @param accentHex - Normalized accent `#rrggbb` color or `""`.
 * @returns CSS override block to append to `tokens.css`, or `""` when neither color is set.
 */
export function buildBrandThemeCss(primaryHex: string, accentHex: string): string {
    if (!primaryHex && !accentHex) return "";

    const lightVars: string[] = [];
    const darkVars: string[] = [];

    if (primaryHex) {
        const [r, g, b] = hexToRgb(primaryHex);
        const darkPrimary = mixHex(primaryHex, "#000000", 0.25);
        const [dr, dg, db] = hexToRgb(darkPrimary);

        lightVars.push(
            `    --brand-green: ${primaryHex};`,
            `    --brand-green-deep: ${mixHex(primaryHex, "#000000", 0.25)};`,
            `    --brand-green-bright: ${mixHex(primaryHex, "#ffffff", 0.08)};`,
            `    --bg-glow: radial-gradient(ellipse 80% 45% at 50% -10%, rgba(${r}, ${g}, ${b}, 0.08), transparent);`,
        );
        darkVars.push(
            `    --brand-green: ${darkPrimary};`,
            `    --brand-green-deep: ${mixHex(primaryHex, "#000000", 0.48)};`,
            `    --brand-green-bright: ${mixHex(primaryHex, "#000000", 0.05)};`,
            `    --bg-glow: radial-gradient(ellipse 85% 50% at 50% -12%, rgba(${dr}, ${dg}, ${db}, 0.16), transparent);`,
        );
    }

    if (accentHex) {
        const [r, g, b] = hexToRgb(accentHex);
        const darkAccent = mixHex(accentHex, "#ffffff", 0.2);
        const [dar, dag, dab] = hexToRgb(darkAccent);

        lightVars.push(
            `    --brand-gold: ${accentHex};`,
            `    --brand-gold-hover: ${mixHex(accentHex, "#000000", 0.12)};`,
            `    --brand-gold-soft: rgba(${r}, ${g}, ${b}, 0.14);`,
            `    --link-color: ${mixHex(accentHex, "#000000", 0.24)};`,
            `    --focus-ring: rgba(${r}, ${g}, ${b}, 0.45);`,
        );
        darkVars.push(
            `    --brand-gold: ${darkAccent};`,
            `    --brand-gold-hover: ${mixHex(accentHex, "#ffffff", 0.32)};`,
            `    --brand-gold-soft: rgba(${dar}, ${dag}, ${dab}, 0.15);`,
            `    --link-color: var(--brand-gold);`,
            `    --focus-ring: rgba(${dar}, ${dag}, ${dab}, 0.45);`,
        );
    }

    return [
        ":root, :root[data-theme=\"light\"] {",
        ...lightVars,
        "}",
        ":root[data-theme=\"dark\"] {",
        ...darkVars,
        "}",
    ].join("\n");
}

/**
 * Returns a cache-invalidation signature for the active brand logo and theme color configuration.
 *
 * @returns Null-delimited branding signature string.
 */
function getBrandSignature(): string {
    return `${getBrandLogoUrl()}\0${getBrandPrimaryColor()}\0${getBrandAccentColor()}`;
}

/**
 * Appends runtime brand theme CSS overrides onto `tokens.css` when `BRAND_PRIMARY_COLOR` or `BRAND_ACCENT_COLOR` is set.
 *
 * @param css - Raw `tokens.css` contents.
 * @returns Original or augmented CSS string.
 */
function applyBrandOverridesToTokensCss(css: string): string {
    const brandCss = buildBrandThemeCss(
        getBrandPrimaryColor(),
        getBrandAccentColor(),
    );
    return brandCss ? `${css}\n${brandCss}` : css;
}

/**
 * Replaces the default header logo path in `index.html` when `BRAND_LOGO_URL` is customized.
 *
 * @param html - Raw `index.html` contents.
 * @returns Original or rewritten HTML string.
 */
function applyBrandOverridesToIndexHtml(html: string): string {
    const logoUrl = getBrandLogoUrl();
    if (logoUrl === DEFAULT_BRAND_LOGO_URL) return html;
    return html.replace(`src="${DEFAULT_BRAND_LOGO_URL}"`, `src="${logoUrl}"`);
}

/**
 * Constructs a {@link CachedAsset} entry, precompressing eligible payloads larger than {@link GZIP_MIN_BYTES}.
 *
 * @param bytes - Uncompressed asset payload.
 * @param contentType - MIME `Content-Type` string.
 * @param cacheControl - HTTP `Cache-Control` directive.
 * @param lastModified - Asset timestamp in milliseconds.
 * @param brandSignature - Optional branding signature active when the asset was built.
 * @returns Populated {@link CachedAsset} record.
 */
function buildCachedAsset(
    bytes: Uint8Array<ArrayBuffer>,
    contentType: string,
    cacheControl: string,
    lastModified: number,
    brandSignature?: string,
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
        brandSignature,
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
        files.map(async (file) => {
            const text = await Bun.file(join(PUBLIC_DIR, dir, file)).text();
            return dir === "styles" && file === "tokens.css"
                ? applyBrandOverridesToTokensCss(text)
                : text;
        }),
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

    const brandedIndexHtml = applyBrandOverridesToIndexHtml(indexHtmlRaw);
    const indexBytes = new Uint8Array(
        new TextEncoder().encode(rewriteHtmlAssets(brandedIndexHtml, appCssUrl, appJsUrl)),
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
 * revalidate against `file.lastModified` and the active brand configuration signature.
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

    const brandSignature = getBrandSignature();
    const lastModified = file.lastModified;
    if (
        cached &&
        cached.lastModified === lastModified &&
        cached.brandSignature === brandSignature
    ) {
        return cached;
    }

    const name = basename(fullPath);
    let bytes = new Uint8Array(await file.arrayBuffer());
    if (name === "tokens.css") {
        const updatedCss = applyBrandOverridesToTokensCss(
            new TextDecoder().decode(bytes),
        );
        bytes = new Uint8Array(new TextEncoder().encode(updatedCss));
    } else if (name === "index.html") {
        const updatedHtml = applyBrandOverridesToIndexHtml(
            new TextDecoder().decode(bytes),
        );
        bytes = new Uint8Array(new TextEncoder().encode(updatedHtml));
    }

    if (isProd) {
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

    const next = buildCachedAsset(
        bytes,
        contentType,
        cacheControl,
        lastModified,
        brandSignature,
    );
    assetCache.set(fullPath, next);
    return next;
}
