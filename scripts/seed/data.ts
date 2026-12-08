import {type Category, DEFAULT_CATEGORIES} from "../../src/server/config";
import type {buildSeedRecords} from "./records";

/**
 * Deterministic template fields selected for a given seed record index.
 */
export interface SeedTemplateChoice {
    /** Selected listing category. */
    category: Category;
    /** Template listing title. */
    title: string;
    /** Selected intake note text. */
    note: string;
    /** Selected campus location string. */
    location: string;
}

/**
 * Selects a deterministic category, template title, intake note, and location for seed index `index`.
 *
 * @param index - Zero-based record index.
 * @returns Selected {@link SeedTemplateChoice} values.
 */
export function pickSeedTemplate(index: number): SeedTemplateChoice {
    const category: Category = DEFAULT_CATEGORIES[index % DEFAULT_CATEGORIES.length]!;
    const templates = ITEM_TEMPLATES[category];
    const tpl = templates[index % templates.length]!;
    const note = tpl.notes[index % tpl.notes.length]!;
    const location = LOCATIONS[(index * 7 + 3) % LOCATIONS.length]!;
    return {category, title: tpl.title, note, location};
}

/**
 * Sample campus locations used when synthesizing seed lost-and-found listings.
 */
export const LOCATIONS = [
    "Grewen Hall — Main Lobby",
    "Grewen Hall — Room 204",
    "Noreen Reale Falcone Library — 2nd Floor Quiet Study",
    "Noreen Reale Falcone Library — Circulation Desk",
    "Reilly Center — Atrium",
    "Reilly Center — Room 312",
    "Coyne Science Center — Bio Lab Hallway",
    "Coyne Science Center — 1st Floor Lounge",
    "Campus Center — Dolphin Dining Hall",
    "Campus Center — Mailroom Corridor",
    "Campus Center — Bookstore Entrance",
    "Panasci Family Chapel — Courtyard Bench",
    "Athletic Complex — Fitness Center Locker Room",
    "Athletic Complex — Ted Grant Court Bleachers",
    "Mitchell Hall — West Stairwell",
    "Foery Hall — Common Room",
    "Nelligan Hall — Front Vestibule",
    "Dablon Hall — Laundry Room",
    "St. Joseph Hall — Bike Rack",
    "Parking Lot A — Visitor Row",
    "Parking Lot C — North Walkway",
    "Salt Springs Road Bus Stop",
] as const;

/**
 * Per-category listing title and note templates used by {@link buildSeedRecords}.
 */
export const ITEM_TEMPLATES: Record<
    Category,
    Array<{
        /** Template item title. */
        title: string;
        /** Sample intake description notes rotated across records. */
        notes: string[];
    }>
