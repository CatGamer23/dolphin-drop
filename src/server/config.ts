import {join, resolve} from "node:path";

/**
 * Supported runtime storage environment identifiers.
 */
export type AppEnv = "prod" | "test";

/**
 * Default relative URL path to the header institutional logo image.
 */
export const DEFAULT_BRAND_LOGO_URL = "/images/lemoyne-logo.svg";

/**
 * Built-in listing categories used when `CATEGORIES` is unset or yields no valid entries.
 */
export const DEFAULT_CATEGORIES = [
    "Electronics",
    "Keys & Cards",
    "Bags & Bottles",
    "Clothing",
    "Other",
] as const;

/**
 * Union of the built-in default category names.
 */
export type Category = (typeof DEFAULT_CATEGORIES)[number];

/**
 * Parses a finite numeric environment variable clamped to `[min, max]`.
 *
 * @param raw - Raw environment variable value.
 * @param fallback - Value returned when `raw` is unset, empty, non-finite, or below `min`.
 * @param min - Minimum accepted value.
 * @param max - Maximum value cap applied via clamping.
 * @returns The parsed and clamped number, or `fallback`.
 */
function parsePositiveNumber(
    raw: string | undefined,
    fallback: number,
    min = 0,
    max = Number.POSITIVE_INFINITY,
): number {
    if (raw === undefined || raw.trim() === "") return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < min) return fallback;
    return Math.min(max, n);
}

/**
 * Parses an integer environment variable clamped to `[min, max]`.
 *
 * @param raw - Raw environment variable value.
 * @param fallback - Value returned when `raw` is invalid or below `min`.
 * @param min - Minimum accepted value.
 * @param max - Maximum value cap applied via clamping.
 * @returns The floored integer result.
 */
function parsePositiveInt(
    raw: string | undefined,
    fallback: number,
    min = 1,
    max = Number.MAX_SAFE_INTEGER,
): number {
    return Math.floor(parsePositiveNumber(raw, fallback, min, max));
}

/**
 * Parses a comma-separated `CATEGORIES` environment value into unique category names.
 *
 * @param raw - Raw comma-separated category string.
 * @returns Deduplicated non-empty categories up to 48 characters each, or {@link DEFAULT_CATEGORIES}.
 */
function parseCategories(raw: string | undefined): readonly string[] {
    const list = (raw ?? "")
        .split(",")
        .map((c) => c.trim())
        .filter((c) => c.length > 0 && c.length <= 48);
    return list.length > 0 ? Array.from(new Set(list)) : DEFAULT_CATEGORIES;
}

/**
 * Active listing categories configured for the server.
 */
export const CATEGORIES: readonly string[] = parseCategories(
    process.env.CATEGORIES,
);

/**
 * Fast lookup set of valid category names derived from {@link CATEGORIES}.
 */
export const ALLOWED_CATEGORIES = new Set<string>(CATEGORIES);

/**
 * Absolute path to the repository root directory.
 */
export const PROJECT_ROOT = resolve(join(import.meta.dir, "..", ".."));

/**
 * Absolute path to the static frontend assets directory (`public/`).
 */
export const PUBLIC_DIR = join(PROJECT_ROOT, "public");

/**
 * TCP port the HTTP server binds to (from `PORT`, default `3000`).
 */
export const PORT = parsePositiveInt(process.env.PORT, 3000, 0, 65535);

/**
 * Display name of the application served to clients (from `APP_NAME`).
 */
export const APP_NAME = (process.env.APP_NAME ?? "").trim() || "Dolphin Drop";

/**
 * Application subtitle served to clients (from `APP_SUBTITLE`).
 */
export const APP_SUBTITLE =
    (process.env.APP_SUBTITLE ?? "").trim() || "Campus Safety — Lost & Found";

/**
 * Institution name used for branding alt text (from `CAMPUS_NAME`).
 */
export const CAMPUS_NAME =
    (process.env.CAMPUS_NAME ?? "").trim() || "Le Moyne College";

/**
 * Default number of listings returned per page (from `PAGE_SIZE`, clamped to `1..100`).
 */
export const PAGE_SIZE = parsePositiveInt(process.env.PAGE_SIZE, 36, 1, 100);

/**
 * Maximum photos allowed per listing (from `MAX_FILES_PER_ITEM`, clamped to `1..50`).
 */
export const MAX_FILES_PER_ITEM = parsePositiveInt(
    process.env.MAX_FILES_PER_ITEM,
    10,
    1,
    50,
);

/**
 * Maximum accepted raw upload size per image in megabytes (from `MAX_UPLOAD_MB`, clamped to `1..250`).
 */
export const MAX_UPLOAD_MB = parsePositiveNumber(
    process.env.MAX_UPLOAD_MB,
    50,
    1,
    250,
);

/**
 * Maximum accepted raw upload size per image in bytes, derived from {@link MAX_UPLOAD_MB}.
 */
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;

