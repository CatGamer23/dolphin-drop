import "../helpers/test-env";
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {CATEGORIES} from "../../src/server/config";
import {db, type ItemRecord} from "../../src/server/db/connection";
import {deleteItemById, insertItem, insertItemsBulk, updateItemImages,} from "../../src/server/db/mutations";
import {getItemById, getStats, queryItems,} from "../../src/server/db/queries";

function clearItemsTable() {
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
});
