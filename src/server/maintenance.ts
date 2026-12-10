import {readdir, stat, unlink} from "node:fs/promises";
import {resolve, sep} from "node:path";
import {getClaimDeleteDelayMs, THUMB_DIR, UPLOAD_DIR} from "./config";
import {db, type ItemRecord, type ItemRow, type ItemStatus} from "./db/connection";
import {deleteItemAtomic} from "./db/mutations";
import {parseImagesJson, toRecord} from "./db/queries";
import {deleteStoredImage} from "./images";

/**
 * Default minimum age in milliseconds before an unreferenced file is eligible for orphan cleanup (`5` minutes).
 */
export const DEFAULT_ORPHAN_MIN_AGE_MS = 5 * 60 * 1000;

/**
 * Options controlling {@link cleanupOrphanedImages}.
 */
export interface CleanupOrphansOptions {
    /** When `true`, reports candidate files without deleting them from disk. */
    dryRun?: boolean;
    /** Minimum file age in milliseconds required before deleting an unreferenced file. */
    minAgeMs?: number;
}

/**
 * Summary returned by {@link cleanupOrphanedImages}.
 */
export interface CleanupOrphansResult {
    /** Number of regular files inspected in `UPLOAD_DIR`. */
    scannedUploads: number;
    /** Number of regular files inspected in `THUMB_DIR`. */
    scannedThumbs: number;
    /** Number of orphaned upload files deleted (or eligible in `dryRun`). */
    deletedUploads: number;
    /** Number of orphaned thumbnail files deleted (or eligible in `dryRun`). */
    deletedThumbs: number;
    /** Number of unreferenced files skipped because they were newer than `minAgeMs`. */
    skippedRecent: number;
    /** Relative paths (`uploads/<name>` or `thumbs/<name>`) targeted for deletion. */
    deletedFiles: string[];
}

/**
 * Options controlling {@link purgeOldClaimedItems}.
 */
export interface PurgeClaimedOptions {
    /** Minimum number of days since `claimed_at` before a claimed listing is eligible for purge. */
    olderThanDays?: number;
    /** When `true`, counts eligible listings without deleting records or files. */
    dryRun?: boolean;
}

/**
 * Summary returned by {@link purgeOldClaimedItems}.
 */
export interface PurgeClaimedResult {
    /** ISO-8601 cutoff timestamp (`claimed_at <= cutoffIso`). */
    cutoffIso: string;
    /** Number of claimed listings matching the age threshold. */
    eligibleCount: number;
    /** Number of listings actually deleted (`0` when `dryRun` is `true`). */
    deletedCount: number;
    /** Number of unreferenced image files removed from disk (`0` when `dryRun` is `true`). */
    deletedImageCount: number;
}

/**
 * Options controlling {@link exportItemsCsv} and {@link exportItemsJson}.
 */
export interface ExportItemsOptions {
    /** Optional status filter (`"Claimed"` or `"Unclaimed"`). */
    status?: ItemStatus | "";
}

/**
 * Collects the set of all image filenames currently referenced by rows in `items`.
 *
 * @returns Set of stored image filenames referenced in SQLite.
 */
function collectReferencedImages(): Set<string> {
    const referenced = new Set<string>();
    // noinspection SqlResolve
    const rows = db.query("SELECT images_json FROM items").all() as Array<{
        /** JSON-encoded array of image filenames. */
        images_json: string;
    }>;
    for (const row of rows) {
        for (const img of parseImagesJson(row.images_json)) {
            referenced.add(img);
        }
    }
    return referenced;
}

/**
 * Scans a storage directory for unreferenced regular files older than `cutoffMs`.
 *
 * @param dir - Target storage directory (`UPLOAD_DIR` or `THUMB_DIR`).
 * @param label - Logical prefix used in returned paths (`"uploads"` or `"thumbs"`).
 * @param referenced - Set of filenames still referenced by database listings.
 * @param cutoffMs - Maximum `mtimeMs` allowed for deletion.
 * @param dryRun - When `true`, skips unlinking files.
 * @returns Per-directory scan and deletion counts.
 */
