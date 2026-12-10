import {resolve} from "node:path";
import type {ItemStatus} from "../src/server/db/connection";

/**
 * Parsed CLI flags controlling `scripts/maintenance.ts`.
 */
interface MaintenanceCliOptions {
    /** Remove unreferenced files in `uploads/` and `thumbs/`. */
    cleanupOrphans: boolean;
    /** Delete old `Claimed` listings past retention threshold. */
    purgeClaimed: boolean;
    /** Retention age in days for `--purge-claimed`. */
    days: number;
    /** Minimum age in minutes before an orphan file can be deleted. */
    minAgeMin: number;
    /** Preview changes without modifying SQLite or files. */
    dryRun: boolean;
    /** Export listings as CSV. */
    exportCsv: boolean;
    /** Export listings as JSON. */
    exportJson: boolean;
    /** Optional status filter for exports (`"Claimed"` or `"Unclaimed"`). */
    status: ItemStatus | "";
    /** Optional output file path for exports (writes to stdout when omitted). */
    outPath: string;
    /** Target storage environment (`"test"` or `"prod"`). */
    env: "test" | "prod";
}

/**
 * Parses CLI flags for `scripts/maintenance.ts`.
 *
 * @returns Normalized {@link MaintenanceCliOptions}.
 */
function parseArgs(): MaintenanceCliOptions {
    const args = process.argv.slice(2);
    let cleanupOrphans = false;
    let purgeClaimed = false;
    let days = 30;
    let minAgeMin = 5;
    let dryRun = false;
    let exportCsv = false;
    let exportJson = false;
    let status: ItemStatus | "" = "";
    let outPath = "";
    let env: "test" | "prod" = process.env.DOLPHIN_ENV === "test" ? "test" : "prod";

    for (const arg of args) {
        if (arg === "--cleanup-orphans") cleanupOrphans = true;
        else if (arg === "--purge-claimed") purgeClaimed = true;
        else if (arg.startsWith("--days=")) {
            const val = Number(arg.slice("--days=".length));
            if (Number.isFinite(val) && val >= 0) days = val;
        } else if (arg.startsWith("--min-age-min=")) {
            const val = Number(arg.slice("--min-age-min=".length));
            if (Number.isFinite(val) && val >= 0) minAgeMin = val;
        } else if (arg === "--dry-run") dryRun = true;
        else if (arg === "--export-csv") exportCsv = true;
        else if (arg === "--export-json") exportJson = true;
        else if (arg === "--status=Claimed") status = "Claimed";
        else if (arg === "--status=Unclaimed") status = "Unclaimed";
        else if (arg.startsWith("--out=")) outPath = arg.slice("--out=".length).trim();
        else if (arg === "--env=prod") env = "prod";
        else if (arg === "--env=test") env = "test";
    }

    return {
        cleanupOrphans,
        purgeClaimed,
        days,
        minAgeMin,
        dryRun,
        exportCsv,
        exportJson,
        status,
        outPath,
        env,
    };
}

/**
 * Prints usage help for `scripts/maintenance.ts`.
 */
function printUsage(): void {
    console.log(
        [
            "Dolphin Drop Maintenance CLI",
            "",
            "Usage: bun run maintenance -- [options]",
            "",
            "Options:",
            "  --cleanup-orphans      Remove unreferenced files in uploads/ and thumbs/",
            "  --min-age-min=<n>      Minimum file age in minutes for orphan cleanup (default: 5)",
            "  --purge-claimed        Remove Claimed listings older than --days (respects CLAIM_DELETE_DELAY_HOURS)",
            "  --days=<n>             Retention window in days for --purge-claimed (default: 30)",
            "  --dry-run              Preview cleanup/purge counts without modifying data",
            "  --export-csv           Export listings as RFC 4180 CSV",
            "  --export-json          Export listings as JSON",
            "  --status=Claimed|Unclaimed  Filter exported listings by status",
            "  --out=<path>           Write export output to file instead of stdout",
            "  --env=prod|test        Target storage environment (default: DOLPHIN_ENV or prod)",
        ].join("\n"),
    );
}

/**
 * CLI entrypoint executing the selected maintenance or export tasks.
 */
async function main(): Promise<void> {
    const opts = parseArgs();
    if (!opts.cleanupOrphans && !opts.purgeClaimed && !opts.exportCsv && !opts.exportJson) {
        printUsage();
        return;
    }

    process.env.DOLPHIN_ENV = opts.env;
    const {
        cleanupOrphanedImages,
        exportItemsCsv,
        exportItemsJson,
        purgeOldClaimedItems,
    } = await import("../src/server/maintenance");

    if (opts.purgeClaimed) {
        const res = await purgeOldClaimedItems({
            olderThanDays: opts.days,
            dryRun: opts.dryRun,
        });
        console.log(
            `[purge-claimed${opts.dryRun ? " dry-run" : ""}] cutoff=${res.cutoffIso} eligible=${res.eligibleCount} deleted=${res.deletedCount} imagesRemoved=${res.deletedImageCount}`,
        );
    }

    if (opts.cleanupOrphans) {
        const res = await cleanupOrphanedImages({
            dryRun: opts.dryRun,
            minAgeMs: opts.minAgeMin * 60_000,
        });
        console.log(
            `[cleanup-orphans${opts.dryRun ? " dry-run" : ""}] uploads=${res.deletedUploads}/${res.scannedUploads} thumbs=${res.deletedThumbs}/${res.scannedThumbs} skippedRecent=${res.skippedRecent}`,
        );
    }

    if (opts.exportCsv || opts.exportJson) {
        const output = opts.exportJson
            ? exportItemsJson({status: opts.status})
            : exportItemsCsv({status: opts.status});
        if (opts.outPath) {
            const target = resolve(opts.outPath);
            await Bun.write(target, output);
            console.log(`[export] wrote ${output.length} bytes to ${target}`);
        } else {
            process.stdout.write(output);
        }
    }
}

await main();