/**
 * Target compressed JPEG byte ceiling per stored image (from `TARGET_MAX_MB`, default `12` MB).
 */
export const TARGET_MAX_BYTES =
    parsePositiveNumber(process.env.TARGET_MAX_MB, 12, 0.5, 100) * 1024 * 1024;

/**
 * Maximum pixel dimension along either axis for stored full-size JPEGs (from `MAX_IMAGE_DIM`, default `2400`, clamped to `320..8000`).
 */
export const START_MAX_DIM = parsePositiveInt(
    process.env.MAX_IMAGE_DIM,
    2400,
    320,
    8000,
);

/**
 * Starting MozJPEG quality factor for stored full-size images (from `IMAGE_QUALITY`, clamped to `45..100`).
 */
export const IMAGE_QUALITY = parsePositiveInt(
    process.env.IMAGE_QUALITY,
    82,
    45,
    100,
);

/**
 * Maximum pixel dimension along either axis for generated thumbnails (from `THUMB_MAX_DIM`).
 */
export const THUMB_MAX_DIM = parsePositiveInt(
    process.env.THUMB_MAX_DIM,
    640,
    120,
    2000,
);

/**
 * MozJPEG quality factor for generated thumbnails (from `THUMB_QUALITY`, clamped to `45..100`).
 */
export const THUMB_QUALITY = parsePositiveInt(
    process.env.THUMB_QUALITY,
    78,
    45,
    100,
);

/**
 * Maximum concurrent image-processing workers per upload batch (from `UPLOAD_CONCURRENCY`).
 */
export const UPLOAD_CONCURRENCY = parsePositiveInt(
    process.env.UPLOAD_CONCURRENCY,
    3,
    1,
    16,
);

/**
 * Admin session lifetime in hours (from `SESSION_TTL_HOURS`, default `12`).
 */
export const SESSION_TTL_HOURS = parsePositiveNumber(
    process.env.SESSION_TTL_HOURS,
    12,
    0.1,
    720,
);

/**
 * Maximum concurrent active admin sessions kept in memory (from `MAX_SESSIONS`, default `64`).
 */
export const MAX_SESSIONS = parsePositiveInt(
    process.env.MAX_SESSIONS,
    64,
    1,
    1024,
);

/**
 * Login failure rate-limiting window in minutes (from `LOGIN_RATE_WINDOW_MINUTES`, default `15`).
 */
export const LOGIN_RATE_WINDOW_MINUTES = parsePositiveNumber(
    process.env.LOGIN_RATE_WINDOW_MINUTES,
    15,
    0.5,
    1440,
);

/**
 * Maximum failed login attempts per IP within the rate-limit window (from `MAX_LOGIN_FAILURES`).
 */
export const MAX_LOGIN_FAILURES = parsePositiveInt(
    process.env.MAX_LOGIN_FAILURES,
    10,
    1,
    200,
);

/**
 * Supported reverse-proxy IP trust modes derived from `TRUST_PROXY`.
 */
export type TrustProxyMode = "off" | "proxy" | "cloudflare";

/**
 * Resolves the reverse-proxy trust mode from `TRUST_PROXY`.
 *
 * @returns `"cloudflare"` when `TRUST_PROXY=cloudflare`, `"proxy"` when `"true"`, or `"off"` otherwise.
 */
export function getTrustProxyMode(): TrustProxyMode {
    const raw = (process.env.TRUST_PROXY ?? "").trim().toLowerCase();
    if (raw === "cloudflare") return "cloudflare";
    if (raw === "true") return "proxy";
    return "off";
}

/**
 * Checks whether proxy forwarding headers should be trusted for client IP resolution.
 *
 * @returns `true` when `TRUST_PROXY` is `"true"` or `"cloudflare"` (case-insensitive); otherwise `false`.
 */
export function getTrustProxy(): boolean {
    return getTrustProxyMode() !== "off";
}

/**
 * Returns the configured waiting period in hours after claiming a listing before deletion is allowed.
 *
 * @returns Delay in hours from `CLAIM_DELETE_DELAY_HOURS` (default `24`, clamped to `0..8760`).
 */
export function getClaimDeleteDelayHours(): number {
    return parsePositiveNumber(process.env.CLAIM_DELETE_DELAY_HOURS, 24, 0, 8760);
}

/**
 * Returns the claim-to-delete waiting period converted to milliseconds.
 *
 * @returns Rounded delay in milliseconds derived from {@link getClaimDeleteDelayHours}.
 */
export function getClaimDeleteDelayMs(): number {
    return Math.round(getClaimDeleteDelayHours() * 3600 * 1000);
}

/**
 * Validates and normalizes a relative same-origin logo path (e.g. `"/images/logo.svg"`).
 *
 * @param raw - Raw `BRAND_LOGO_URL` environment variable value.
 * @returns Safe relative path starting with `"/"`, or {@link DEFAULT_BRAND_LOGO_URL}.
 */
