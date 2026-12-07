import { readdirSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { ItemRecord } from "../src/server/db";

type Category =
  "Electronics" | "Keys & Cards" | "Bags & Bottles" | "Clothing" | "Other";

interface DummyProduct {
  id: number;
  title: string;
  description: string;
  category: string;
  images: string[];
}

const LOCATIONS = [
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
];

const ITEM_TEMPLATES: Record<
  Category,
  Array<{ title: string; notes: string[] }>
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

function mapDummyCategory(dummyCat: string): Category {
  if (
    dummyCat === "laptops" ||
    dummyCat === "smartphones" ||
    dummyCat === "tablets" ||
    dummyCat === "mobile-accessories"
  ) {
    return "Electronics";
  }
  if (
    dummyCat === "womens-bags" ||
    dummyCat === "kitchen-accessories" ||
    dummyCat === "sports-accessories"
  ) {
    return "Bags & Bottles";
  }
  if (
    dummyCat === "mens-shirts" ||
    dummyCat === "mens-shoes" ||
    dummyCat === "womens-dresses" ||
    dummyCat === "womens-shoes" ||
    dummyCat === "tops"
  ) {
    return "Clothing";
  }
  if (dummyCat === "womens-jewellery" || dummyCat === "sunglasses") {
    return "Other";
  }
  if (dummyCat === "mens-watches" || dummyCat === "womens-watches") {
    return "Other";
  }
  return "Other";
}

function parseArgs() {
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
  return { itemCount, picsumCount, reset, createVariants, env };
}

async function fetchBuffer(
  url: string,
  timeoutMs = 15000,
): Promise<Uint8Array | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const arr = await res.arrayBuffer();
    if (arr.byteLength < 512) return null;
    return new Uint8Array(arr);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function runPool<T>(
  tasks: Array<() => Promise<T>>,
  concurrency = 12,
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor++;
      const fn = tasks[idx];
      if (fn) results[idx] = await fn();
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker()),
  );
  return results;
}

async function cleanExistingSeedData(
  db: typeof import("../src/server/db").db,
  UPLOAD_DIR: string,
  THUMB_DIR: string,
) {
  console.log("Removing previous seed-* items and seed-* images...");
  db.run("DELETE FROM items WHERE id LIKE 'seed-%'");

  const uploadFiles = readdirSync(UPLOAD_DIR).filter((f) =>
    f.startsWith("seed-"),
  );
  const thumbFiles = readdirSync(THUMB_DIR).filter((f) =>
    f.startsWith("seed-"),
  );

  await Promise.all([
    ...uploadFiles.map((f) => unlink(join(UPLOAD_DIR, f)).catch(() => {})),
    ...thumbFiles.map((f) => unlink(join(THUMB_DIR, f)).catch(() => {})),
  ]);
}

