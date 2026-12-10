import {Database} from "bun:sqlite";
import {mkdirSync} from "node:fs";
import {join} from "node:path";
import {DATA_DIR} from "../config";
import type {queryItems} from "./queries";

/**
 * Claim status of a lost-and-found listing.
 */
export type ItemStatus = "Unclaimed" | "Claimed";

/**
 * Hydrated lost-and-found listing record returned by the database and HTTP API.
 */
export interface ItemRecord {
    /** Unique listing identifier (UUID or seed ID). */
    id: string;
    /** Short item title. */
    title: string;
    /** Category label for the item. */
    category: string;
    /** Campus location where the item was found. */
    location: string;
    /** Detailed item description and intake notes. */
    description: string;
    /** Current claim state. */
    status: ItemStatus;
    /** ISO-8601 timestamp when the item was marked claimed, or `null` if unclaimed. */
    claimed_at: string | null;
    /** Ordered list of stored JPEG filenames associated with the listing. */
    images: string[];
    /** ISO-8601 creation timestamp. */
    created_at: string;
}

/**
 * Raw SQLite row shape from the `items` table before JSON deserialization.
 */
export interface ItemRow {
    /** Unique listing identifier. */
    id: string;
    /** Short item title. */
    title: string;
    /** Category label for the item. */
    category: string;
    /** Campus location where the item was found. */
    location: string;
    /** Detailed item description. */
    description: string;
    /** Current claim state. */
    status: ItemStatus;
    /** ISO-8601 claimed timestamp, or `null`. */
    claimed_at: string | null;
    /** JSON-encoded array of image filenames. */
    images_json: string;
    /** ISO-8601 creation timestamp. */
    created_at: string;
}

/**
 * Supported sort orders for listing queries.
 */
export type SortOrder = "newest" | "oldest" | "most_photos" | "relevance";

/**
 * Filter, sort, and pagination parameters accepted by {@link queryItems}.
 */
export interface QueryItemsParams {
    /** Free-text search query matched against title, location, and description. */
    q?: string;
    /** Exact category filter, or empty string for all categories. */
    category?: string;
    /** Claim status filter, or empty string for all statuses. */
    status?: ItemStatus | "";
    /** Sort order for matching results. */
    sort?: SortOrder;
    /** One-based page index to retrieve. */
    page?: number;
    /** Maximum records per page (clamped to `1..100`). */
    limit?: number;
    /** Opaque keyset pagination cursor returned by a previous {@link QueryItemsResult}. */
    cursor?: string;
}

/**
 * Paginated query response returned by {@link queryItems}.
 */
export interface QueryItemsResult {
    /** Listings on the requested page. */
    items: ItemRecord[];
    /** Total number of listings matching the active filters. */
    total: number;
    /** Effective clamped one-based page number. */
    page: number;
    /** Effective clamped page size limit. */
    limit: number;
    /** Total number of available pages (minimum `1`). */
    totalPages: number;
    /** Whether additional pages exist beyond `page`. */
    hasMore: boolean;
    /** Opaque keyset cursor for fetching the next page without `OFFSET` drift, or `null`. */
    nextCursor: string | null;
    /** Query execution duration in milliseconds. */
    queryMs: number;
}

mkdirSync(DATA_DIR, {recursive: true});

/**
 * Shared SQLite database handle configured with WAL mode and FTS5 trigram search.
 */
export const db = new Database(join(DATA_DIR, "lost_and_found.sqlite"));

db.run("PRAGMA journal_mode = WAL");
db.run("PRAGMA synchronous = NORMAL");
db.run("PRAGMA cache_size = -32000");
db.run("PRAGMA temp_store = MEMORY");

db.run(`
    CREATE TABLE IF NOT EXISTS items
    (
        id          TEXT PRIMARY KEY,
        title       TEXT    NOT NULL,
        category    TEXT    NOT NULL,
        location    TEXT    NOT NULL,
        description TEXT    NOT NULL,
        status      TEXT    NOT NULL DEFAULT 'Unclaimed',
        claimed_at  TEXT,
        images_json TEXT    NOT NULL DEFAULT '[]',
        image_count INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT    NOT NULL
    )
`);

/**
 * Existing column metadata for the `items` table used to apply additive migrations.
 */
const itemCols = db.query("PRAGMA table_info(items)").all() as Array<{
    /** Column name returned by `PRAGMA table_info`. */
    name: string;
}>;
if (!itemCols.some((c) => c.name === "claimed_at")) {
    db.run("ALTER TABLE items ADD COLUMN claimed_at TEXT");
}
if (!itemCols.some((c) => c.name === "image_count")) {
    db.run("ALTER TABLE items ADD COLUMN image_count INTEGER NOT NULL DEFAULT 0");
    // noinspection SqlResolve,SqlWithoutWhere
    db.run("UPDATE items SET image_count = json_array_length(images_json)");
}

db.run(
    "CREATE INDEX IF NOT EXISTS idx_items_created_at ON items(created_at DESC)",
);
db.run(
    "CREATE INDEX IF NOT EXISTS idx_items_created_id ON items(created_at DESC, id DESC)",
);
db.run(
    "CREATE INDEX IF NOT EXISTS idx_items_category_created ON items(category, created_at DESC)",
);
db.run(
    "CREATE INDEX IF NOT EXISTS idx_items_status_created ON items(status, created_at DESC)",
);
db.run(
    "CREATE INDEX IF NOT EXISTS idx_items_category_status_created ON items(category, status, created_at DESC)",
);
// noinspection SqlResolve
db.run(
    "CREATE INDEX IF NOT EXISTS idx_items_image_count_created ON items(image_count DESC, created_at DESC)",
);
// noinspection SqlResolve
db.run(
    "CREATE INDEX IF NOT EXISTS idx_items_image_count_created_id ON items(image_count DESC, created_at DESC, id DESC)",
);

db.run(`
    CREATE TABLE IF NOT EXISTS sessions
    (
        digest     TEXT PRIMARY KEY,
        expires_at INTEGER NOT NULL,
        pw_hash    TEXT    NOT NULL DEFAULT ''
    )
`);
/**
 * Existing column metadata for the `sessions` table used to apply additive migrations.
 */
const sessionCols = db.query("PRAGMA table_info(sessions)").all() as Array<{
    /** Column name returned by `PRAGMA table_info`. */
    name: string;
}>;
if (!sessionCols.some((c) => c.name === "pw_hash")) {
    // noinspection SqlResolve
    db.run("ALTER TABLE sessions ADD COLUMN pw_hash TEXT NOT NULL DEFAULT ''");
}
// noinspection SqlResolve
db.run(
    "CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)",
);

/**
 * Indicates whether the `items_fts` virtual table already existed prior to startup.
 */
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

/**
 * Runs SQLite `PRAGMA optimize` to refresh query planner statistics.
 *
 * @remarks
 * Registered on `process.on("exit")` and ignores errors if the database handle is already closed.
 */
export function optimizeDatabase(): void {
    try {
        db.run("PRAGMA optimize");
    } catch {
        // Ignore if database is already closed during shutdown
    }
}

process.on("exit", optimizeDatabase);
