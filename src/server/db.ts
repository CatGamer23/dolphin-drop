import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { resolveDataDir } from "./config";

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

interface ItemRow {
  id: string;
  title: string;
  category: string;
  location: string;
  description: string;
  status: "Unclaimed" | "Claimed";
  images_json: string;
  created_at: string;
}

export const DATA_DIR = resolveDataDir();
mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(join(DATA_DIR, "lost_and_found.sqlite"));

db.run("PRAGMA journal_mode = WAL");
db.run("PRAGMA synchronous = NORMAL");
db.run("PRAGMA cache_size = -32000");
db.run("PRAGMA temp_store = MEMORY");

db.run(`
  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    location TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Unclaimed',
    images_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL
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
  db.run("INSERT INTO items_fts(items_fts) VALUES('rebuild')");
}

function toRecord(row: ItemRow): ItemRecord {
  let images: string[] = [];
  try {
    const parsed = JSON.parse(row.images_json);
    if (Array.isArray(parsed)) {
      images = parsed.filter((x): x is string => typeof x === "string");
    }
  } catch {
    images = [];
  }

  return {
    id: row.id,
    title: row.title,
    category: row.category,
    location: row.location,
    description: row.description,
    status: row.status,
    images,
    created_at: row.created_at,
  };
}

export function listItems(): ItemRecord[] {
  const rows = db
    .query("SELECT * FROM items ORDER BY created_at DESC")
    .all() as ItemRow[];
  return rows.map(toRecord);
}

export function queryItems(params: QueryItemsParams = {}): QueryItemsResult {
  const start = performance.now();
  const q = (params.q ?? "").trim();
  const category = (params.category ?? "").trim();
  const sort: SortOrder =
    params.sort === "oldest" || params.sort === "most_photos"
      ? params.sort
      : "newest";
  const limit = Math.max(1, Math.min(100, Math.floor(params.limit || 36)));
  const requestedPage = Math.max(1, Math.floor(params.page || 1));

  const conditions: string[] = [];
  const bindings: (string | number)[] = [];

  if (category) {
    conditions.push("items.category = ?");
    bindings.push(category);
  }

  let fromClause = "FROM items";
  if (q.length >= 3) {
    const terms = q
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const ftsExpr = terms
      .map((term) =>
        term.length >= 3 ? `"${term.replace(/"/g, '""')}"` : null,
      )
      .filter((t): t is string => t !== null)
      .join(" AND ");

    if (ftsExpr) {
      fromClause =
        "FROM items INNER JOIN items_fts ON items.rowid = items_fts.rowid";
      conditions.push("items_fts MATCH ?");
      bindings.push(ftsExpr);
    }

    for (const term of terms) {
      if (term.length < 3) {
        const likePattern = `%${term.replace(/[%_\\]/g, "\\$&")}%`;
        conditions.push(
          "(items.title LIKE ? ESCAPE '\\' OR items.location LIKE ? ESCAPE '\\' OR items.description LIKE ? ESCAPE '\\')",
        );
        bindings.push(likePattern, likePattern, likePattern);
      }
    }
  } else if (q.length > 0) {
    const likePattern = `%${q.replace(/[%_\\]/g, "\\$&")}%`;
    conditions.push(
      "(items.title LIKE ? ESCAPE '\\' OR items.location LIKE ? ESCAPE '\\' OR items.description LIKE ? ESCAPE '\\')",
    );
    bindings.push(likePattern, likePattern, likePattern);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const orderBy =
    sort === "oldest"
      ? "ORDER BY items.created_at ASC"
      : sort === "most_photos"
        ? "ORDER BY json_array_length(items.images_json) DESC, items.created_at DESC"
        : "ORDER BY items.created_at DESC";

  const countRow = db
    .query(`SELECT COUNT(*) AS count ${fromClause} ${whereClause}`)
    .get(...bindings) as { count: number };
  const total = countRow?.count ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(requestedPage, totalPages);
  const offset = (page - 1) * limit;

  const rows = db
    .query(
      `SELECT items.* ${fromClause} ${whereClause} ${orderBy} LIMIT ? OFFSET ?`,
    )
    .all(...bindings, limit, offset) as ItemRow[];

  const queryMs = Number((performance.now() - start).toFixed(2));
  return {
    items: rows.map(toRecord),
    total,
    page,
    limit,
    totalPages,
    hasMore: page < totalPages,
    queryMs,
  };
}

export function getStats(): {
  totalItems: number;
  totalPhotos: number;
  categories: Record<string, number>;
} {
  const agg = db
    .query(
      `SELECT COUNT(*) AS totalItems, COALESCE(SUM(json_array_length(images_json)), 0) AS totalPhotos FROM items`,
    )
    .get() as { totalItems: number; totalPhotos: number };

  const catRows = db
    .query(`SELECT category, COUNT(*) AS count FROM items GROUP BY category`)
    .all() as Array<{ category: string; count: number }>;

  const categories: Record<string, number> = {};
  for (const row of catRows) {
    categories[row.category] = row.count;
  }

  return {
    totalItems: agg?.totalItems ?? 0,
    totalPhotos: agg?.totalPhotos ?? 0,
    categories,
  };
}

export function getItemById(id: string): ItemRecord | null {
  const row = db
    .query("SELECT * FROM items WHERE id = ?")
    .get(id) as ItemRow | null;
  return row ? toRecord(row) : null;
}

export function insertItem(item: ItemRecord): void {
  db.run(
    `INSERT INTO items (id, title, category, location, description, status, images_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      item.id,
      item.title,
      item.category,
      item.location,
      item.description,
      item.status,
      JSON.stringify(item.images),
      item.created_at,
    ],
  );
}

export function updateItemImages(id: string, images: string[]): void {
  db.run(`UPDATE items SET images_json = ? WHERE id = ?`, [
    JSON.stringify(images),
    id,
  ]);
}

const insertStmt = db.prepare(
  `INSERT OR REPLACE INTO items (id, title, category, location, description, status, images_json, created_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
);

export const insertItemsBulk = db.transaction((items: ItemRecord[]) => {
  for (const item of items) {
    insertStmt.run(
      item.id,
      item.title,
      item.category,
      item.location,
      item.description,
      item.status,
      JSON.stringify(item.images),
      item.created_at,
    );
  }
});

export function deleteItemById(id: string): void {
  db.run("DELETE FROM items WHERE id = ?", [id]);
}
