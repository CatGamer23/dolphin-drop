import {type Category, DEFAULT_CATEGORIES} from "../../src/server/config";
import type {ItemRecord} from "../../src/server/db/connection";
import {ITEM_TEMPLATES, LOCATIONS} from "./data";
import type {buildPhotoPool, PhotoPoolResult} from "./photos";

/**
 * Generates deterministic synthetic {@link ItemRecord} entries distributed across categories, locations, and photos.
 *
 * @param itemCount - Total number of seed listing records to build.
 * @param pool - Available seed image pool produced by {@link buildPhotoPool}.
 * @returns Array of `itemCount` synthetic listing records ready for bulk insertion.
 */
export function buildSeedRecords(
    itemCount: number,
    pool: PhotoPoolResult,
): ItemRecord[] {
    const {categoryImageSets, allSavedImages} = pool;
    const now = Date.now();
    const sixMonthsMs = 180 * 24 * 60 * 60 * 1000;
    const records: ItemRecord[] = [];

    for (let i = 0; i < itemCount; i++) {
        const category: Category = DEFAULT_CATEGORIES[i % DEFAULT_CATEGORIES.length]!;
        const templates = ITEM_TEMPLATES[category];
        const tpl = templates[i % templates.length]!;
        const note = tpl.notes[i % tpl.notes.length]!;
        const location = LOCATIONS[(i * 7 + 3) % LOCATIONS.length]!;

        // Pick 2 to 5 photos for ~90% of items, 1 photo for ~8%, 0 photos for ~2%
        let images: string[] = [];
        if (allSavedImages.length > 0 && i % 50 !== 49) {
            const catGroups = categoryImageSets[category];
            const desiredCount = i % 12 === 0 ? 1 : 2 + (i % 4);

            if (catGroups.length > 0 && i % 4 !== 3) {
                const baseGroup = catGroups[i % catGroups.length]!;
                images = [...baseGroup];
                for (
                    let offset = 1;
                    images.length < desiredCount && offset <= 12;
                    offset++
                ) {
                    const extra =
                        allSavedImages[(i * 13 + offset * 17) % allSavedImages.length]!;
                    if (!images.includes(extra)) images.push(extra);
                }
                images = images.slice(0, desiredCount);
            } else {
                for (let p = 0; p < desiredCount; p++) {
                    const candidate =
                        allSavedImages[(i * 11 + p * 29) % allSavedImages.length]!;
                    if (!images.includes(candidate)) images.push(candidate);
                }
            }
        }

        const createdAt = new Date(
            now - Math.floor(((i + 1) / itemCount) * sixMonthsMs) - (i % 97) * 60000,
        ).toISOString();

        records.push({
            id: `seed-${String(i + 1).padStart(5, "0")}`,
            title: `${tpl.title} (#${i + 1})`,
            category,
            location,
            description: `${note} Logged by Campus Safety intake #${1000 + i}.`,
            status: "Unclaimed",
            claimed_at: null,
            images,
            created_at: createdAt,
        });
    }

    return records;
}
