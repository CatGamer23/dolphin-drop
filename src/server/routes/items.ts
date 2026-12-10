import {runPool} from "../../shared/pool";
import {isAdminRequest} from "../auth";
import {
    ALLOWED_CATEGORIES,
    getClaimDeleteDelayMs,
    getPublicConfig,
    MAX_FILES_PER_ITEM,
    PAGE_SIZE,
    type PublicConfig,
    UPLOAD_CONCURRENCY,
} from "../config";
import type {ItemRecord, ItemStatus, QueryItemsResult, SortOrder} from "../db/connection";
import {
    appendItemPhotosAtomic,
    deleteItemAtomic,
    insertItem,
    type ItemUpdateFields,
    removeItemPhotoAtomic,
    updateItemAtomic,
} from "../db/mutations";
import {getItemById, getStats, type ItemStats, queryItems} from "../db/queries";
import {jsonError, readJsonBody} from "../http";
import {deleteStoredImage, sanitizeImageName, saveCompressedImage,} from "../images";

/**
 * Maximum accepted JSON payload size in bytes for `PATCH /api/items/:id`.
 */
const MAX_PATCH_BODY_BYTES = 16 * 1024;

/**
 * Allowed pattern for listing IDs in API route parameters (`1..64` URL-safe characters).
 */
const SAFE_ITEM_ID = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Extracts non-empty uploaded `File` entries from the `"photos"` field of a multipart form.
 *
 * @param form - Parsed `FormData` payload.
 * @returns Array of non-empty `File` objects.
 */
function extractUploadedPhotos(form: FormData): File[] {
    return form
        .getAll("photos")
        .filter(
            (entry): entry is File => entry instanceof File && entry.size > 0,
        );
}

/**
 * Compresses and saves a batch of uploaded photos concurrently, rolling back saved files if any fails.
 *
 * @param files - Non-empty uploaded image files to process.
 * @returns Ordered array of generated JPEG filenames.
 * @throws {@link Error}
 * Re-throws the first compression or validation error after deleting any already-written files.
 */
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

/**
 * Validates a listing ID and fetches the corresponding {@link ItemRecord}, returning an error response otherwise.
 *
 * @param id - Raw listing ID from the URL path.
 * @returns The matching {@link ItemRecord}, or a `400`/`404` JSON error {@link Response}.
 */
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

/**
 * Validates required presence and maximum character lengths for listing text fields.
 *
 * @param fields - Trimmed `title`, `location`, and `description` values.
 * @returns A `400` JSON error {@link Response} when invalid, or `null` when valid.
 */