> = {
    Electronics: [
        {
            title: "Space Gray MacBook Air",
            notes: [
                "13-inch laptop in a matte sleeve, left near study tables.",
                "Found plugged into a corner outlet after evening lecture.",
            ],
        },
        {
            title: "Wireless Noise-Canceling Headphones",
            notes: [
                "Over-ear headphones with folded carrying case.",
                "Black earcups with subtle scuff on the right headband.",
            ],
        },
        {
            title: "Unlocked Smartphone with Clear Case",
            notes: [
                "Turned into Campus Safety desk; lock screen active.",
                "Dark bumper case with a small floral sticker on back.",
            ],
        },
        {
            title: "USB-C Laptop Charger & Cable",
            notes: [
                "65W power brick with braided 2m USB-C cable wrapped neatly.",
                "Left under row 4 desk after afternoon lab.",
            ],
        },
        {
            title: "Digital Tablet & Stylus",
            notes: [
                "Folio keyboard cover attached, magnetic stylus on top edge.",
                "Found inside a study carrel on the upper level.",
            ],
        },
        {
            title: "Smartwatch with Sport Band",
            notes: [
                "Navy silicone strap, battery depleted when turned in.",
                "Dropped near the gym water fountain.",
            ],
        },
    ],
    "Keys & Cards": [
        {
            title: "Le Moyne Lanyard with Brass Keys",
            notes: [
                "Green and gold woven lanyard with two dorm keys and fob.",
                "Found on sidewalk outside main entrance.",
            ],
        },
        {
            title: "Leather Cardholder Wallet",
            notes: [
                "Slim brown leather cardholder, turned in to Campus Safety.",
                "Contains transit pass and bank cards; owner must verify ID.",
            ],
        },
        {
            title: "Car Key Fob on Carabiner",
            notes: [
                "Black remote key fob clipped to a blue aluminum carabiner.",
                "Found near Parking Lot C crosswalk.",
            ],
        },
        {
            title: "Canvas Zippered Coin & ID Pouch",
            notes: [
                "Olive canvas mini pouch with keyring loop.",
                "Left on counter near coffee station.",
            ],
        },
    ],
    "Bags & Bottles": [
        {
            title: "Insulated Stainless Water Bottle",
            notes: [
                "32 oz bottle with campus and national park stickers.",
                "Dark teal finish, slight dent near base.",
            ],
        },
        {
            title: "Canvas Commuter Backpack",
            notes: [
                "Charcoal backpack with padded laptop compartment and notebooks.",
                "Found beside bench in courtyard.",
            ],
        },
        {
            title: "Crossbody Messenger Tote",
            notes: [
                "Structured tan tote bag with adjustable shoulder strap.",
                "Left on dining hall chair during lunch rush.",
            ],
        },
        {
            title: "Gym Duffel Bag",
            notes: [
                "Navy duffel with side shoe pocket and towel inside.",
                "Collected after intramural evening session.",
            ],
        },
    ],
    Clothing: [
        {
            title: "Le Moyne Dolphins Pullover Hoodie",
            notes: [
                "Forest green fleece hoodie, size Medium.",
                "Folded on bleacher seating after game.",
            ],
        },
        {
            title: "Quilted Rain Jacket",
            notes: [
                "Lightweight water-resistant shell with zippered pockets.",
                "Hung on coat hook outside lecture hall.",
            ],
        },
        {
            title: "Knit Beanie & Wool Scarf",
            notes: [
                "Charcoal ribbed beanie paired with plaid wool scarf.",
                "Found on radiator bench in lobby.",
            ],
        },
        {
            title: "Running Sneakers (Pair)",
            notes: [
                "White and slate mesh trainers in a drawstring bag.",
                "Left beside fitness center cubbies.",
            ],
        },
    ],
    Other: [
        {
            title: "Polarized Tortoiseshell Sunglasses",
            notes: [
                "Classic frames inside a black hard-shell case.",
                "Found on picnic table near chapel.",
            ],
        },
        {
            title: "Spiral Lab Notebook & Pen Case",
            notes: [
                "Organic chemistry notes with zippered stationery pouch.",
                "Left in lecture hall aisle seat.",
            ],
        },
        {
            title: "Compact Folding Umbrella",
            notes: [
                "Matte black automatic umbrella with wrist loop.",
                "Left in umbrella stand by front doors.",
            ],
        },
        {
            title: "Analog Wristwatch",
            notes: [
                "Silver case with brown stitched leather strap.",
                "Turned in by custodial staff after evening sweep.",
            ],
        },
    ],
};

/**
 * Mapping from DummyJSON product category slugs to Dolphin Drop {@link Category} names.
 */
const DUMMY_CATEGORY_MAP: Record<string, Category> = {
    laptops: "Electronics",
    smartphones: "Electronics",
    tablets: "Electronics",
    "mobile-accessories": "Electronics",
    "womens-bags": "Bags & Bottles",
    "kitchen-accessories": "Bags & Bottles",
    "sports-accessories": "Bags & Bottles",
    "mens-shirts": "Clothing",
    "mens-shoes": "Clothing",
    "womens-dresses": "Clothing",
    "womens-shoes": "Clothing",
    tops: "Clothing",
};

/**
 * Maps a DummyJSON category slug to the nearest Dolphin Drop {@link Category}.
 *
 * @param dummyCat - Category slug from the DummyJSON product catalog.
 * @returns The mapped {@link Category}, or `"Other"` when unrecognized.
 */
export function mapDummyCategory(dummyCat: string): Category {
    return DUMMY_CATEGORY_MAP[dummyCat] ?? "Other";
}