async function scanAndPruneDir(
    dir: string,
    label: "uploads" | "thumbs",
    referenced: Set<string>,
    cutoffMs: number,
    dryRun: boolean,
): Promise<{
    /** Total regular files inspected in `dir`. */
    scanned: number;
    /** Number of unreferenced files deleted (or targeted in dry-run). */
    deleted: number;
    /** Number of unreferenced files skipped due to `cutoffMs`. */
    skippedRecent: number;
    /** Relative paths of deleted/targeted files. */
    deletedFiles: string[];
}> {
    let entries;
    try {
        entries = await readdir(dir, {withFileTypes: true});
    } catch {
        return {scanned: 0, deleted: 0, skippedRecent: 0, deletedFiles: []};
    }

    let scanned = 0;
    let deleted = 0;
    let skippedRecent = 0;
    const deletedFiles: string[] = [];

    for (const entry of entries) {
        if (!entry.isFile()) continue;
        scanned += 1;
        if (referenced.has(entry.name)) continue;

        const fullPath = resolve(dir, entry.name);
        if (!fullPath.startsWith(dir + sep)) continue;

        try {
            const info = await stat(fullPath);
            if (info.mtimeMs > cutoffMs) {
                skippedRecent += 1;
                continue;
            }
            if (!dryRun) {
                await unlink(fullPath);
            }
            deleted += 1;
            deletedFiles.push(`${label}/${entry.name}`);
        } catch {
            // File may have been removed concurrently
        }
    }

    return {scanned, deleted, skippedRecent, deletedFiles};
}

/**
 * Scans `UPLOAD_DIR` and `THUMB_DIR` and removes files no longer referenced by any listing in SQLite.
 *
 * @param options - Cleanup options (`dryRun`, `minAgeMs`).
 * @returns Summary of scanned, skipped, and deleted files.
 */
export async function cleanupOrphanedImages(
    options: CleanupOrphansOptions = {},
): Promise<CleanupOrphansResult> {
    const dryRun = Boolean(options.dryRun);
    const minAgeMs = Math.max(0, options.minAgeMs ?? DEFAULT_ORPHAN_MIN_AGE_MS);
    const cutoffMs = Date.now() - minAgeMs;
    const referenced = collectReferencedImages();

    const [uploadsRes, thumbsRes] = await Promise.all([
        scanAndPruneDir(UPLOAD_DIR, "uploads", referenced, cutoffMs, dryRun),
        scanAndPruneDir(THUMB_DIR, "thumbs", referenced, cutoffMs, dryRun),
    ]);

    return {
        scannedUploads: uploadsRes.scanned,
        scannedThumbs: thumbsRes.scanned,
        deletedUploads: uploadsRes.deleted,
        deletedThumbs: thumbsRes.deleted,
        skippedRecent: uploadsRes.skippedRecent + thumbsRes.skippedRecent,
        deletedFiles: [...uploadsRes.deletedFiles, ...thumbsRes.deletedFiles],
    };
}

/**
 * Purges old `Claimed` listings whose `claimed_at` timestamp is older than both `olderThanDays`
 * and `CLAIM_DELETE_DELAY_HOURS`, removing any resulting orphaned image files.
 *
 * @param options - Purge options (`olderThanDays`, `dryRun`).
 * @returns Summary of eligible and deleted listings and unlinked images.
 */
