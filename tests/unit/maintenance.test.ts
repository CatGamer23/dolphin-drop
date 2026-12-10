import "../helpers/test-env";
import {afterAll, beforeEach, describe, expect, test} from "bun:test";
import {existsSync, readFileSync} from "node:fs";
import {utimes} from "node:fs/promises";
import {join} from "node:path";
import {THUMB_DIR, UPLOAD_DIR} from "../../src/server/config";
import {db} from "../../src/server/db/connection";
import {insertItemsBulk} from "../../src/server/db/mutations";
import {saveImageBuffer} from "../../src/server/images";
import {
    cleanupOrphanedImages,
    escapeCsvCell,
    exportItemsCsv,
    exportItemsJson,
    purgeOldClaimedItems,
} from "../../src/server/maintenance";
import {makeTestImage, TEST_DATA_DIR} from "../helpers/test-env";

/**
 * Clears all rows in `items` between maintenance tests.
 */
function clearItems(): void {
    // noinspection SqlWithoutWhere
    db.run("DELETE FROM items");
}

describe("maintenance orphan cleanup, claimed purge, and CSV/JSON export", () => {
    beforeEach(() => {
        clearItems();
    });

    afterAll(() => {
        clearItems();
    });

    test("cleanupOrphanedImages removes old unreferenced files while respecting minAgeMs and dryRun", async () => {
        const bytes = await makeTestImage("png", 120, 90);
        const keptName = await saveImageBuffer(bytes, "maint-kept.jpg");
        const oldOrphanName = await saveImageBuffer(bytes, "maint-old-orphan.jpg");
        const recentOrphanName = await saveImageBuffer(bytes, "maint-recent-orphan.jpg");

        insertItemsBulk([
            {
                id: "maint-item-1",
                title: "Kept Listing",
                category: "Other",
                location: "Library",
                description: "Has kept photo",
                status: "Unclaimed",
                claimed_at: null,
                images: [keptName],
                created_at: new Date().toISOString(),
            },
        ]);

        // Backdate old orphan upload + thumb by 1 hour
        const oldTime = new Date(Date.now() - 3600_000);
        await utimes(join(UPLOAD_DIR, oldOrphanName), oldTime, oldTime);
        await utimes(join(THUMB_DIR, oldOrphanName), oldTime, oldTime);

        const dry = await cleanupOrphanedImages({dryRun: true, minAgeMs: 60_000});
        expect(dry.deletedUploads).toBe(1);
        expect(dry.deletedThumbs).toBe(1);
        expect(dry.skippedRecent).toBe(2);
        expect(existsSync(join(UPLOAD_DIR, oldOrphanName))).toBe(true);

        const real = await cleanupOrphanedImages({dryRun: false, minAgeMs: 60_000});
        expect(real.deletedUploads).toBe(1);
        expect(real.deletedThumbs).toBe(1);
        expect(existsSync(join(UPLOAD_DIR, oldOrphanName))).toBe(false);
        expect(existsSync(join(THUMB_DIR, oldOrphanName))).toBe(false);
        expect(existsSync(join(UPLOAD_DIR, recentOrphanName))).toBe(true);
        expect(existsSync(join(UPLOAD_DIR, keptName))).toBe(true);

        // Clean up remaining test images
        await cleanupOrphanedImages({dryRun: false, minAgeMs: 0});
    });

    test("purgeOldClaimedItems respects retention days and CLAIM_DELETE_DELAY_HOURS floor", async () => {
        const bytes = await makeTestImage("jpeg", 120, 90);
        const oldImg = await saveImageBuffer(bytes, "purge-old.jpg");
        const recentImg = await saveImageBuffer(bytes, "purge-recent.jpg");

        const fortyDaysAgo = new Date(Date.now() - 40 * 86_400_000).toISOString();
        const twoHoursAgo = new Date(Date.now() - 2 * 3600_000).toISOString();

        insertItemsBulk([
            {
                id: "purge-old-1",
                title: "Old Claimed",
                category: "Other",
                location: "Gym",
                description: "Old claimed item",
                status: "Claimed",
                claimed_at: fortyDaysAgo,
                images: [oldImg],
                created_at: fortyDaysAgo,
            },
            {
                id: "purge-recent-1",
                title: "Recent Claimed",
                category: "Other",
                location: "Gym",
                description: "Recent claimed item",
                status: "Claimed",
                claimed_at: twoHoursAgo,
                images: [recentImg],
                created_at: twoHoursAgo,
            },
            {
                id: "purge-unclaimed-1",
                title: "Old Unclaimed",
                category: "Other",
                location: "Quad",
                description: "Still unclaimed",
                status: "Unclaimed",
                claimed_at: null,
                images: [recentImg],
                created_at: fortyDaysAgo,
            },
        ]);

        const prevDelay = process.env.CLAIM_DELETE_DELAY_HOURS;
        process.env.CLAIM_DELETE_DELAY_HOURS = "24";
        try {
            const dry = await purgeOldClaimedItems({olderThanDays: 30, dryRun: true});
            expect(dry.eligibleCount).toBe(1);
            expect(dry.deletedCount).toBe(0);

            // Even with olderThanDays=0, CLAIM_DELETE_DELAY_HOURS=24 protects recent claimed items
            const protectedRes = await purgeOldClaimedItems({olderThanDays: 0, dryRun: false});
            expect(protectedRes.eligibleCount).toBe(1);
            expect(protectedRes.deletedCount).toBe(1);
            expect(protectedRes.deletedImageCount).toBe(1);

            expect(existsSync(join(UPLOAD_DIR, oldImg))).toBe(false);
            expect(existsSync(join(UPLOAD_DIR, recentImg))).toBe(true);
            const remainingIds = db.query("SELECT id FROM items ORDER BY id").all() as Array<{ id: string }>;
            expect(remainingIds.map((r) => r.id)).toEqual(["purge-recent-1", "purge-unclaimed-1"]);
        } finally {
            if (prevDelay === undefined) delete process.env.CLAIM_DELETE_DELAY_HOURS;
            else process.env.CLAIM_DELETE_DELAY_HOURS = prevDelay;
        }
    });

    test("exportItemsCsv neutralizes formula injection and exportItemsJson filters by status", () => {
        expect(escapeCsvCell("=cmd|' /C calc'!A0")).toBe("'=cmd|' /C calc'!A0");
        expect(escapeCsvCell("+123")).toBe("'+123");
        expect(escapeCsvCell("hello, \"world\"")).toBe('"hello, ""world"""');

        insertItemsBulk([
            {
                id: "exp-1",
                title: "=SUM(A1:A2)",
                category: "Other",
                location: "Hall, Room 2",
                description: "Line 1\nLine 2",
                status: "Claimed",
                claimed_at: "2026-12-02T00:00:00.000Z",
                images: ["a.jpg", "b.jpg"],
                created_at: "2026-12-01T00:00:00.000Z",
            },
            {
                id: "exp-2",
                title: "Normal Keys",
                category: "Keys & Cards",
                location: "Library",
                description: "Silver",
                status: "Unclaimed",
                claimed_at: null,
                images: [],
                created_at: "2026-12-02T00:00:00.000Z",
            },
        ]);

        const csvAll = exportItemsCsv();
        expect(csvAll).toContain("id,title,category,location,description,status,claimed_at,image_count,images,created_at");
        expect(csvAll).toContain("'=SUM(A1:A2)");
        expect(csvAll).toContain('"Hall, Room 2"');
        expect(csvAll).toContain("a.jpg;b.jpg");

        const jsonClaimed = JSON.parse(exportItemsJson({status: "Claimed"})) as Array<{ id: string }>;
        expect(jsonClaimed.map((x) => x.id)).toEqual(["exp-1"]);

        // Empty CSV & additional formula prefixes (-, @, \t, \r)
        expect(escapeCsvCell("-100")).toBe("'-100");
        expect(escapeCsvCell("@SUM")).toBe("'@SUM");
        expect(escapeCsvCell("\tcmd")).toBe("'\tcmd");
        expect(escapeCsvCell(null)).toBe("");

        const jsonUnclaimed = JSON.parse(exportItemsJson({status: "Unclaimed"})) as Array<{ id: string }>;
        expect(jsonUnclaimed.map((x) => x.id)).toEqual(["exp-2"]);
    });

    test("purgeOldClaimedItems ignores unparseable claimed_at timestamps and CLI exports cleanly", async () => {
        insertItemsBulk([
            {
                id: "bad-ts-purge",
                title: "Bad Timestamp",
                category: "Other",
                location: "Hall",
                description: "Malformed claimed_at",
                status: "Claimed",
                claimed_at: "not-a-date",
                images: [],
                created_at: "2020-01-01T00:00:00.000Z",
            },
        ]);

        const prevDelay = process.env.CLAIM_DELETE_DELAY_HOURS;
        process.env.CLAIM_DELETE_DELAY_HOURS = "0";
        try {
            const purgeRes = await purgeOldClaimedItems({olderThanDays: 0, dryRun: false});
            expect(purgeRes.eligibleCount).toBe(0);
            expect(purgeRes.deletedCount).toBe(0);
        } finally {
            if (prevDelay === undefined) delete process.env.CLAIM_DELETE_DELAY_HOURS;
            else process.env.CLAIM_DELETE_DELAY_HOURS = prevDelay;
        }

        // Verify maintenance CLI script runs end-to-end (--help and --export-csv --out=...)
        const helpProc = Bun.spawnSync(["bun", "scripts/maintenance.ts"], {
            env: {...process.env, DOLPHIN_DATA_DIR: TEST_DATA_DIR},
        });
        expect(helpProc.exitCode).toBe(0);
        expect(helpProc.stdout.toString()).toContain("Dolphin Drop Maintenance CLI");

        const outCsvPath = join(TEST_DATA_DIR, "cli-export.csv");
        const cliProc = Bun.spawnSync(
            [
                "bun",
                "scripts/maintenance.ts",
                "--cleanup-orphans",
                "--dry-run",
                "--purge-claimed",
                "--days=30",
                "--export-csv",
                `--out=${outCsvPath}`,
            ],
            {
                env: {...process.env, DOLPHIN_DATA_DIR: TEST_DATA_DIR},
            },
        );
        expect(cliProc.exitCode).toBe(0);
        expect(existsSync(outCsvPath)).toBe(true);
        expect(readFileSync(outCsvPath, "utf8")).toContain("bad-ts-purge");
    });
});
