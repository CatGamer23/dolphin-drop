import {Database} from "bun:sqlite";
import {mkdirSync} from "node:fs";
import {join} from "node:path";
import {DATA_DIR} from "../config";

export interface ItemRecord {
    id: string;
    title: string;
    category: string;
    location: string;
    description: string;
    status: "Unclaimed" | "Claimed";
    images: string[];
    created_at: string;
}

export interface ItemRow {
    id: string;
    title: string;
    category: string;
    location: string;
    description: string;
    status: "Unclaimed" | "Claimed";
    images_json: string;
    created_at: string;
}

export type SortOrder = "newest" | "oldest" | "most_photos";

export interface QueryItemsParams {
    q?: string;
    category?: string;
    sort?: SortOrder;
    page?: number;
    limit?: number;
}

export interface QueryItemsResult {
    items: ItemRecord[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
    hasMore: boolean;
    queryMs: number;
}

mkdirSync(DATA_DIR, {recursive: true});

export const db = new Database(join(DATA_DIR, "lost_and_found.sqlite"));

db.run("PRAGMA journal_mode = WAL");
db.run("PRAGMA synchronous = NORMAL");
db.run("PRAGMA cache_size = -32000");
db.run("PRAGMA temp_store = MEMORY");

db.run(`
    CREATE TABLE IF NOT EXISTS items
    (
        id          TEXT PRIMARY KEY,
        title       TEXT NOT NULL,
        category    TEXT NOT NULL,
        location    TEXT NOT NULL,
        description TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'Unclaimed',
        images_json TEXT NOT NULL DEFAULT '[]',
        created_at  TEXT NOT NULL
    )
`);

db.run(
    "CREATE INDEX IF NOT EXISTS idx_items_created_at ON items(created_at DESC)",
);
db.run(
    "CREATE INDEX IF NOT EXISTS idx_items_category_created ON items(category, created_at DESC)",
);

const ftsExists = db
    .query(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'items_fts'",
    )
    .get();

db.run(`
  CREATE VIRTUAL TABLE IF NOT EXISTS items_fts USING fts5(
    title,
    location,
    description,
    content='items',
    content_rowid='rowid',
    tokenize='trigram'
  )
`);

db.run(`
  CREATE TRIGGER IF NOT EXISTS items_ai AFTER INSERT ON items BEGIN
    INSERT INTO items_fts(rowid, title, location, description)
    VALUES (new.rowid, new.title, new.location, new.description);
  END;
`);

db.run(`
  CREATE TRIGGER IF NOT EXISTS items_ad AFTER DELETE ON items BEGIN
    INSERT INTO items_fts(items_fts, rowid, title, location, description)
    VALUES ('delete', old.rowid, old.title, old.location, old.description);
  END;
`);

db.run(`
  CREATE TRIGGER IF NOT EXISTS items_au AFTER UPDATE OF title, location, description ON items BEGIN
    INSERT INTO items_fts(items_fts, rowid, title, location, description)
    VALUES ('delete', old.rowid, old.title, old.location, old.description);
    INSERT INTO items_fts(rowid, title, location, description)
    VALUES (new.rowid, new.title, new.location, new.description);
  END;
`);

if (!ftsExists) {
    // noinspection SqlResolve
    db.run("INSERT INTO items_fts(items_fts) VALUES('rebuild')");
}
