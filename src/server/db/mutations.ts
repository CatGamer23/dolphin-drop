import {db, type ItemRecord, type ItemStatus} from "./connection";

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
 * Atomically removes a photo from a listing and reports whether the image file is now orphaned.
 *
 * @param id - Listing identifier to update.
 * @param nextImages - Remaining image filenames after removal.
 * @param removedName - Filename that was removed from the listing.
 * @returns An array containing `removedName` if it is no longer referenced by any listing, otherwise empty.
 */
export const removeItemPhotoAtomic = db.transaction(
    (id: string, nextImages: string[], removedName: string): string[] => {
        updateImagesStmt.run(JSON.stringify(nextImages), nextImages.length, id);
        return collectUnreferenced([removedName]);
    },
);

/**
 * Atomically deletes a listing and returns any of its image filenames that became orphaned.
 *
 * @param id - Listing identifier to delete.
 * @param itemImages - Image filenames formerly attached to the listing.
 * @returns Deduplicated filenames from `itemImages` no longer referenced by any remaining listing.
 */
export const deleteItemAtomic = db.transaction(
    (id: string, itemImages: string[]): string[] => {
        deleteByIdStmt.run(id);
        return collectUnreferenced(itemImages);
    },
);