export function parseBrandLogoUrl(raw: string | undefined): string {
    const trimmed = (raw ?? "").trim();
    if (/^\/(?!\/)(?!.*\.\.)[a-zA-Z0-9._/-]{1,255}$/.test(trimmed)) {
        return trimmed;
    }
    return DEFAULT_BRAND_LOGO_URL;
}

/**
 * Returns the configured header logo path (from `BRAND_LOGO_URL`, default `/images/lemoyne-logo.svg`).
 *
 * @returns Validated same-origin logo URL path.
 */
export function getBrandLogoUrl(): string {
    return parseBrandLogoUrl(process.env.BRAND_LOGO_URL);
}

/**
 * Normalizes a 3- or 6-digit hex color string to lowercase `#rrggbb`, or returns `""` when invalid.
 *
 * @param raw - Raw hex color string such as `"#006838"` or `"#063"`.
 * @returns Normalized 7-character `#rrggbb` hex string, or `""` if unset/invalid.
 */
export function parseHexColor(raw: string | undefined): string {
    const trimmed = (raw ?? "").trim();
    if (!/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(trimmed)) {
        return "";
    }
    if (trimmed.length === 4) {
        const [, r, g, b] = trimmed;
        return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
    }
    return trimmed.toLowerCase();
}

/**
 * Returns the configured primary brand hex color (`BRAND_PRIMARY_COLOR`), or `""` when using CSS defaults.
 *
 * @returns Normalized `#rrggbb` primary color or `""`.
 */
export function getBrandPrimaryColor(): string {
    return parseHexColor(process.env.BRAND_PRIMARY_COLOR);
}

/**
 * Returns the configured accent brand hex color (`BRAND_ACCENT_COLOR`), or `""` when using CSS defaults.
 *
 * @returns Normalized `#rrggbb` accent color or `""`.
 */
export function getBrandAccentColor(): string {
    return parseHexColor(process.env.BRAND_ACCENT_COLOR);
}

/**
 * Public runtime configuration payload exposed by `GET /api/config`.
 */
export interface PublicConfig {
    /** Application title displayed in the header and page title. */
    appName: string;
    /** Subtitle describing the campus department or service. */
    appSubtitle: string;
    /** Institution name used for logo `alt` text. */
    campusName: string;
    /** Relative URL path to the header logo image. */
    brandLogoUrl: string;
    /** Ordered list of active listing categories. */
    categories: string[];
    /** Maximum number of photos permitted per listing. */
    maxFilesPerItem: number;
    /** Maximum raw upload size per photo in megabytes. */
    maxUploadMb: number;
    /** Maximum pixel dimension along either axis for full-size uploads. */
    maxImageDim: number;
    /** Default number of listings loaded per page. */
    pageSize: number;
    /** Hours required after marking an item claimed before deletion is allowed. */
    claimDeleteDelayHours: number;
}

/**
 * Builds the public configuration object safe to send to unauthenticated clients.
 *
 * @returns A fresh {@link PublicConfig} snapshot of server settings.
 */
export function getPublicConfig(): PublicConfig {
    return {
        appName: APP_NAME,
        appSubtitle: APP_SUBTITLE,
        campusName: CAMPUS_NAME,
        brandLogoUrl: getBrandLogoUrl(),
        categories: [...CATEGORIES],
        maxFilesPerItem: MAX_FILES_PER_ITEM,
        maxUploadMb: MAX_UPLOAD_MB,
        maxImageDim: START_MAX_DIM,
        pageSize: PAGE_SIZE,
        claimDeleteDelayHours: getClaimDeleteDelayHours(),
    };
}

/**
 * Resolves the active storage environment from `DOLPHIN_ENV`.
 *
 * @returns `"test"` when `DOLPHIN_ENV === "test"`, otherwise `"prod"`.
 */
export function resolveAppEnv(): AppEnv {
    return process.env.DOLPHIN_ENV === "test" ? "test" : "prod";
}

/**
 * Resolves the root directory for SQLite storage and uploaded images.
 *
 * @returns The resolved `DOLPHIN_DATA_DIR` path when set, or `data/<env>/` under {@link PROJECT_ROOT}.
 */
export function resolveDataDir(): string {
    const custom = (process.env.DOLPHIN_DATA_DIR ?? "").trim();
    if (custom) return resolve(custom);
    return join(PROJECT_ROOT, "data", resolveAppEnv());
}

/**
 * Resolved base directory for SQLite database and upload storage.
 */
export const DATA_DIR = resolveDataDir();

/**
 * Directory storing full-size compressed JPEG uploads.
 */
export const UPLOAD_DIR = resolve(join(DATA_DIR, "uploads"));

/**
 * Directory storing generated JPEG card thumbnails.
 */
export const THUMB_DIR = resolve(join(UPLOAD_DIR, "thumbs"));