function validateItemTextFields(fields: {
    /** Trimmed listing title. */
    title: string;
    /** Trimmed campus location string. */
    location: string;
    /** Trimmed item description text. */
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

/**
 * Formats a remaining wait duration in milliseconds into a compact human-readable string.
 *
 * @param ms - Remaining wait time in milliseconds.
 * @returns Formatted duration such as `"45m"`, `"3h 15m"`, or `"1d 2h"`.
 */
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

/**
 * Reads and trims a string field from `FormData`, falling back when absent or non-string.
 *
 * @param form - Parsed `FormData` payload.
 * @param key - Field name to extract.
 * @param fallback - Value returned when the field is missing or not a string.
 * @returns Trimmed string value or `fallback`.
 */
function getFormText(form: FormData, key: string, fallback = ""): string {
    const value = form.get(key);
    return typeof value === "string" ? value.trim() : fallback;
}

/**
 * Validates and merges a partial `PATCH` JSON body against an existing {@link ItemRecord}.
 *
 * @remarks
 * Rejects non-string values for `title`, `location`, `description`, and `category` with `400`.
 *
 * @param body - Parsed JSON request payload.
 * @param existing - Current persisted listing record.
 * @returns Validated {@link ItemUpdateFields}, or a `400` JSON error {@link Response}.
 */
function parseItemUpdatePayload(
    body: Record<string, unknown>,
    existing: ItemRecord,
): ItemUpdateFields | Response {
    if (
        (body.title !== undefined && typeof body.title !== "string") ||
        (body.location !== undefined && typeof body.location !== "string") ||
        (body.description !== undefined && typeof body.description !== "string")
    ) {
        return jsonError("Title, location, and description must be strings", 400);
    }

    const title =
        body.title !== undefined ? body.title.trim() : existing.title;
    const location =
        body.location !== undefined ? body.location.trim() : existing.location;
    const description =
        body.description !== undefined
            ? body.description.trim()
            : existing.description;

    const validationErr = validateItemTextFields({
        title,
        location,
        description,
    });
    if (validationErr) return validationErr;

    let category = existing.category;
    if (body.category !== undefined) {
        if (typeof body.category !== "string") {
            return jsonError("Invalid category", 400);
        }
        const nextCat = body.category.trim();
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

/**
 * Handles `GET /api/config` by returning the public runtime configuration JSON.
 *
 * @returns A JSON {@link Response} containing {@link PublicConfig}.
 */
export function handleGetConfig(): Response {
    return Response.json(getPublicConfig());
}

/**
 * Handles `GET /api/stats` by returning aggregate listing and photo counts.
 *
 * @returns A JSON {@link Response} containing {@link ItemStats}.
 */
export function handleGetStats(): Response {
    return Response.json(getStats());
}

/**
 * Handles `GET /api/items` by querying paginated, filtered, and sorted listings.
 *
 * @param url - Parsed request URL carrying `q`, `category`, `status`, `sort`, `page`, `cursor`, and `limit` query params.
 * @returns A JSON {@link Response} containing {@link QueryItemsResult}.
 */
export function handleGetItems(url: URL): Response {
    const q = (url.searchParams.get("q") ?? "").slice(0, 120);
    const rawCat = url.searchParams.get("category") ?? "";
    const category = ALLOWED_CATEGORIES.has(rawCat) ? rawCat : "";
    const rawStatus = url.searchParams.get("status") ?? "";
    const status: ItemStatus | "" =
        rawStatus === "Unclaimed" || rawStatus === "Claimed" ? rawStatus : "";
    const rawSort = url.searchParams.get("sort") ?? "";
    const sort: SortOrder =
        rawSort === "oldest" ||
        rawSort === "most_photos" ||
        rawSort === "relevance"
            ? rawSort
            : "newest";
    const page = Number(url.searchParams.get("page") ?? 1);
    const limit = Number(url.searchParams.get("limit") ?? PAGE_SIZE);
    const cursor = url.searchParams.get("cursor") ?? undefined;
    return Response.json(
        queryItems({q, category, status, sort, page, limit, cursor}),
    );
}

/**
 * Handles `GET /api/items/:id` by returning a single listing record.
 *
 * @param id - Listing identifier from the route path.
 * @returns A JSON {@link Response} with the {@link ItemRecord}, or `400`/`404` on error.
 */
export function handleGetItem(id: string): Response {
    const existing = findItemOrError(id);
    if (existing instanceof Response) return existing;
    return Response.json(existing);
}

/**
 * Handles `POST /api/items` (admin only) to create a new listing with optional uploaded photos.
 *
 * @param req - Authenticated `multipart/form-data` HTTP request.
 * @returns A `201` JSON {@link Response} with the created {@link ItemRecord}, or `400`/`401` on error.
 */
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

/**
 * Handles `PATCH /api/items/:id` (admin only) to atomically update listing metadata, claim status, or photo order.
 *
 * @remarks
 * Enforces {@link MAX_PATCH_BODY_BYTES} (`16 KiB`) before parsing JSON, returning `413` if exceeded,
 * and validates `images` permutations inside a transaction (`409` on concurrent photo changes).
 *
 * @param req - Authenticated HTTP request with a JSON update payload.
 * @param id - Listing identifier from the route path.
 * @returns A JSON {@link Response} containing the updated {@link ItemRecord}, or a `400`/`401`/`404`/`409`/`413` error response.
 */
export async function handleUpdateItem(
    req: Request,
    id: string,
): Promise<Response> {
    if (!isAdminRequest(req)) {
        return jsonError("Unauthorized", 401);
    }
    if (!SAFE_ITEM_ID.test(id)) {
        return jsonError("Invalid item ID", 400);
    }

    const parsedBody = await readJsonBody(req, MAX_PATCH_BODY_BYTES);
    if (!parsedBody.ok) {
        return parsedBody.response;
    }
    if (
        !parsedBody.data ||
        typeof parsedBody.data !== "object" ||
        Array.isArray(parsedBody.data)
    ) {
        return jsonError("Invalid JSON body", 400);
    }

    const body = parsedBody.data as Record<string, unknown>;
    let nextImagesOrder: string[] | undefined;
    if (body.images !== undefined) {
        if (
            !Array.isArray(body.images) ||
            body.images.length > MAX_FILES_PER_ITEM ||
            !body.images.every(
                (name): name is string =>
                    typeof name === "string" && sanitizeImageName(name) === name,
            )
        ) {
            return jsonError("Images must be a valid array of photo filenames", 400);
        }
        nextImagesOrder = body.images;
    }

    const result = updateItemAtomic(
        id,
        (existing) => {
            const parsed = parseItemUpdatePayload(body, existing);
            if (parsed instanceof Response) {
                return {ok: false, error: parsed};
            }
            return {ok: true, fields: parsed};
        },
        nextImagesOrder,
    );

    if (!result.ok) {
        if (result.reason === "not_found") return jsonError("Not found", 404);
        if (result.reason === "images_conflict") {
            return jsonError(
                "Photos changed or do not match the listing — please refresh and try again.",
                409,
            );
        }
        if (result.reason === "validation") return result.error;
        return jsonError("Update failed", 400);
    }
    return Response.json(result.record);
}

/**
 * Handles `POST /api/items/:id/photos` (admin only) to atomically append photos to an existing listing.
 *
 * @remarks
 * Processes uploads concurrently via {@link processPhotoBatch} and commits via {@link appendItemPhotosAtomic},
 * cleaning up newly written files on disk if the listing was concurrently deleted or reached capacity.
 *
 * @param req - Authenticated `multipart/form-data` HTTP request with `"photos"` files.
 * @param id - Listing identifier from the route path.
 * @returns A JSON {@link Response} containing the updated {@link ItemRecord}, or an error response.
 */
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
        const committed = appendItemPhotosAtomic(
            existing.id,
            added,
            MAX_FILES_PER_ITEM,
        );
        if (!committed.ok) {
            await Promise.all(added.map((name) => deleteStoredImage(name)));
            if (committed.reason === "not_found") {
                return jsonError("Not found", 404);
            }
            return jsonError(
                committed.remaining <= 0
                    ? `Listing already has ${MAX_FILES_PER_ITEM} photos`
                    : `You can add up to ${committed.remaining} more photo${committed.remaining === 1 ? "" : "s"} to this listing`,
                400,
            );
        }
        return Response.json(committed.record);
    } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Upload failed";
        return jsonError(message, 400);
    }
}

/**
 * Handles `DELETE /api/items/:id/photos/:file` (admin only) to detach a photo and delete unreferenced files.
 *
 * @param req - Authenticated HTTP request.
 * @param id - Listing identifier from the route path.
 * @param rawFilename - Decoded photo filename segment from the route path.
 * @returns A JSON {@link Response} with the updated {@link ItemRecord}, or `400`/`401`/`404` on error.
 */
export async function handleDeleteItemPhoto(
    req: Request,
    id: string,
    rawFilename: string,
): Promise<Response> {
    if (!isAdminRequest(req)) {
        return jsonError("Unauthorized", 401);
    }
    if (!SAFE_ITEM_ID.test(id)) {
        return jsonError("Invalid item ID", 400);
    }

    const safeName = sanitizeImageName(rawFilename);
    if (!safeName) {
        return jsonError("Photo not found", 404);
    }

    const removed = removeItemPhotoAtomic(id, safeName);
    if (!removed.ok) {
        return jsonError(
            removed.reason === "not_found" ? "Not found" : "Photo not found",
            404,
        );
    }

    await Promise.all(removed.unreferenced.map((name) => deleteStoredImage(name)));
    return Response.json(removed.record);
}

/**
 * Handles `DELETE /api/items/:id` (admin only) to permanently remove a claimed listing after the delay window.
 *
 * @remarks
 * Fails closed with `409` if `status !== "Claimed"`, `claimed_at` is missing or unparseable, or
 * the configured claim-to-delete delay has not yet elapsed.
 *
 * @param req - Authenticated HTTP request.
 * @param id - Listing identifier from the route path.
 * @returns A `204` empty response on deletion, or `400`/`401`/`404`/`409` on validation or delay failure.
 */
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
    if (!Number.isFinite(claimedMs)) {
        return jsonError(
            "Listing must be marked as Claimed before it can be removed.",
            409,
        );
    }
    const unlockAtMs = claimedMs + delayMs;
    if (Date.now() < unlockAtMs) {
        const remaining = formatRemainingWait(unlockAtMs - Date.now());
        return Response.json(
            {
                error: `Claimed listings can be removed in ${remaining}.`,
                deleteAvailableAt: new Date(unlockAtMs).toISOString(),
            },
            {status: 409},
        );
    }

    const unreferenced = deleteItemAtomic(id, existing.images);
    await Promise.all(unreferenced.map((name) => deleteStoredImage(name)));
    return new Response(null, {status: 204});
}
