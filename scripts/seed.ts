import {buildExtremeSeedRecords} from "./seed/extreme";
import {buildPhotoPool, cleanExistingSeedData, resetDatabaseData} from "./seed/photos";
import {buildSeedRecords} from "./seed/records";

/**
 * Parsed CLI flags controlling the database and photo seeding script.
 */
interface SeedCliOptions {
    /** Number of synthetic lost-and-found records to generate. */
    itemCount: number;
    /** Number of sample photos to download from Picsum. */
    picsumCount: number;
    /** Whether to purge existing `seed-*` records and files before seeding. */
    reset: boolean;
    /** Whether to wipe all database rows (`items`, `sessions`) while keeping cached images on disk. */
    resetDb: boolean;
    /** Whether to skip remote downloads and reuse existing local images in `uploads/`. */
    reusePhotos: boolean;
    /** Whether to generate extreme-scale & edge-case records for performance testing. */
    extreme: boolean;
    /** Whether to generate cropped/modulated detail photo variants from downloaded base photos. */
    createVariants: boolean;
    /** Target storage environment (`"test"` or `"prod"`). */
    env: "test" | "prod";
}

/**
 * Parses command-line arguments passed to `scripts/seed.ts`.
 *
 * @returns Normalized {@link SeedCliOptions} with defaults applied.
 */
function parseArgs(): SeedCliOptions {
    const args = process.argv.slice(2);
    let itemCount: number | null = null;
    let picsumCount = 140;
    let reset = false;
    let resetDb = false;
    let reusePhotos = false;
    let extreme = false;
    let createVariants = true;
    let env: "test" | "prod" = "test";

    for (const arg of args) {
        if (arg.startsWith("--items=")) {
            itemCount = Math.max(10, Number(arg.split("=")[1]) || 2500);
        } else if (arg.startsWith("--picsum=")) {
            picsumCount = Math.max(0, Number(arg.split("=")[1]) || 140);
        } else if (arg === "--reset") {
            reset = true;
        } else if (arg === "--reset-db") {
            resetDb = true;
        } else if (arg === "--reuse-photos") {
            reusePhotos = true;
        } else if (arg === "--extreme") {
            extreme = true;
        } else if (arg === "--no-variants") {
            createVariants = false;
        } else if (arg === "--env=prod") {
            env = "prod";
        } else if (arg === "--env=test") {
            env = "test";
        }
    }
    return {
        itemCount: itemCount ?? (extreme ? 50_000 : 2500),
        picsumCount,
        reset,
        resetDb,
        reusePhotos,
        extreme,
        createVariants,
        env,
    };
}

/**
 * CLI entrypoint that populates the target environment's SQLite database and upload pool with seed data.
 */
async function main(): Promise<void> {
    const startedAt = performance.now();
    const {
        itemCount,
        picsumCount,
        reset,
        resetDb,
        reusePhotos,
        extreme,
        createVariants,
        env,
    } = parseArgs();

    if (!process.env.DOLPHIN_ENV) {
        process.env.DOLPHIN_ENV = env;
    }

    const {DATA_DIR, THUMB_DIR, UPLOAD_DIR} =
        await import("../src/server/config");
    const {db} = await import("../src/server/db/connection");
    const {insertItemsBulk} = await import("../src/server/db/mutations");
    const {saveImageBuffer} = await import("../src/server/images");

    console.log(
        `Seeding target environment: ${process.env.DOLPHIN_ENV} (${DATA_DIR})`,
    );

    if (reset) {
        await cleanExistingSeedData(db, UPLOAD_DIR, THUMB_DIR);
    }
    if (resetDb) {
        resetDatabaseData(db);
    }

    const photoPool = await buildPhotoPool({
        picsumCount,
        createVariants,
        uploadDir: UPLOAD_DIR,
        saveImageBuffer,
        reuseExistingOnly: reusePhotos,
    });

    console.log(
        `Generating ${itemCount} ${extreme ? "extreme stress-test" : "lost & found"} database records...`,
    );
    const records = extreme
        ? buildExtremeSeedRecords(itemCount, photoPool)
        : buildSeedRecords(itemCount, photoPool);

    const dbStart = performance.now();
    insertItemsBulk(records);
    const dbMs = (performance.now() - dbStart).toFixed(1);

    const totalRow = db.query("SELECT COUNT(*) AS count FROM items").get() as {
        /** Total item count in the `items` table. */
        count: number;
    } | null;
    const totalSec = ((performance.now() - startedAt) / 1000).toFixed(2);
    console.log(
        `Inserted ${records.length} items in ${dbMs} ms. Total items in SQLite: ${totalRow?.count ?? 0}. Completed in ${totalSec}s.`,
    );
}

main().catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
});
