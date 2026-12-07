import {runPool} from "../../shared/pool";
import {isAdminRequest} from "../auth";
import {ALLOWED_CATEGORIES, MAX_FILES_PER_ITEM} from "../config";
import type {ItemRecord, SortOrder} from "../db/connection";
import {deleteItemById, insertItem, updateItemImages,} from "../db/mutations";
import {getItemById, getStats, queryItems} from "../db/queries";
import {jsonError} from "../http";
import {deleteStoredImage, saveCompressedImage} from "../images";

const UPLOAD_CONCURRENCY = 3;
const SAFE_ITEM_ID = /^[a-zA-Z0-9_-]{1,64}$/;

function extractUploadedPhotos(form: FormData): File[] {
    return form
        .getAll("photos")
        .filter(
            (entry): entry is File => entry instanceof File && entry.size > 0,
        );
}

async function processPhotoBatch(files: File[]): Promise<string[]> {
    const saved: string[] = [];
    try {
        return await runPool(files, UPLOAD_CONCURRENCY, async (file) => {
            const name = await saveCompressedImage(file);
            saved.push(name);
            return name;
        });
    } catch (err) {
        await Promise.all(saved.map((name) => deleteStoredImage(name)));
        throw err;
    }
}

function findItemOrError(id: string): ItemRecord | Response {
    if (!SAFE_ITEM_ID.test(id)) {
        return jsonError("Invalid item ID", 400);
    }
    const existing = getItemById(id);
    if (!existing) {
        return jsonError("Not found", 404);
    }
    return existing;
}

export function handleGetStats(): Response {
    return Response.json(getStats());
}

export function handleGetItems(url: URL): Response {
    const q = (url.searchParams.get("q") ?? "").slice(0, 120);
    const rawCat = url.searchParams.get("category") ?? "";
    const category = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : "";
    const sort = (url.searchParams.get("sort") ?? "newest") as SortOrder;
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Number(url.searchParams.get("limit") ?? 36);
    return Response.json(queryItems({q, category, sort, page, limit}));
}

export async function handleCreateItem(req: Request): Promise<Response> {
    if (!isAdminRequest(req)) {
        return jsonError("Unauthorized", 401);
    }

    try {
        const form = await req.formData();
        const title = String(form.get("title") ?? "").trim();
        const rawCategory = String(form.get("category") ?? "Other").trim();
        const category = ALLOWED_CATEGORIES.has(rawCategory)
            ? rawCategory
            : "Other";
        const location = String(form.get("location") ?? "").trim();
        const description = String(form.get("description") ?? "").trim();

        if (!title || !location || !description) {
            return jsonError("Title, location, and description are required", 400);
        }

        if (
            title.length > 120 ||
            location.length > 120 ||
            description.length > 1000
        ) {
            return jsonError(
                "Title/location max 120 chars; description max 1000 chars",
                400,
            );
        }

        const validFiles = extractUploadedPhotos(form);
        if (validFiles.length > MAX_FILES_PER_ITEM) {
            return jsonError(`Maximum ${MAX_FILES_PER_ITEM} photos per listing`, 400);
        }

        const images = await processPhotoBatch(validFiles);
        const record: ItemRecord = {
            id: crypto.randomUUID(),
            title,
            category,
            location,
            description,
            status: "Unclaimed",
            images,
            created_at: new Date().toISOString(),
        };

        insertItem(record);
        return Response.json(record, {status: 201});
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Upload failed";
        return jsonError(message, 400);
    }
}

export async function handleAddItemPhotos(
    req: Request,
    id: string,
): Promise<Response> {
    if (!isAdminRequest(req)) {
        return jsonError("Unauthorized", 401);
    }

    const existing = findItemOrError(id);
    if (existing instanceof Response) return existing;

    try {
        const form = await req.formData();
        const validFiles = extractUploadedPhotos(form);
        if (validFiles.length === 0) {
            return jsonError("Select at least one valid photo to add", 400);
        }

        const remaining = MAX_FILES_PER_ITEM - existing.images.length;
        if (remaining <= 0) {
            return jsonError(
                `Listing already has ${MAX_FILES_PER_ITEM} photos`,
                400,
            );
        }

        if (validFiles.length > remaining) {
            return jsonError(
                `You can add up to ${remaining} more photo${remaining === 1 ? "" : "s"} to this listing`,
                400,
            );
        }

        const added = await processPhotoBatch(validFiles);
        const updatedImages = [...existing.images, ...added];
        updateItemImages(existing.id, updatedImages);
        return Response.json({...existing, images: updatedImages});
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Upload failed";
        return jsonError(message, 400);
    }
}

export async function handleDeleteItem(
    req: Request,
    id: string,
): Promise<Response> {
    if (!isAdminRequest(req)) {
        return jsonError("Unauthorized", 401);
    }

    const existing = findItemOrError(id);
    if (existing instanceof Response) return existing;

    await Promise.all(
        existing.images.map((imgName) => deleteStoredImage(imgName)),
    );
    deleteItemById(id);
    return new Response(null, {status: 204});
}
