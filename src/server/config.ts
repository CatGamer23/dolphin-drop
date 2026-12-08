import {join, resolve} from "node:path";

export type AppEnv = "production" | "test";

export const DEFAULT_CATEGORIES = [
    "Electronics",
    "Keys & Cards",
    "Bags & Bottles",
    "Clothing",
    "Other",
] as const;

export type Category = (typeof DEFAULT_CATEGORIES)[number];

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

function parsePositiveInt(
    raw: string | undefined,
    fallback: number,
    min = 1,
    max = Number.MAX_SAFE_INTEGER,
): number {
    return Math.floor(parsePositiveNumber(raw, fallback, min, max));
}

function parseCategories(raw: string | undefined): readonly string[] {
    const list = (raw ?? "")
        .split(",")
        .map((c) => c.trim())
        .filter((c) => c.length > 0 && c.length <= 48);
    return list.length > 0 ? Array.from(new Set(list)) : DEFAULT_CATEGORIES;
}

export const CATEGORIES: readonly string[] = parseCategories(
    process.env.CATEGORIES,
);

export const ALLOWED_CATEGORIES = new Set<string>(CATEGORIES);

export const PROJECT_ROOT = resolve(join(import.meta.dir, "..", ".."));
export const PUBLIC_DIR = join(PROJECT_ROOT, "public");

export const PORT = parsePositiveInt(process.env.PORT, 3000, 0, 65535);
export const APP_NAME = (process.env.APP_NAME ?? "").trim() || "Dolphin Drop";
export const APP_SUBTITLE =
    (process.env.APP_SUBTITLE ?? "").trim() || "Campus Safety — Lost & Found";
export const CAMPUS_NAME =
    (process.env.CAMPUS_NAME ?? "").trim() || "Le Moyne College";
export const PAGE_SIZE = parsePositiveInt(process.env.PAGE_SIZE, 36, 1, 100);
export const MAX_FILES_PER_ITEM = parsePositiveInt(
    process.env.MAX_FILES_PER_ITEM,
    10,
    1,
    50,
);
export const MAX_UPLOAD_MB = parsePositiveNumber(
    process.env.MAX_UPLOAD_MB,
    50,
    1,
    250,
);
export const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
export const TARGET_MAX_BYTES =
    parsePositiveNumber(process.env.TARGET_MAX_MB, 12, 0.5, 100) * 1024 * 1024;
export const START_MAX_DIM = parsePositiveInt(
    process.env.MAX_IMAGE_DIM,
    2400,
    320,
    8000,
);
export const THUMB_MAX_DIM = parsePositiveInt(
    process.env.THUMB_MAX_DIM,
    640,
    120,
    2000,
);
export const UPLOAD_CONCURRENCY = parsePositiveInt(
    process.env.UPLOAD_CONCURRENCY,
    3,
    1,
    16,
);

export const SESSION_TTL_HOURS = parsePositiveNumber(
    process.env.SESSION_TTL_HOURS,
    12,
    0.1,
    720,
);
export const MAX_SESSIONS = parsePositiveInt(
    process.env.MAX_SESSIONS,
    64,
    1,
    1024,
);
export const LOGIN_RATE_WINDOW_MINUTES = parsePositiveNumber(
    process.env.LOGIN_RATE_WINDOW_MINUTES,
    15,
    0.5,
    1440,
);
export const MAX_LOGIN_FAILURES = parsePositiveInt(
    process.env.MAX_LOGIN_FAILURES,
    10,
    1,
    200,
);

export function getTrustProxy(): boolean {
    return (process.env.TRUST_PROXY ?? "").trim().toLowerCase() === "true";
}

export function getClaimDeleteDelayHours(): number {
    return parsePositiveNumber(process.env.CLAIM_DELETE_DELAY_HOURS, 24, 0, 8760);
}

export function getClaimDeleteDelayMs(): number {
    return Math.round(getClaimDeleteDelayHours() * 3600 * 1000);
}

export interface PublicConfig {
    appName: string;
    appSubtitle: string;
    campusName: string;
    categories: string[];
    maxFilesPerItem: number;
    maxUploadMb: number;
    pageSize: number;
    claimDeleteDelayHours: number;
}

export function getPublicConfig(): PublicConfig {
    return {
        appName: APP_NAME,
        appSubtitle: APP_SUBTITLE,
        campusName: CAMPUS_NAME,
        categories: [...CATEGORIES],
        maxFilesPerItem: MAX_FILES_PER_ITEM,
        maxUploadMb: MAX_UPLOAD_MB,
        pageSize: PAGE_SIZE,
        claimDeleteDelayHours: getClaimDeleteDelayHours(),
    };
}

export function resolveAppEnv(): AppEnv {
    return process.env.DOLPHIN_ENV === "test" ? "test" : "production";
}

export function resolveDataDir(): string {
    const custom = (process.env.DOLPHIN_DATA_DIR ?? "").trim();
    if (custom) return resolve(custom);
    return join(PROJECT_ROOT, "data", resolveAppEnv());
}

export const DATA_DIR = resolveDataDir();
export const UPLOAD_DIR = resolve(join(DATA_DIR, "uploads"));
export const THUMB_DIR = resolve(join(UPLOAD_DIR, "thumbs"));
