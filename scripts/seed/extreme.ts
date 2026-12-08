import {DEFAULT_CATEGORIES} from "../../src/server/config";
import type {ItemRecord} from "../../src/server/db/connection";
import {LOCATIONS, pickSeedTemplate} from "./data";
import type {PhotoPoolResult} from "./photos";

/**
 * Repeatable high-frequency search tokens used to create large FTS5 posting lists for stress testing.
 */
const HOTSPOT_TOKENS = [
    "MacBook",
    "Library",
    "Keys",
    "Wallet",
    "Backpack",
    "123",
    "Charger",
    "Bottle",
] as const;

/**
 * Selects up to `count` distinct filenames from `allSavedImages` using a deterministic stride.
 *
 * @param allSavedImages - Flat pool of available image filenames.
 * @param count - Desired number of distinct images.
 * @param seedOffset - Deterministic starting index offset.
 * @returns Array of up to `min(count, allSavedImages.length)` unique filenames.
 */
function pickUniqueImages(
    allSavedImages: string[],
    count: number,
    seedOffset: number,
): string[] {
    if (count <= 0 || allSavedImages.length === 0) return [];
    const target = Math.min(count, allSavedImages.length);
    const chosen: string[] = [];
    const seen = new Set<string>();
    for (let step = 0; chosen.length < target && step < allSavedImages.length * 2; step++) {
        const candidate =
            allSavedImages[(seedOffset + step * 17) % allSavedImages.length]!;
        if (!seen.has(candidate)) {
            seen.add(candidate);
            chosen.push(candidate);
        }
    }
    return chosen;
}

/**
 * Builds an exact-length string by repeating `pattern` and slicing to `length`.
 *
 * @param pattern - Seed substring to repeat.
 * @param length - Exact desired output character length.
 * @returns String of length `length`.
 */
function repeatToLength(pattern: string, length: number): string {
    return pattern.repeat(Math.ceil(length / pattern.length)).slice(0, length);
}

/**
 * Builds a deterministic suite of extreme edge-case {@link ItemRecord} entries covering schema limits,
 * Unicode/XSS payloads, gallery size extremes, and timestamp boundaries.
 *
 * @param allSavedImages - Available image filenames on disk.
 * @param now - Reference timestamp in milliseconds.
 * @returns Showcase extreme records ordered for insertion.
 */
