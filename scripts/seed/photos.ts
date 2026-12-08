import type {Database} from "bun:sqlite";
import {readdirSync} from "node:fs";
import {unlink} from "node:fs/promises";
import {join} from "node:path";
import sharp from "sharp";
import {CATEGORIES, type Category} from "../../src/server/config";
import {runPool} from "../../src/shared/pool";
import {mapDummyCategory} from "./data";

export interface DummyProduct {
    id: number;
    title: string;
    description: string;
    category: string;
    images: string[];
}

export interface PhotoPoolResult {
    categoryImageSets: Record<Category, string[][]>;
    allSavedImages: string[];
}

async function fetchBuffer(
    url: string,
    timeoutMs = 15000,
): Promise<Uint8Array | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {signal: controller.signal});
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        return arr.byteLength >= 512 ? new Uint8Array(arr) : null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

export async function cleanExistingSeedData(
    db: Database,
    uploadDir: string,
    thumbDir: string,
): Promise<void> {
    console.log("Removing previous seed-* items and seed-* images...");
    db.run("DELETE FROM items WHERE id LIKE 'seed-%'");

    const uploadFiles = readdirSync(uploadDir).filter((f) =>
        f.startsWith("seed-"),
    );
    const thumbFiles = readdirSync(thumbDir).filter((f) =>
        f.startsWith("seed-"),
    );

    await Promise.all([
        ...uploadFiles.map((f) => unlink(join(uploadDir, f)).catch(() => {
        })),
        ...thumbFiles.map((f) => unlink(join(thumbDir, f)).catch(() => {
        })),
    ]);
}

async function fetchOrReuseImage(
    url: string,
    filename: string,
    uploadDir: string,
    saveImageBuffer: (bytes: Uint8Array, filename?: string) => Promise<string>,
): Promise<{ filename: string; downloaded: boolean } | null> {
    if (await Bun.file(join(uploadDir, filename)).exists()) {
        return {filename, downloaded: false};
    }
    const bytes = await fetchBuffer(url);
    if (!bytes) return null;
    try {
        const saved = await saveImageBuffer(bytes, filename);
        return {filename: saved, downloaded: true};
    } catch {
        return null;
    }
}

export async function buildPhotoPool(options: {
    picsumCount: number;
    createVariants: boolean;
    uploadDir: string;
    saveImageBuffer: (bytes: Uint8Array, filename?: string) => Promise<string>;
}): Promise<PhotoPoolResult> {
    const {picsumCount, createVariants, uploadDir, saveImageBuffer} = options;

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

    const categoryImageSets = Object.fromEntries(
        CATEGORIES.map((cat) => [cat, [] as string[][]]),
    ) as Record<Category, string[][]>;
    const allSavedImages: string[] = [];
    let fetchedCount = 0;

    const productsWithPhotos = products.filter((p) => (p.images?.length ?? 0) > 0);
    console.log(
        `Downloading ${productsWithPhotos.length} product photo groups...`,
    );
    await runPool(productsWithPhotos, 12, async (prod) => {
        const mappedCat = mapDummyCategory(prod.category);
        const urls = prod.images.slice(0, 6);
        const group: string[] = [];

        for (let idx = 0; idx < urls.length; idx++) {
            const url = urls[idx];
            if (!url) continue;
            const res = await fetchOrReuseImage(
                url,
                `seed-dj-${prod.id}-${idx}.jpg`,
                uploadDir,
                saveImageBuffer,
            );
            if (!res) continue;
            group.push(res.filename);
            allSavedImages.push(res.filename);
            if (res.downloaded) fetchedCount++;
        }
        if (group.length > 0) {
            categoryImageSets[mappedCat].push(group);
        }
    });
    console.log(
        `Saved ${fetchedCount} new product photos (total pool: ${allSavedImages.length}).`,
    );

    if (picsumCount > 0) {
        console.log(`Fetching ${picsumCount} real photos from Picsum...`);
        const indices = Array.from({length: picsumCount}, (_, i) => i + 1);
        const picsumSaved: string[] = [];
        await runPool(indices, 12, async (num) => {
            const res = await fetchOrReuseImage(
                `https://picsum.photos/seed/dolphindrop-${num}/960/720`,
                `seed-picsum-${num}.jpg`,
                uploadDir,
                saveImageBuffer,
            );
            if (!res) return;
            picsumSaved.push(res.filename);
            allSavedImages.push(res.filename);
        });
        console.log(`Picsum pool ready (${picsumSaved.length} photos).`);
    }

    if (createVariants && allSavedImages.length > 0) {
        const sourceSlice = allSavedImages.slice(0, 180);
        let variantCount = 0;
        console.log(
            `Generating detail-crop photo variants from ${sourceSlice.length} base images...`,
        );
        await runPool(sourceSlice, 8, async (baseName, i) => {
            const variantName = `seed-var-${i + 1}.jpg`;
            if (await Bun.file(join(uploadDir, variantName)).exists()) {
                allSavedImages.push(variantName);
                return;
            }
            try {
                const sourcePath = join(uploadDir, baseName);
                const meta = await sharp(sourcePath).metadata();
                const w = meta.width || 800;
                const h = meta.height || 600;
                const cropW = Math.max(240, Math.round(w * 0.72));
                const cropH = Math.max(200, Math.round(h * 0.72));
                const left = Math.max(0, Math.round((w - cropW) * ((i % 3) * 0.4)));
                const top = Math.max(0, Math.round((h - cropH) * ((i % 2) * 0.5)));

                const variantBytes = await sharp(sourcePath)
                    .extract({left, top, width: cropW, height: cropH})
                    .modulate({brightness: i % 2 === 0 ? 1.05 : 0.96, saturation: 1.06})
                    .jpeg({quality: 82})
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
        console.log(
            `Generated ${variantCount} photo variants. Total unique image files on disk: ${allSavedImages.length}.`,
        );
    }

    if (allSavedImages.length === 0) {
        const existingUploads = readdirSync(uploadDir).filter((f) =>
            /\.(jpg|jpeg|png|webp)$/i.test(f),
        );
        allSavedImages.push(...existingUploads);
    }

    return {categoryImageSets, allSavedImages};
}
