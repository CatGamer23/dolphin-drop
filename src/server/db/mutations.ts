import {db, type ItemRecord} from "./connection";

const insertStmt = db.prepare(
    `INSERT INTO items (id, title, category, location, description, status, images_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
);

const upsertStmt = db.prepare(
    `INSERT OR
     REPLACE
     INTO items (id, title, category, location, description, status, images_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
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
    ItemRecord["status"],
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
        JSON.stringify(item.images),
        item.created_at,
    ] as const;
}

export function insertItem(item: ItemRecord): void {
    insertStmt.run(...bindItemArgs(item));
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
