import {db, type ItemRecord, type ItemRow, type ItemStatus} from "./connection";
import {parseImagesJson, toRecord} from "./queries";

/**
 * Editable metadata and claim-status fields accepted when updating a listing.
 */
export interface ItemUpdateFields {
    /** Updated item title. */
    title: string;
    /** Updated category label. */
    category: string;
    /** Updated found location. */
    location: string;
    /** Updated item description. */
    description: string;
    /** Updated claim status. */
    status: ItemStatus;
    /** ISO-8601 timestamp when claimed, or `null` when unclaimed. */
    claimed_at: string | null;
}

// noinspection SqlResolve
/**
 * Prepared SQLite statement for inserting a new listing row.
 */
const insertStmt = db.prepare(
    `INSERT INTO items (id, title, category, location, description, status, claimed_at, images_json, image_count,
                        created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

// noinspection SqlResolve
/**
 * Prepared SQLite statement for inserting or replacing a listing row during bulk seeding.
 */
const upsertStmt = db.prepare(
    `INSERT OR
     REPLACE
     INTO items (id, title, category, location, description, status, claimed_at, images_json, image_count, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

// noinspection SqlResolve
/**
 * Prepared SQLite statement for updating a listing's editable fields and status.
 */
const updateItemStmt = db.prepare(
    `UPDATE items
     SET title       = ?,
         category    = ?,
         location    = ?,
         description = ?,
         status      = ?,
         claimed_at  = ?
     WHERE id = ?`,
);

// noinspection SqlResolve
/**
 * Prepared SQLite statement for replacing a listing's image array and cached image count.
 */
const updateImagesStmt = db.prepare(
    "UPDATE items SET images_json = ?, image_count = ? WHERE id = ?",
);

/**
 * Prepared SQLite statement for deleting a listing by primary key.
 */
const deleteByIdStmt = db.prepare("DELETE FROM items WHERE id = ?");

/**
 * Prepared SQLite query fetching a single row inside a write transaction.
 */
const getItemTxStmt = db.query("SELECT * FROM items WHERE id = ?");

/**
 * Prepared SQLite query verifying whether an image filename remains referenced inside a transaction.
 */
const imageRefTxStmt = db.query(`
    SELECT 1 AS used
    FROM items, json_each(items.images_json)
    WHERE json_each.value = ?
    LIMIT 1
`);

/**
 * Positional tuple of bound SQL column values for inserting or upserting an {@link ItemRecord}.
 */
type ItemColumnTuple = readonly [
    string,
    string,
    string,
    string,
    string,
    ItemStatus,
        string | null,
    string,
    number,
    string,
];

/**
 * Serializes an {@link ItemRecord} into the positional parameter tuple expected by insert/upsert statements.
 *
 * @param item - Listing record to bind.
 * @returns A read-only tuple matching the `items` column order.
 */
function bindItemArgs(item: ItemRecord): ItemColumnTuple {
    return [
        item.id,
        item.title,
        item.category,
        item.location,
        item.description,
        item.status,
        item.claimed_at,
        JSON.stringify(item.images),
        item.images.length,
        item.created_at,
    ] as const;
}

/**
 * Inserts a new listing into the `items` table.
 *
 * @param item - Complete listing record to persist.
 */
export function insertItem(item: ItemRecord): void {
    insertStmt.run(...bindItemArgs(item));
}

/**
 * Updates an existing listing's text fields, category, and claim status.
 *
 * @param id - Identifier of the listing to update.
 * @param fields - Validated replacement fields.
 */
export function updateItemById(id: string, fields: ItemUpdateFields): void {
    updateItemStmt.run(
        fields.title,
        fields.category,
        fields.location,
        fields.description,
        fields.status,
        fields.claimed_at,
        id,
    );
}

/**
 * Replaces the stored photo list and cached `image_count` for a listing.
 *
 * @param id - Identifier of the listing to update.
 * @param images - Ordered array of image filenames.
 */
export function updateItemImages(id: string, images: string[]): void {
    updateImagesStmt.run(JSON.stringify(images), images.length, id);
}

/**
 * Bulk-upserts an array of listing records inside a single SQLite transaction.
 *
 * @param items - Listing records to insert or replace.
 */
export const insertItemsBulk = db.transaction((items: ItemRecord[]): void => {
    for (const item of items) {
        upsertStmt.run(...bindItemArgs(item));
    }
});

/**
 * Deletes a single listing by its identifier.
 *
 * @param id - Identifier of the listing to delete.
 */
export function deleteItemById(id: string): void {
    deleteByIdStmt.run(id);
}

/**
 * Filters candidate filenames down to those no longer referenced by any row in `items`.
 *
 * @param candidates - Image filenames to inspect.
 * @returns Deduplicated filenames with zero remaining database references.
 */
function collectUnreferenced(candidates: string[]): string[] {
    const unreferenced: string[] = [];
    for (const name of new Set(candidates)) {
        if (imageRefTxStmt.get(name) === null) {
            unreferenced.push(name);
        }
    }
    return unreferenced;
}

/**
 * Checks whether `candidate` is an exact permutation of `current` (same elements and counts).
 *
 * @param current - Current image filename array in SQLite.
 * @param candidate - Proposed reordered image filename array.
 * @returns `true` if `candidate` contains the exact same filenames as `current`.
 */
function isExactImagePermutation(current: string[], candidate: string[]): boolean {
    if (current.length !== candidate.length) return false;
    const counts = new Map<string, number>();
    for (const name of current) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    for (const name of candidate) {
        const rem = counts.get(name);
        if (!rem) return false;
        if (rem === 1) counts.delete(name);
        else counts.set(name, rem - 1);
    }
    return counts.size === 0;
}

/**
 * Result returned by {@link appendItemPhotosAtomic}.
 */
export type AppendPhotosResult =
    | {
    /** Indicates photos were appended successfully. */
    ok: true;
    /** Updated listing record with appended photos. */
    record: ItemRecord;
}
    | {
    /** Indicates the listing no longer exists. */
    ok: false;
    /** Failure reason. */
    reason: "not_found";
}
    | {
    /** Indicates appending would exceed `MAX_FILES_PER_ITEM`. */
    ok: false;
    /** Failure reason. */
    reason: "limit";
    /** Remaining photo slots available on the listing. */
    remaining: number;
};

/**
 * Atomically appends uploaded photo filenames to a listing inside a SQLite transaction,
 * verifying existence and the `maxFiles` cap against the latest stored `images_json`.
 *
 * @param id - Listing identifier to update.
 * @param added - Newly processed JPEG filenames to append.
 * @param maxFiles - Maximum photos permitted per listing.
 * @returns Outcome with the updated {@link ItemRecord} or a conflict/limit reason.
 */
export const appendItemPhotosAtomic = db.transaction(
    (id: string, added: string[], maxFiles: number): AppendPhotosResult => {
        const row = getItemTxStmt.get(id) as ItemRow | null;
        if (!row) {
            return {ok: false, reason: "not_found"};
        }
        const current = parseImagesJson(row.images_json);
        const remaining = Math.max(0, maxFiles - current.length);
        if (added.length > remaining) {
            return {ok: false, reason: "limit", remaining};
        }
        const nextImages = [...current, ...added];
        updateImagesStmt.run(JSON.stringify(nextImages), nextImages.length, id);
        return {
            ok: true,
            record: {
                ...toRecord(row),
                images: nextImages,
            },
        };
    },
);

/**
 * Result returned by {@link removeItemPhotoAtomic}.
 */
export type RemovePhotoResult =
    | {
    /** Indicates the photo was detached successfully. */
    ok: true;
    /** Updated listing record without the removed photo. */
    record: ItemRecord;
    /** Deduplicated image filenames no longer referenced by any listing. */
    unreferenced: string[];
}
    | {
    /** Indicates either the listing or target photo was not found. */
    ok: false;
    /** Failure reason. */
    reason: "not_found" | "photo_not_found";
};

/**
 * Atomically removes a photo from a listing using the latest stored `images_json` and reports orphaned files.
 *
 * @param id - Listing identifier to update.
 * @param targetName - Sanitized photo filename to detach.
 * @returns Updated {@link ItemRecord} and orphaned filenames, or a not-found reason.
 */
export const removeItemPhotoAtomic = db.transaction(
    (id: string, targetName: string): RemovePhotoResult => {
        const row = getItemTxStmt.get(id) as ItemRow | null;
        if (!row) {
            return {ok: false, reason: "not_found"};
        }
        const current = parseImagesJson(row.images_json);
        if (!current.includes(targetName)) {
            return {ok: false, reason: "photo_not_found"};
        }
        const nextImages = current.filter((img) => img !== targetName);
        updateImagesStmt.run(JSON.stringify(nextImages), nextImages.length, id);
        return {
            ok: true,
            record: {
                ...toRecord(row),
                images: nextImages,
            },
            unreferenced: collectUnreferenced([targetName]),
        };
    },
);

/**
 * Result returned by {@link updateItemAtomic}.
 *
 * @typeParam E - Validation error payload type produced by `buildFields`.
 */
export type UpdateItemAtomicResult<E> =
    | {
    /** Indicates the listing was updated successfully. */
    ok: true;
    /** Updated listing record. */
    record: ItemRecord;
}
    | {
    /** Indicates a missing record or a concurrent photo permutation conflict. */
    ok: false;
    /** Conflict or not-found reason. */
    reason: "not_found" | "images_conflict";
}
    | {
    /** Indicates field validation failed inside the transaction. */
    ok: false;
    /** Validation failure discriminator. */
    reason: "validation";
    /** Validation error returned by `buildFields`. */
    error: E;
};

/**
 * Atomically reads, validates, and updates a listing's metadata, status, and optional photo order.
 *
 * @typeParam E - Validation error response type produced by `buildFields`.
 * @param id - Listing identifier to update.
 * @param buildFields - Callback receiving the latest {@link ItemRecord} and returning validated {@link ItemUpdateFields} or an error.
 * @param nextImagesOrder - Optional reordered photo filename list; must be an exact permutation of current images.
 * @returns Updated {@link ItemRecord} or a conflict/validation/not-found outcome.
 */
export function updateItemAtomic<E>(
    id: string,
    buildFields: (existing: ItemRecord) => { ok: true; fields: ItemUpdateFields } | { ok: false; error: E },
    nextImagesOrder?: string[],
): UpdateItemAtomicResult<E> {
    const tx = db.transaction((): UpdateItemAtomicResult<E> => {
        const row = getItemTxStmt.get(id) as ItemRow | null;
        if (!row) {
            return {ok: false, reason: "not_found"};
        }
        const existing = toRecord(row);
        const built = buildFields(existing);
        if (!built.ok) {
            return {ok: false, reason: "validation", error: built.error};
        }

        let finalImages = existing.images;
        if (nextImagesOrder !== undefined) {
            if (!isExactImagePermutation(existing.images, nextImagesOrder)) {
                return {ok: false, reason: "images_conflict"};
            }
            finalImages = [...nextImagesOrder];
            updateImagesStmt.run(JSON.stringify(finalImages), finalImages.length, id);
        }

        const {fields} = built;
        updateItemStmt.run(
            fields.title,
            fields.category,
            fields.location,
            fields.description,
            fields.status,
            fields.claimed_at,
            id,
        );

        return {
            ok: true,
            record: {
                ...existing,
                ...fields,
                images: finalImages,
            },
        };
    });
    return tx();
}

/**
 * Atomically deletes a listing and returns any of its image filenames that became orphaned.
 *
 * @param id - Listing identifier to delete.
 * @param itemImages - Image filenames formerly attached to the listing.
 * @returns Deduplicated filenames from `itemImages` no longer referenced by any remaining listing.
 */
export const deleteItemAtomic = db.transaction(
    (id: string, itemImages: string[]): string[] => {
        const row = getItemTxStmt.get(id) as ItemRow | null;
        const imagesToCheck = row ? parseImagesJson(row.images_json) : itemImages;
        deleteByIdStmt.run(id);
        return collectUnreferenced(imagesToCheck);
    },
);
