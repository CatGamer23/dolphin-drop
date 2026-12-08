import {runPool} from "../../shared/pool";
import {isAdminRequest} from "../auth";
import {
    ALLOWED_CATEGORIES,
    getClaimDeleteDelayMs,
    getPublicConfig,
    MAX_FILES_PER_ITEM,
    PAGE_SIZE,
    UPLOAD_CONCURRENCY,
} from "../config";
import type {ItemRecord, ItemStatus, SortOrder} from "../db/connection";
import {
    deleteItemById,
    insertItem,
    type ItemUpdateFields,
    updateItemById,
    updateItemImages,
} from "../db/mutations";
import {getItemById, getStats, isImageReferenced, queryItems} from "../db/queries";
import {jsonError} from "../http";
import {deleteStoredImage, sanitizeImageName, saveCompressedImage,} from "../images";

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

function validateItemTextFields(fields: {
    title: string;
    location: string;
    description: string;
}): Response | null {
    if (!fields.title || !fields.location || !fields.description) {
        return jsonError("Title, location, and description are required", 400);
    }
    if (
        fields.title.length > 120 ||
        fields.location.length > 120 ||
        fields.description.length > 1000
    ) {
        return jsonError(
            "Title/location max 120 chars; description max 1000 chars",
            400,
        );
    }
    return null;
}

function formatRemainingWait(ms: number): string {
    const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours >= 24) {
        const days = Math.floor(hours / 24);
        const remHours = hours % 24;
        return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
    }
    if (hours > 0) {
        return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    }
    return `${minutes}m`;
}

function getFormText(form: FormData, key: string, fallback = ""): string {
    const value = form.get(key);
    return typeof value === "string" ? value.trim() : fallback;
}

function parseItemUpdatePayload(
    body: Record<string, unknown>,
    existing: ItemRecord,
): ItemUpdateFields | Response {
    const title =
        body.title !== undefined ? String(body.title).trim() : existing.title;
    const location =
        body.location !== undefined
            ? String(body.location).trim()
            : existing.location;
    const description =
        body.description !== undefined
            ? String(body.description).trim()
            : existing.description;

    const validationErr = validateItemTextFields({
        title,
        location,
        description,
    });
    if (validationErr) return validationErr;

    let category = existing.category;
    if (body.category !== undefined) {
        const nextCat = String(body.category).trim();
        if (!ALLOWED_CATEGORIES.has(nextCat)) {
            return jsonError("Invalid category", 400);
        }
        category = nextCat;
    }

    let status: ItemStatus = existing.status;
    let claimedAt: string | null = existing.claimed_at;
    if (body.status !== undefined) {
        if (body.status !== "Unclaimed" && body.status !== "Claimed") {
            return jsonError("Status must be Unclaimed or Claimed", 400);
        }
        status = body.status;
        if (status === "Claimed") {
            claimedAt =
                existing.status === "Claimed" && existing.claimed_at
                    ? existing.claimed_at
                    : new Date().toISOString();
        } else {
            claimedAt = null;
        }
    }

    return {
        title,
        category,
        location,
        description,
        status,
        claimed_at: claimedAt,
    };
}

export function handleGetConfig(): Response {
    return Response.json(getPublicConfig());
}

export function handleGetStats(): Response {
    return Response.json(getStats());
}

export function handleGetItems(url: URL): Response {
    const q = (url.searchParams.get("q") ?? "").slice(0, 120);
    const rawCat = url.searchParams.get("category") ?? "";
    const category = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : "";
    const rawStatus = url.searchParams.get("status") ?? "";
    const status: ItemStatus | "" =
        rawStatus === "Unclaimed" || rawStatus === "Claimed" ? rawStatus : "";
    const rawSort = url.searchParams.get("sort") ?? "";
    const sort: SortOrder =
        rawSort === "oldest" || rawSort === "most_photos" ? rawSort : "newest";
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Number(url.searchParams.get("limit") ?? PAGE_SIZE);
    return Response.json(queryItems({q, category, status, sort, page, limit}));
}

export function handleGetItem(id: string): Response {
    const existing = findItemOrError(id);
    if (existing instanceof Response) return existing;
    return Response.json(existing);
}

export async function handleCreateItem(req: Request): Promise<Response> {
    if (!isAdminRequest(req)) {
        return jsonError("Unauthorized", 401);
    }

    try {
        const form = await req.formData();
        const title = getFormText(form, "title");
        const rawCategory = getFormText(form, "category", "Other");
        const category = ALLOWED_CATEGORIES.has(rawCategory)
            ? rawCategory
            : "Other";
        const location = getFormText(form, "location");
        const description = getFormText(form, "description");

        const validationErr = validateItemTextFields({
            title,
            location,
            description,
        });
        if (validationErr) return validationErr;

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
            claimed_at: null,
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

export async function handleUpdateItem(
    req: Request,
    id: string,
): Promise<Response> {
    if (!isAdminRequest(req)) {
        return jsonError("Unauthorized", 401);
    }

    const existing = findItemOrError(id);
    if (existing instanceof Response) return existing;

    const body = (await req.json().catch(() => null)) as Record<
        string,
        unknown
    > | null;
    if (!body || typeof body !== "object") {
        return jsonError("Invalid JSON body", 400);
    }

    const parsed = parseItemUpdatePayload(body, existing);
    if (parsed instanceof Response) return parsed;

    updateItemById(existing.id, parsed);
    return Response.json({...existing, ...parsed});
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

async function deleteUnreferencedImages(names: string[]): Promise<void> {
    const unique = Array.from(new Set(names));
    await Promise.all(
        unique.map((name) =>
            isImageReferenced(name) ? Promise.resolve() : deleteStoredImage(name),
        ),
    );
}

export async function handleDeleteItemPhoto(
    req: Request,
    id: string,
    rawFilename: string,
): Promise<Response> {
    if (!isAdminRequest(req)) {
        return jsonError("Unauthorized", 401);
    }

    const existing = findItemOrError(id);
    if (existing instanceof Response) return existing;

    const safeName = sanitizeImageName(rawFilename);
    if (!safeName || !existing.images.includes(safeName)) {
        return jsonError("Photo not found", 404);
    }

    const updatedImages = existing.images.filter((img) => img !== safeName);
    updateItemImages(existing.id, updatedImages);
    await deleteUnreferencedImages([safeName]);
    return Response.json({...existing, images: updatedImages});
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

    if (existing.status !== "Claimed" || !existing.claimed_at) {
        return jsonError(
            "Listing must be marked as Claimed before it can be removed.",
            409,
        );
    }

    const delayMs = getClaimDeleteDelayMs();
    const claimedMs = Date.parse(existing.claimed_at);
    const unlockAtMs = claimedMs + delayMs;
    if (Number.isFinite(claimedMs) && Date.now() < unlockAtMs) {
        const remaining = formatRemainingWait(unlockAtMs - Date.now());
        return Response.json(
            {
                error: `Claimed listings can be removed in ${remaining}.`,
                deleteAvailableAt: new Date(unlockAtMs).toISOString(),
            },
            {status: 409},
        );
    }

    deleteItemById(id);
    await deleteUnreferencedImages(existing.images);
    return new Response(null, {status: 204});
}
