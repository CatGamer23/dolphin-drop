import {buildPhotoPool, cleanExistingSeedData} from "./seed/photos";
import {buildSeedRecords} from "./seed/records";

interface SeedCliOptions {
    itemCount: number;
    picsumCount: number;
    reset: boolean;
    createVariants: boolean;
    env: "test" | "production";
}

function parseArgs(): SeedCliOptions {
    const args = process.argv.slice(2);
    let itemCount = 2500;
    let picsumCount = 140;
    let reset = false;
    let createVariants = true;
    let env: "test" | "production" = "test";

    for (const arg of args) {
        if (arg.startsWith("--items=")) {
            itemCount = Math.max(10, Number(arg.split("=")[1]) || 2500);
        } else if (arg.startsWith("--picsum=")) {
            picsumCount = Math.max(0, Number(arg.split("=")[1]) || 140);
        } else if (arg === "--reset") {
            reset = true;
        } else if (arg === "--no-variants") {
            createVariants = false;
        } else if (arg === "--env=production") {
            env = "production";
        } else if (arg === "--env=test") {
            env = "test";
        }
    }
    return {itemCount, picsumCount, reset, createVariants, env};
}

async function main(): Promise<void> {
    const startedAt = performance.now();
    const {itemCount, picsumCount, reset, createVariants, env} = parseArgs();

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

    const photoPool = await buildPhotoPool({
        picsumCount,
        createVariants,
        uploadDir: UPLOAD_DIR,
        saveImageBuffer,
    });

    console.log(`Generating ${itemCount} lost & found database records...`);
    const records = buildSeedRecords(itemCount, photoPool);

    const dbStart = performance.now();
    insertItemsBulk(records);
    const dbMs = (performance.now() - dbStart).toFixed(1);

    const totalRow = db.query("SELECT COUNT(*) AS count FROM items").get() as {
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
