import {db, type ItemRecord, type ItemStatus} from "./connection";

export interface ItemUpdateFields {
    title: string;
    category: string;
    location: string;
    description: string;
    status: ItemStatus;
    claimed_at: string | null;
}

// noinspection SqlResolve
const insertStmt = db.prepare(
    `INSERT INTO items (id, title, category, location, description, status, claimed_at, images_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

// noinspection SqlResolve
const upsertStmt = db.prepare(
    `INSERT OR
     REPLACE
     INTO items (id, title, category, location, description, status, claimed_at, images_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
);

// noinspection SqlResolve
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

const updateImagesStmt = db.prepare(
    "UPDATE items SET images_json = ? WHERE id = ?",
);

const deleteByIdStmt = db.prepare("DELETE FROM items WHERE id = ?");

type ItemColumnTuple = readonly [
    string,
    string,
    string,
    string,
    string,
    ItemStatus,
        string | null,
    string,
    string,
];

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
        item.created_at,
    ] as const;
}

export function insertItem(item: ItemRecord): void {
    insertStmt.run(...bindItemArgs(item));
}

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

export function updateItemImages(id: string, images: string[]): void {
    updateImagesStmt.run(JSON.stringify(images), id);
}

export const insertItemsBulk = db.transaction((items: ItemRecord[]) => {
    for (const item of items) {
        upsertStmt.run(...bindItemArgs(item));
    }
});

export function deleteItemById(id: string): void {
    deleteByIdStmt.run(id);
}
