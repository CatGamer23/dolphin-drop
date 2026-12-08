import {describe, expect, test} from "bun:test";
import {CATEGORIES, type Category} from "../../src/server/config";
import {ITEM_TEMPLATES, LOCATIONS, mapDummyCategory} from "../../scripts/seed/data";
import {buildSeedRecords} from "../../scripts/seed/records";

describe("seed data and record builder", () => {
    test("mapDummyCategory maps known categories and falls back to Other", () => {
        expect(mapDummyCategory("laptops")).toBe("Electronics");
        expect(mapDummyCategory("womens-bags")).toBe("Bags & Bottles");
        expect(mapDummyCategory("mens-shirts")).toBe("Clothing");
        expect(mapDummyCategory("unknown-category")).toBe("Other");
    });

    test("every default category has item templates and locations", () => {
        expect(LOCATIONS.length).toBeGreaterThan(0);
        for (const cat of CATEGORIES) {
            expect(ITEM_TEMPLATES[cat as Category].length).toBeGreaterThan(0);
        }
    });

    test("buildSeedRecords creates deterministic valid records with and without photos", () => {
        const emptyPoolRecords = buildSeedRecords(10, {
            categoryImageSets: {
                Electronics: [],
                "Keys & Cards": [],
                "Bags & Bottles": [],
                Clothing: [],
                Other: [],
            },
            allSavedImages: [],
        });
        expect(emptyPoolRecords.length).toBe(10);
        expect(emptyPoolRecords.every((r) => r.images.length === 0)).toBe(true);
        expect(emptyPoolRecords[0]!.id).toBe("seed-00001");
        expect(emptyPoolRecords[0]!.status).toBe("Unclaimed");
        expect(emptyPoolRecords[0]!.claimed_at).toBeNull();

        const poolRecords = buildSeedRecords(60, {
            categoryImageSets: {
                Electronics: [["e1.jpg", "e2.jpg"]],
                "Keys & Cards": [],
                "Bags & Bottles": [["b1.jpg"]],
                Clothing: [["c1.jpg", "c2.jpg", "c3.jpg"]],
                Other: [],
            },
            allSavedImages: [
                "e1.jpg",
                "e2.jpg",
                "b1.jpg",
                "c1.jpg",
                "c2.jpg",
                "c3.jpg",
                "x1.jpg",
                "x2.jpg",
            ],
        });
        expect(poolRecords.length).toBe(60);
        // Index 49 (i % 50 === 49) intentionally receives 0 photos
        expect(poolRecords[49]!.images).toEqual([]);
        // Index 0 (i % 12 === 0) intentionally receives 1 photo
        expect(poolRecords[0]!.images.length).toBe(1);
        // Every record has unique images within its own gallery
        for (const rec of poolRecords) {
            expect(new Set(rec.images).size).toBe(rec.images.length);
        }
    });
});