async function main() {
  const startedAt = performance.now();
  const { itemCount, picsumCount, reset, createVariants, env } = parseArgs();

  if (!process.env.DOLPHIN_ENV) {
    process.env.DOLPHIN_ENV = env;
  }

  const { DATA_DIR, db, insertItemsBulk } = await import("../src/server/db");
  const { THUMB_DIR, UPLOAD_DIR, saveImageBuffer } =
    await import("../src/server/images");

  console.log(
    `Seeding target environment: ${process.env.DOLPHIN_ENV} (${DATA_DIR})`,
  );

  if (reset) {
    await cleanExistingSeedData(db, UPLOAD_DIR, THUMB_DIR);
  }

  console.log("Fetching DummyJSON product catalog...");
  let products: DummyProduct[] = [];
  try {
    const res = await fetch(
      "https://dummyjson.com/products?limit=0&select=id,title,description,category,images",
    );
    if (res.ok) {
      const json = (await res.json()) as { products: DummyProduct[] };
      products = json.products || [];
    }
  } catch (err) {
    console.warn("Could not fetch DummyJSON catalog:", err);
  }

  console.log(`Fetched ${products.length} product metadata entries.`);

  // Map category -> list of image sets (multi-photo groups!)
  const categoryImageSets: Record<Category, string[][]> = {
    Electronics: [],
    "Keys & Cards": [],
    "Bags & Bottles": [],
    Clothing: [],
    Other: [],
  };
  const allSavedImages: string[] = [];

  // Download all real product images concurrently
  const productTasks: Array<() => Promise<void>> = [];
  let fetchedCount = 0;

  for (const prod of products) {
    const mappedCat = mapDummyCategory(prod.category);
    const urls = (prod.images || []).slice(0, 6);
    if (urls.length === 0) continue;

    productTasks.push(async () => {
      const group: string[] = [];
      for (let idx = 0; idx < urls.length; idx++) {
        const url = urls[idx];
        if (!url) continue;
        const filename = `seed-dj-${prod.id}-${idx}.jpg`;
        const existing = Bun.file(join(UPLOAD_DIR, filename));
        if (await existing.exists()) {
          group.push(filename);
          allSavedImages.push(filename);
          continue;
        }
        const bytes = await fetchBuffer(url);
        if (!bytes) continue;
        try {
          const saved = await saveImageBuffer(bytes, filename);
          group.push(saved);
          allSavedImages.push(saved);
          fetchedCount++;
        } catch {
          // Skip invalid images
        }
      }
      if (group.length > 0) {
        categoryImageSets[mappedCat].push(group);
      }
    });
  }

  console.log(`Downloading ${products.length} product photo groups...`);
  await runPool(productTasks, 12);
  console.log(
    `Saved ${fetchedCount} new product photos (total pool: ${allSavedImages.length}).`,
  );

  // Fetch diverse photography from Picsum
  const picsumImages: string[] = [];
  if (picsumCount > 0) {
    console.log(`Fetching ${picsumCount} real photos from Picsum...`);
    const picsumTasks = Array.from(
      { length: picsumCount },
      (_, i) => async () => {
        const filename = `seed-picsum-${i + 1}.jpg`;
        if (await Bun.file(join(UPLOAD_DIR, filename)).exists()) {
          picsumImages.push(filename);
          allSavedImages.push(filename);
          return;
        }
        const bytes = await fetchBuffer(
          `https://picsum.photos/seed/dolphindrop-${i + 1}/960/720`,
        );
        if (!bytes) return;
        try {
          const saved = await saveImageBuffer(bytes, filename);
          picsumImages.push(saved);
          allSavedImages.push(saved);
          fetchedCount++;
        } catch {
          // Skip invalid images
        }
      },
    );
    await runPool(picsumTasks, 12);
    console.log(`Picsum pool ready (${picsumImages.length} photos).`);
  }

  // Generate subtle angle/zoom/crop variants from a subset of fetched images so multi-photo sets are super rich
  if (createVariants && allSavedImages.length > 0) {
    const sourceSlice = allSavedImages.slice(0, 180);
    let variantCount = 0;
    console.log(
      `Generating detail-crop photo variants from ${sourceSlice.length} base images...`,
    );
    const variantTasks = sourceSlice.map((baseName, i) => async () => {
      const variantName = `seed-var-${i + 1}.jpg`;
      if (await Bun.file(join(UPLOAD_DIR, variantName)).exists()) {
        allSavedImages.push(variantName);
        return;
      }
      try {
        const buf = new Uint8Array(
          await Bun.file(join(UPLOAD_DIR, baseName)).arrayBuffer(),
        );
        const meta = await sharp(buf).metadata();
        const w = meta.width || 800;
        const h = meta.height || 600;
        const cropW = Math.max(240, Math.round(w * 0.72));
        const cropH = Math.max(200, Math.round(h * 0.72));
        const left = Math.max(0, Math.round((w - cropW) * ((i % 3) * 0.4)));
        const top = Math.max(0, Math.round((h - cropH) * ((i % 2) * 0.5)));

        const variantBytes = await sharp(buf)
          .extract({ left, top, width: cropW, height: cropH })
          .modulate({ brightness: i % 2 === 0 ? 1.05 : 0.96, saturation: 1.06 })
          .jpeg({ quality: 82 })
          .toBuffer();

        const saved = await saveImageBuffer(
          new Uint8Array(variantBytes),
          variantName,
        );
        allSavedImages.push(saved);
        variantCount++;
      } catch {
        // Ignore crop edge failures
      }
    });
    await runPool(variantTasks, 8);
    console.log(
      `Generated ${variantCount} photo variants. Total unique image files on disk: ${allSavedImages.length}.`,
    );
  }

  // Fallback check if offline: ensure we still have at least existing uploads
  if (allSavedImages.length === 0) {
    const existingUploads = readdirSync(UPLOAD_DIR).filter((f) =>
      /\.(jpg|jpeg|png|webp)$/i.test(f),
    );
    allSavedImages.push(...existingUploads);
  }

  // Build massive realistic SQLite dataset
  console.log(`Generating ${itemCount} lost & found database records...`);
  const categories: Category[] = [
    "Electronics",
    "Keys & Cards",
    "Bags & Bottles",
    "Clothing",
    "Other",
  ];
  const now = Date.now();
  const sixMonthsMs = 180 * 24 * 60 * 60 * 1000;
  const records: ItemRecord[] = [];

  for (let i = 0; i < itemCount; i++) {
    const category = categories[i % categories.length]!;
    const templates = ITEM_TEMPLATES[category];
    const tpl = templates[i % templates.length]!;
    const note = tpl.notes[i % tpl.notes.length]!;
    const location = LOCATIONS[(i * 7 + 3) % LOCATIONS.length]!;

    // Pick 2 to 5 photos for ~90% of items, 1 photo for ~8%, 0 photos for ~2%
    let images: string[] = [];
    if (allSavedImages.length > 0 && i % 50 !== 49) {
      const catGroups = categoryImageSets[category];
      const desiredCount = i % 12 === 0 ? 1 : 2 + (i % 4); // 2..5 photos typically

      if (catGroups.length > 0 && i % 4 !== 3) {
        const baseGroup = catGroups[i % catGroups.length]!;
        images = [...baseGroup];
        let offset = 1;
        while (images.length < desiredCount) {
          const extra =
            allSavedImages[(i * 13 + offset * 17) % allSavedImages.length]!;
          if (!images.includes(extra)) images.push(extra);
          offset++;
          if (offset > 12) break;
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
      images,
      created_at: createdAt,
    });
  }

  const dbStart = performance.now();
  insertItemsBulk(records);
  const dbMs = (performance.now() - dbStart).toFixed(1);

  const totalRow = db.query("SELECT COUNT(*) AS count FROM items").get() as {
    count: number;
  };
  const totalSec = ((performance.now() - startedAt) / 1000).toFixed(2);
  console.log(
    `Inserted ${records.length} items in ${dbMs} ms. Total items in SQLite: ${totalRow.count}. Completed in ${totalSec}s.`,
  );
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
