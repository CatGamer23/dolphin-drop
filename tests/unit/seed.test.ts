import {describe, expect, test} from "bun:test";
import {CATEGORIES, type Category} from "../../src/server/config";
import {ITEM_TEMPLATES, LOCATIONS, mapDummyCategory} from "../../scripts/seed/data";
import {buildExtremeSeedRecords} from "../../scripts/seed/extreme";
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

    test("buildExtremeSeedRecords creates schema-valid extreme edge-case and stress records", () => {
        const fakeImages = Array.from({length: 60}, (_, i) => `img-${i + 1}.jpg`);
        const records = buildExtremeSeedRecords(120, {
            categoryImageSets: {
                Electronics: [],
                "Keys & Cards": [],
                "Bags & Bottles": [],
                Clothing: [],
                Other: [],
            },
            allSavedImages: fakeImages,
        });

        expect(records.length).toBe(120);
        // Showcase max-length fields and 50-photo gallery
        const maxRec = records[0]!;
        expect(maxRec.id.length).toBe(64);
        expect(maxRec.title.length).toBe(120);
        expect(maxRec.location.length).toBe(120);
        expect(maxRec.description.length).toBe(1000);
        expect(maxRec.images.length).toBe(50);

        // Minimal 1-char and 0-photo record
        const minRec = records.find((r) => r.id === "ext-min-1char");
        expect(minRec).toBeDefined();
        expect(minRec!.title).toBe("X");
        expect(minRec!.images).toEqual([]);

        // Every generated record respects field length and image uniqueness bounds
        for (const rec of records) {
            expect(rec.id.length).toBeGreaterThanOrEqual(1);
            expect(rec.id.length).toBeLessThanOrEqual(64);
            expect(rec.title.length).toBeGreaterThanOrEqual(1);
            expect(rec.title.length).toBeLessThanOrEqual(120);
            expect(rec.location.length).toBeGreaterThanOrEqual(1);
            expect(rec.location.length).toBeLessThanOrEqual(120);
            expect(rec.description.length).toBeGreaterThanOrEqual(1);
            expect(rec.description.length).toBeLessThanOrEqual(1000);
            expect(new Set(rec.images).size).toBe(rec.images.length);
        }
    });
});
