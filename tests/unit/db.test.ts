import "../helpers/test-env";
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {CATEGORIES} from "../../src/server/config";
import {db, type ItemRecord} from "../../src/server/db/connection";
import {
    deleteItemById,
    insertItem,
    insertItemsBulk,
    updateItemById,
    updateItemImages,
} from "../../src/server/db/mutations";
import {getItemById, getStats, isImageReferenced, queryItems,} from "../../src/server/db/queries";

/**
 * Deletes all rows from the `items` table to isolate test cases.
 */
function clearItemsTable(): void {
    db.run("DELETE FROM items");
}

describe("database CRUD, FTS5 trigram search, pagination, and performance", () => {
    beforeAll(() => {
        clearItemsTable();
    });

    afterAll(() => {
        clearItemsTable();
    });

    test("inserts, fetches, updates images, and deletes single items", () => {
        const item: ItemRecord = {
            id: "db-test-1",
            title: "Hydro Flask 32oz",
            category: "Bags & Bottles",
            location: "Grewen Hall",
            description: "Forest green bottle with stickers",
            status: "Unclaimed",
            claimed_at: null,
            images: ["a.jpg", "b.jpg"],
            created_at: "2026-12-01T10:00:00.000Z",
        };

        insertItem(item);
        const fetched = getItemById("db-test-1");
        expect(fetched).toEqual(item);

        updateItemImages("db-test-1", ["a.jpg", "b.jpg", "c.jpg"]);
        expect(getItemById("db-test-1")?.images).toEqual([
            "a.jpg",
            "b.jpg",
            "c.jpg",
        ]);

        deleteItemById("db-test-1");
        expect(getItemById("db-test-1")).toBeNull();
    });

    test("bulk inserts 1,200 records and executes sub-50ms FTS5 queries and pagination", () => {
        clearItemsTable();
        const baseMs = Date.parse("2026-10-01T00:00:00.000Z");
        const bulk: ItemRecord[] = Array.from({length: 1200}, (_, i) => ({
            id: `bulk-${i + 1}`,
            title:
                i % 25 === 0 ? `MacBook Pro Silver #${i + 1}` : `Campus Item #${i + 1}`,
            category: CATEGORIES[i % CATEGORIES.length]!,
            location: i % 10 === 0 ? "Falcone Library 2nd Floor" : "Reilly Center",
            description:
                i % 3 === 0
                    ? `100% genuine leather wallet with _underscore_ note #${i + 1}`
                    : `Turned in at desk #${i + 1}`,
            status: "Unclaimed",
            claimed_at: null,
            images:
                i % 5 === 0 ? ["1.jpg", "2.jpg", "3.jpg", "4.jpg"] : ["1.jpg", "2.jpg"],
            created_at: new Date(baseMs + i * 60_000).toISOString(),
        }));

        insertItemsBulk(bulk);

        const stats = getStats();
        expect(stats.totalItems).toBe(1200);
        expect(stats.totalPhotos).toBe(240 * 4 + 960 * 2);
        expect(stats.categories["Electronics"]).toBe(240);

        // Pagination + sort newest
        const page1 = queryItems({page: 1, limit: 36, sort: "newest"});
        expect(page1.items.length).toBe(36);
        expect(page1.total).toBe(1200);
        expect(page1.totalPages).toBe(Math.ceil(1200 / 36));
        expect(page1.hasMore).toBe(true);
        expect(page1.items[0]!.id).toBe("bulk-1200");
        expect(page1.queryMs).toBeLessThan(50);

        // Sort oldest
        const oldest = queryItems({page: 1, limit: 5, sort: "oldest"});
        expect(oldest.items[0]!.id).toBe("bulk-1");

        // Sort most_photos
        const mostPhotos = queryItems({page: 1, limit: 10, sort: "most_photos"});
        expect(mostPhotos.items.every((it) => it.images.length === 4)).toBe(true);

        // Trigram FTS5 search (>= 3 chars)
        const fts = queryItems({
            q: "MacBook",
            category: "Electronics",
            limit: 100,
        });
        expect(fts.total).toBe(48);
        expect(fts.queryMs).toBeLessThan(50);

        // Multi-term FTS5 + short term hybrid
        const hybrid = queryItems({q: "Falcone 2n", limit: 50});
        expect(hybrid.total).toBe(120);

        // Quotes in query do not break FTS5 syntax
        const quoted = queryItems({q: '"MacBook"', limit: 10});
        expect(quoted.total).toBeGreaterThanOrEqual(0);

        // SQL LIKE wildcard characters are escaped safely on <3 char queries
        const pctSearch = queryItems({q: "0%", limit: 10});
        expect(pctSearch.total).toBe(400);
        const underscoreSearch = queryItems({q: "_u", limit: 10});
        expect(underscoreSearch.total).toBe(400);

        // Out-of-bounds page clamps cleanly
        const lastPage = queryItems({page: 9999, limit: 36});
        expect(lastPage.page).toBe(lastPage.totalPages);
        expect(lastPage.hasMore).toBe(false);
    });

    test("handles update triggers, delete triggers, status filters, reference counts, and edge inputs", () => {
        clearItemsTable();

        // Empty table stats and query
        expect(getStats()).toEqual({
            totalItems: 0,
            totalPhotos: 0,
            claimedItems: 0,
            unclaimedItems: 0,
            categories: {},
        });
        const emptyRes = queryItems({q: "   ", page: 0, limit: 999});
        expect(emptyRes.items).toEqual([]);
        expect(emptyRes.total).toBe(0);
        expect(emptyRes.page).toBe(1);
        expect(emptyRes.limit).toBe(100);
        expect(emptyRes.totalPages).toBe(1);
        expect(emptyRes.hasMore).toBe(false);

        const item1: ItemRecord = {
            id: "edge-1",
            title: "Titanium Keyring",
            category: "Keys & Cards",
            location: "Grewen Hall",
            description: "Contains backslash \\ marker and brass fob",
            status: "Unclaimed",
            claimed_at: null,
            images: ["shared-a.jpg", "only-1.jpg"],
            created_at: "2026-12-01T10:00:00.000Z",
        };
        const item2: ItemRecord = {
            id: "edge-2",
            title: "Claimed Umbrella",
            category: "Other",
            location: "Reilly Center",
            description: "Compact black umbrella",
            status: "Claimed",
            claimed_at: "2026-12-02T10:00:00.000Z",
            images: ["shared-a.jpg"],
            created_at: "2026-12-02T10:00:00.000Z",
        };

        insertItemsBulk([item1, item2]);
        expect(isImageReferenced("shared-a.jpg")).toBe(true);
        expect(isImageReferenced("only-1.jpg")).toBe(true);
        expect(isImageReferenced("never-used.jpg")).toBe(false);

        // Upsert replaces existing item without duplicating
        insertItemsBulk([{...item1, title: "Titanium Keyring Updated"}]);
        expect(getStats().totalItems).toBe(2);

        // Status filtering and stats counts
        const stats = getStats();
        expect(stats.claimedItems).toBe(1);
        expect(stats.unclaimedItems).toBe(1);
        expect(stats.totalPhotos).toBe(3);

        expect(queryItems({status: "Claimed"}).items.map((x) => x.id)).toEqual([
            "edge-2",
        ]);
        expect(queryItems({status: "Unclaimed"}).items.map((x) => x.id)).toEqual([
            "edge-1",
        ]);

        // 1-char, duplicated, capped, and backslash-escaped LIKE search
        expect(queryItems({q: "\\"}).total).toBe(1);
        expect(queryItems({q: "K"}).total).toBeGreaterThanOrEqual(1);
        expect(
            queryItems({q: "a b c d e f g h i j k l m n o p"}).total,
        ).toBeGreaterThanOrEqual(0);

        // Enforce MAX_LIKE_TERMS (8) and MAX_FTS_TERMS (12) caps
        insertItem({
            id: "search-cap-1",
            title: "t1 t2 t3 t4 t5 t6 t7 t8",
            category: "Other",
            location: "w01 w02 w03 w04 w05 w06",
            description: "w07 w08 w09 w10 w11 w12",
            status: "Unclaimed",
            claimed_at: null,
            images: [],
            created_at: "2026-12-01T00:00:00.000Z",
        });
        expect(queryItems({q: "t1 zz"}).total).toBe(0);
        expect(queryItems({q: "t1 t2 t3 t4 t5 t6 t7 t8 zz"}).total).toBe(1);
        expect(
            queryItems({q: "w01 w02 w03 w04 w05 w06 w07 w08 w09 w10 w11 w12 nonexistent"}).total,
        ).toBe(1);
        deleteItemById("search-cap-1");

        // updateItemById updates FTS5 index (old term gone, new term matches)
        updateItemById("edge-1", {
            title: "Platinum Wallet",
            category: "Keys & Cards",
            location: "Falcone Library",
            description: "Updated leather sleeve",
            status: "Claimed",
            claimed_at: "2026-12-03T12:00:00.000Z",
        });
        expect(queryItems({q: "Titanium"}).total).toBe(0);
        expect(queryItems({q: "Platinum"}).total).toBe(1);
        expect(getStats().claimedItems).toBe(2);

        // Delete item triggers items_ad and updates isImageReferenced
        deleteItemById("edge-1");
        expect(queryItems({q: "Platinum"}).total).toBe(0);
        expect(isImageReferenced("only-1.jpg")).toBe(false);
        expect(isImageReferenced("shared-a.jpg")).toBe(true);

        deleteItemById("edge-2");
        expect(isImageReferenced("shared-a.jpg")).toBe(false);

        // Malformed images_json and non-string entries are handled defensively
        db.run(
            `INSERT INTO items (id, title, category, location, description, status, claimed_at, images_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                "corrupt-json-1",
                "Corrupt JSON Row",
                "Other",
                "Campus",
                "Bad JSON",
                "Unclaimed",
                null,
                "{not-valid-json",
                "2026-12-01T00:00:00.000Z",
            ],
        );
        db.run(
            `INSERT INTO items (id, title, category, location, description, status, claimed_at, images_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                "mixed-json-1",
                "Mixed JSON Row",
                "Other",
                "Campus",
                "Mixed array",
                "Unclaimed",
                null,
                '["ok.jpg", 123, null, "also-ok.jpg"]',
                "2026-12-01T00:00:00.000Z",
            ],
        );
        expect(getItemById("corrupt-json-1")?.images).toEqual([]);
        expect(getItemById("mixed-json-1")?.images).toEqual(["ok.jpg", "also-ok.jpg"]);

        // Stats cache invalidates even on direct SQL writes and image_count stays in sync
        const beforeDirectDelete = getStats();
        expect(beforeDirectDelete.totalItems).toBe(2);
        clearItemsTable();
        const afterDirectDelete = getStats();
        expect(afterDirectDelete.totalItems).toBe(0);

        insertItem({
            id: "count-sync-1",
            title: "Sync Check",
            category: "Other",
            location: "Hall",
            description: "Testing image_count",
            status: "Unclaimed",
            claimed_at: null,
            images: ["1.jpg", "2.jpg"],
            created_at: "2026-12-01T00:00:00.000Z",
        });
        expect(getStats().totalPhotos).toBe(2);
        updateItemImages("count-sync-1", ["1.jpg", "2.jpg", "3.jpg"]);
        expect(getStats().totalPhotos).toBe(3);
    });
});