function buildExtremeShowcaseRecords(
    allSavedImages: string[],
    now: number,
): ItemRecord[] {
    const oneHourMs = 3600 * 1000;
    const oneDayMs = 24 * oneHourMs;
    const maxId = `ext-max-${"z".repeat(56)}`; // 64 chars (SAFE_ITEM_ID max)

    const showcase: ItemRecord[] = [
        {
            id: maxId,
            title: repeatToLength("UnbrokenMaxTitle120Chars_", 120),
            category: "Electronics",
            location: repeatToLength("UnbrokenMaxLocation120Chars_", 120),
            description: repeatToLength(
                "MAX_1000_UNBROKEN_TOKEN_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_",
                1000,
            ),
            status: "Unclaimed",
            claimed_at: null,
            images: pickUniqueImages(allSavedImages, 50, 0),
            created_at: new Date(now).toISOString(),
        },
        {
            id: "ext-max-wrapped",
            title: repeatToLength(
                "Maximum Length Multi-Word Listing Title Testing Line Wrapping And Card Height Overflow ",
                120,
            ).trimEnd(),
            category: "Bags & Bottles",
            location: repeatToLength(
                "Noreen Reale Falcone Library — Second Floor Quiet Study Corner Carrel Near North Windows ",
                120,
            ).trimEnd(),
            description: repeatToLength(
                "Dense multi-paragraph intake record for FTS5 trigram indexing and modal scrolling stress. " +
                "Contains repeated Campus Safety inspection notes, serial references SN-99887766, MacBook Pro, Library, Wallet, Keys.\n\n",
                1000,
            ),
            status: "Unclaimed",
            claimed_at: null,
            images: pickUniqueImages(allSavedImages, 10, 50),
            created_at: new Date(now - 1000).toISOString(),
        },
        {
            id: "ext-min-1char",
            title: "X",
            category: "Other",
            location: "A",
            description: ".",
            status: "Unclaimed",
            claimed_at: null,
            images: [],
            created_at: new Date(now - 2000).toISOString(),
        },
        {
            id: "ext-special-chars",
            title: `<script>alert(1)</script> "FTS5" * % _ \\ AND OR NOT -- ;`,
            category: "Keys & Cards",
            location: `'; DROP TABLE items; -- ${["<img", "src=x", "onerror=alert(1)>"].join(" ")}`,
            description:
                `Special chars & escaping test: 100% _underscore_ \\backslash\\ "double-quote" 'single-quote' ` +
                `&amp; <b>not-bold</b> AND OR NOT NEAR/5 *prefix* ?query? ${"~".repeat(40)}`,
            status: "Unclaimed",
            claimed_at: null,
            images: pickUniqueImages(allSavedImages, 3, 75),
            created_at: new Date(now - 3000).toISOString(),
        },
        {
            id: "ext-unicode-emoji-rtl",
            title: "🎒🔑💻📱🕶️🔥✨ Café München 東京 مفقودات L̴o̶s̷t̸",
            category: "Clothing",
            location: "حقيبة ظهر سوداء — 東京キャンパス 🏫",
            description:
                "Unicode stress: Café naïve résumé e\u0301\u0301\u0301 | CJK: 東京大学キャンパスの図書館 | " +
                "RTL: تم العثور على هذا العنصر في المكتبة | Emoji: 🐬🎓🧳🔑🎧💻⌚☂️",
            status: "Claimed",
            claimed_at: new Date(now - 60_000).toISOString(),
            images: pickUniqueImages(allSavedImages, 10, 120),
            created_at: new Date(now - 4000).toISOString(),
        },
        {
            id: "ext-claimed-deletable-no-photo",
            title: "Claimed Long Ago (0 Photos, Ready To Delete)",
            category: "Other",
            location: "Grewen Hall — Main Lobby",
            description:
                "Marked claimed 365 days ago with zero photos to verify immediate admin deletion eligibility and empty-photo card rendering.",
            status: "Claimed",
            claimed_at: new Date(now - 365 * oneDayMs).toISOString(),
            images: [],
            created_at: new Date(now - 400 * oneDayMs).toISOString(),
        },
        {
            id: "ext-oldest-1999",
            title: "Vintage 1999 Historical Archive Listing",
            category: "Other",
            location: "Reilly Center — Archive Vault",
            description: "Extreme past timestamp boundary test (1999-12-31T23:59:59.000Z) for oldest-first sorting.",
            status: "Unclaimed",
            claimed_at: null,
            images: pickUniqueImages(allSavedImages, 50, 200),
            created_at: "1999-12-31T23:59:59.000Z",
        },
        {
            id: "ext-needle-deep",
            title: "UNIQUE_EXTREME_NEEDLE_99999",
            category: "Electronics",
            location: "Coyne Science Center — Basement",
            description: "Needle-in-a-haystack search target UNIQUE_EXTREME_NEEDLE_99999 for FTS5 latency testing.",
            status: "Unclaimed",
            claimed_at: null,
            images: pickUniqueImages(allSavedImages, 1, 300),
            created_at: new Date(now - 180 * oneDayMs).toISOString(),
        },
    ];

    // Add a 25-item cluster sharing the exact same millisecond timestamp to test deterministic tie-breaking
    const tieTimestamp = new Date(now - 5000).toISOString();
    for (let t = 0; t < 25; t++) {
        showcase.push({
            id: `ext-tie-${String(t + 1).padStart(2, "0")}`,
            title: `Same-Timestamp Tie-Break Item #${t + 1}`,
            category: DEFAULT_CATEGORIES[t % DEFAULT_CATEGORIES.length]!,
            location: LOCATIONS[t % LOCATIONS.length]!,
            description: `Timestamp collision stress test record #${t + 1} at ${tieTimestamp}.`,
            status: t % 2 === 0 ? "Unclaimed" : "Claimed",
            claimed_at: t % 2 === 0 ? null : new Date(now - 48 * oneHourMs).toISOString(),
            images: pickUniqueImages(allSavedImages, t % 11, t * 7),
            created_at: tieTimestamp,
        });
    }

    return showcase;
}

