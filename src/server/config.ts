import {join, resolve} from "node:path";

export type AppEnv = "production" | "test";

export const CATEGORIES = [
    "Electronics",
    "Keys & Cards",
    "Bags & Bottles",
    "Clothing",
    "Other",
] as const;

export type Category = (typeof CATEGORIES)[number];

export const ALLOWED_CATEGORIES = new Set<string>(CATEGORIES);

export const PROJECT_ROOT = resolve(join(import.meta.dir, "..", ".."));
export const PUBLIC_DIR = join(PROJECT_ROOT, "public");

export const PORT = Number(process.env.PORT || 3000);
export const MAX_FILES_PER_ITEM = Number(process.env.MAX_FILES_PER_ITEM || 10);
export const MAX_UPLOAD_BYTES =
    Number(process.env.MAX_UPLOAD_MB || 50) * 1024 * 1024;
export const TARGET_MAX_BYTES =
    Number(process.env.TARGET_MAX_MB || 12) * 1024 * 1024;
export const START_MAX_DIM = Number(process.env.MAX_IMAGE_DIM || 2400);
export const THUMB_MAX_DIM = Number(process.env.THUMB_MAX_DIM || 640);

export function resolveAppEnv(): AppEnv {
    return process.env.DOLPHIN_ENV === "test" ? "test" : "production";
}

export function resolveDataDir(): string {
    const custom = (
        process.env.DOLPHIN_DATA_DIR ??
        process.env.DOLPHIN_STORAGE_DIR ??
        ""
    ).trim();
    if (custom) return resolve(custom);
    return join(PROJECT_ROOT, "data", resolveAppEnv());
}

export const DATA_DIR = resolveDataDir();
export const UPLOAD_DIR = resolve(join(DATA_DIR, "uploads"));
export const THUMB_DIR = resolve(join(UPLOAD_DIR, "thumbs"));