export async function purgeOldClaimedItems(
    options: PurgeClaimedOptions = {},
): Promise<PurgeClaimedResult> {
    const dryRun = Boolean(options.dryRun);
    const olderThanDays = Math.max(0, options.olderThanDays ?? 30);
    const effectiveWaitMs = Math.max(
        olderThanDays * 86_400_000,
        getClaimDeleteDelayMs(),
    );
    const cutoffMs = Date.now() - effectiveWaitMs;
    const cutoffIso = new Date(cutoffMs).toISOString();

    // noinspection SqlResolve
    const rows = db
        .query(
            "SELECT id, claimed_at, images_json FROM items WHERE status = 'Claimed' AND claimed_at IS NOT NULL",
        )
        .all() as Array<{
        /** Listing identifier. */
        id: string;
        /** ISO-8601 claimed timestamp. */
        claimed_at: string;
        /** JSON-encoded array of image filenames. */
        images_json: string;
    }>;

    const eligible = rows.filter((row) => {
        const claimedMs = Date.parse(row.claimed_at);
        return Number.isFinite(claimedMs) && claimedMs <= cutoffMs;
    });

    if (dryRun) {
        return {
            cutoffIso,
            eligibleCount: eligible.length,
            deletedCount: 0,
            deletedImageCount: 0,
        };
    }

    const toUnlink = new Set<string>();
    for (const row of eligible) {
        const unreferenced = deleteItemAtomic(row.id, parseImagesJson(row.images_json));
        for (const name of unreferenced) {
            toUnlink.add(name);
        }
    }

    await Promise.all([...toUnlink].map((name) => deleteStoredImage(name)));

    return {
        cutoffIso,
        eligibleCount: eligible.length,
        deletedCount: eligible.length,
        deletedImageCount: toUnlink.size,
    };
}

/**
 * Fetches listings ordered newest-first for export, optionally filtered by claim status.
 *
 * @param options - Export filter options.
 * @returns Hydrated {@link ItemRecord} array.
 */
export function listItemsForExport(
    options: ExportItemsOptions = {},
): ItemRecord[] {
    const status =
        options.status === "Claimed" || options.status === "Unclaimed"
            ? options.status
            : "";
    const rows = status
        ? (db
            .query(
                "SELECT * FROM items WHERE status = ? ORDER BY created_at DESC, id DESC",
            )
            .all(status) as ItemRow[])
        : (db
            .query("SELECT * FROM items ORDER BY created_at DESC, id DESC")
            .all() as ItemRow[]);
    return rows.map(toRecord);
}

/**
 * Escapes a single CSV cell per RFC 4180 while neutralizing spreadsheet formula injection (`=`, `+`, `-`, `@`).
 *
 * @param value - Raw field value.
 * @returns Safe CSV cell string.
 */
export function escapeCsvCell(value: unknown): string {
    let text = value === null || value === undefined ? "" : String(value);
    if (/^[=+\-@\t\r]/.test(text)) {
        text = `'${text}`;
    }
    if (/[",\r\n]/.test(text)) {
        return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
}

/**
 * Exports listings as an RFC 4180 CSV string with formula-injection protection.
 *
 * @param options - Optional status filter.
 * @returns UTF-8 CSV document string.
 */
export function exportItemsCsv(options: ExportItemsOptions = {}): string {
    const items = listItemsForExport(options);
    const header = [
        "id",
        "title",
        "category",
        "location",
        "description",
        "status",
        "claimed_at",
        "image_count",
        "images",
        "created_at",
    ].join(",");
    const lines = items.map((item) =>
        [
            item.id,
            item.title,
            item.category,
            item.location,
            item.description,
            item.status,
            item.claimed_at ?? "",
            item.images.length,
            item.images.join(";"),
            item.created_at,
        ]
            .map(escapeCsvCell)
            .join(","),
    );
    return `${[header, ...lines].join("\n")}\n`;
}

/**
 * Exports listings as a formatted JSON array string.
 *
 * @param options - Optional status filter.
 * @returns Pretty-printed JSON string.
 */
export function exportItemsJson(options: ExportItemsOptions = {}): string {
    return `${JSON.stringify(listItemsForExport(options), null, 2)}\n`;
}
