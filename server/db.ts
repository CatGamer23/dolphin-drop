import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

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

export const STORAGE_DIR = join(import.meta.dir, "..", "storage");
mkdirSync(STORAGE_DIR, { recursive: true });

export const db = new Database(join(STORAGE_DIR, "lost_and_found.sqlite"));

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

export function deleteItemById(id: string): void {
  db.run("DELETE FROM items WHERE id = ?", [id]);
}