/**
 * Generates an extreme-scale, edge-case-rich {@link ItemRecord} dataset for stress-testing SQLite FTS5 search,
 * sorting, pagination, stats aggregation, and UI layout rendering.
 *
 * @param itemCount - Total number of records to generate.
 * @param pool - Available seed image pool produced by {@link buildPhotoPool}.
 * @returns Array of `itemCount` extreme synthetic listing records.
 */
export function buildExtremeSeedRecords(
    itemCount: number,
    pool: PhotoPoolResult,
): ItemRecord[] {
    const {allSavedImages} = pool;
    const now = Date.now();
    const tenYearsMs = 10 * 365 * 24 * 60 * 60 * 1000;
    const oneDayMs = 24 * 60 * 60 * 1000;

    const showcase = buildExtremeShowcaseRecords(allSavedImages, now);
    if (itemCount <= showcase.length) {
        return showcase.slice(0, itemCount);
    }

    const records: ItemRecord[] = [...showcase];
    const remaining = itemCount - showcase.length;
    const idPad = Math.max(5, String(itemCount).length);
    const fillerPadding = repeatToLength(
        " Campus Safety detailed inspection log, serial tag verified, high-density trigram benchmark text. ",
        650,
    );

    for (let i = 0; i < remaining; i++) {
        const {category, title: baseTitle, note, location} = pickSeedTemplate(i);
        const hotspot = HOTSPOT_TOKENS[i % HOTSPOT_TOKENS.length]!;

        // Photo distribution: 10% 0 photos, 15% 1 photo, 55% 2-5 photos, 20% 6-10 photos
        let desiredPhotos = 0;
        const bucket = i % 20;
        if (bucket >= 2 && bucket < 5) {
            desiredPhotos = 1;
        } else if (bucket >= 5 && bucket < 16) {
            desiredPhotos = 2 + (i % 4);
        } else if (bucket >= 16) {
            desiredPhotos = 6 + (i % 5);
        }
        const images = pickUniqueImages(allSavedImages, desiredPhotos, i * 13);

        // ~30% Claimed (mix of immediately deletable and within 24h lock window)
        const isClaimed = i % 10 < 3;
        const createdMs =
            now -
            Math.floor(((i + 1) / remaining) * tenYearsMs) -
            (i % 97) * 1000;
        const createdAt = new Date(Math.max(0, createdMs)).toISOString();

        let claimedAt: string | null = null;
        if (isClaimed) {
            const recentLock = i % 5 === 0;
            const claimedMs = recentLock
                ? now - ((i % 20) + 1) * 60_000
                : Math.min(now - 2 * oneDayMs, createdMs + oneDayMs);
            claimedAt = new Date(Math.max(createdMs, claimedMs)).toISOString();
        }

        // Vary title & description lengths up to schema max (120 / 1000 chars)
        const rawTitle =
            i % 15 === 0
                ? `${baseTitle} — ${hotspot} Extreme Long Title Variant #${i + 1} With Extra Descriptive Identifiers`
                : `${baseTitle} (${hotspot} #${i + 1})`;
        const title = rawTitle.slice(0, 120);

        const baseDesc = `${note} Keyword: ${hotspot}. Logged by Campus Safety intake #${1000 + i}.`;
        const description =
            i % 4 === 0
                ? `${baseDesc}${fillerPadding}`.slice(0, 1000)
                : baseDesc;

        records.push({
            id: `seed-${String(i + 1).padStart(idPad, "0")}`,
            title,
            category,
            location,
            description,
            status: isClaimed ? "Claimed" : "Unclaimed",
            claimed_at: claimedAt,
            images,
            created_at: createdAt,
        });
    }

    return records;
}
