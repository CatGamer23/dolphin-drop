import {PAGE_SIZE} from "../config";
import {
    db,
    type ItemRecord,
    type ItemRow,
    type ItemStatus,
    type QueryItemsParams,
    type QueryItemsResult,
    type SortOrder,
} from "./connection";

const LIKE_CONDITION =
    "(items.title LIKE ? ESCAPE '\\' OR items.location LIKE ? ESCAPE '\\' OR items.description LIKE ? ESCAPE '\\')";

function parseImagesJson(raw: string): string[] {
    if (!raw || raw === "[]") return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed)
            ? parsed.filter((x): x is string => typeof x === "string")
            : [];
    } catch {
        return [];
    }
}

function toRecord(row: ItemRow): ItemRecord {
    return {
        id: row.id,
        title: row.title,
        category: row.category,
        location: row.location,
        description: row.description,
        status: row.status,
        claimed_at: row.claimed_at ?? null,
        images: parseImagesJson(row.images_json),
        created_at: row.created_at,
    };
}

function pushLikeTerm(
    term: string,
    conditions: string[],
    bindings: (string | number)[],
): void {
    const pattern = `%${term.replace(/[%_\\]/g, "\\$&")}%`;
    conditions.push(LIKE_CONDITION);
    bindings.push(pattern, pattern, pattern);
}

function buildSearchFilters(
    q: string,
    conditions: string[],
    bindings: (string | number)[],
): string {
    if (q.length === 0) return "FROM items";

    if (q.length < 3) {
        pushLikeTerm(q, conditions, bindings);
        return "FROM items";
    }

    const terms = q
        .split(/\s+/)
        .map((t) => t.trim())
        .filter(Boolean);

    const ftsExpr = terms
        .filter((term) => term.length >= 3)
        .map((term) => `"${term.replace(/"/g, '""')}"`)
        .join(" AND ");

    let fromClause = "FROM items";
    if (ftsExpr) {
        fromClause =
            "FROM items INNER JOIN items_fts ON items.rowid = items_fts.rowid";
        conditions.push("items_fts MATCH ?");
        bindings.push(ftsExpr);
    }

    for (const term of terms) {
        if (term.length < 3) {
            pushLikeTerm(term, conditions, bindings);
        }
    }

    return fromClause;
}

export function queryItems(params: QueryItemsParams = {}): QueryItemsResult {
    const start = performance.now();
    const q = (params.q ?? "").trim();
    const category = (params.category ?? "").trim();
    const status: ItemStatus | "" =
        params.status === "Unclaimed" || params.status === "Claimed"
            ? params.status
            : "";
    const sort: SortOrder =
        params.sort === "oldest" || params.sort === "most_photos"
            ? params.sort
            : "newest";
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit || PAGE_SIZE)));
    const requestedPage = Math.max(1, Math.floor(params.page || 1));

    const conditions: string[] = [];
    const bindings: (string | number)[] = [];

    if (category) {
        conditions.push("items.category = ?");
        bindings.push(category);
    }

    if (status) {
        conditions.push("items.status = ?");
        bindings.push(status);
    }

    const fromClause = buildSearchFilters(q, conditions, bindings);
    const whereClause =
        conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const orderBy =
        sort === "oldest"
            ? "ORDER BY items.created_at ASC"
            : sort === "most_photos"
                ? "ORDER BY items.image_count DESC, items.created_at DESC"
                : "ORDER BY items.created_at DESC";

    let total: number;
    if (conditions.length === 0) {
        total = getStats().totalItems;
    } else {
        const countRow = db
            .query(`SELECT COUNT(*) AS count ${fromClause} ${whereClause}`)
            .get(...bindings) as { count: number } | null;
        total = countRow?.count ?? 0;
    }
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

export interface ItemStats {
    totalItems: number;
    totalPhotos: number;
    claimedItems: number;
    unclaimedItems: number;
    categories: Record<string, number>;
}

const totalChangesStmt = db.query("SELECT total_changes() AS changes");
const dataVersionStmt = db.query("PRAGMA data_version");
let cachedStats: { changes: number; version: number; value: ItemStats } | null = null;

export function getStats(): ItemStats {
    const changesRow = totalChangesStmt.get() as { changes: number } | null;
    const versionRow = dataVersionStmt.get() as { data_version: number } | null;
    const changes = changesRow?.changes ?? 0;
    const version = versionRow?.data_version ?? 0;

    if (
        cachedStats &&
        cachedStats.changes === changes &&
        cachedStats.version === version
    ) {
        return {
            ...cachedStats.value,
            categories: {...cachedStats.value.categories},
        };
    }

    // noinspection SqlResolve
    const agg = db
        .query(
            `SELECT COUNT(*)                                                         AS totalItems,
                    COALESCE(SUM(image_count), 0)                                    AS totalPhotos,
                    COALESCE(SUM(CASE WHEN status = 'Claimed' THEN 1 ELSE 0 END), 0) AS claimedItems
             FROM items`,
        )
        .get() as { totalItems: number; totalPhotos: number; claimedItems: number } | null;

    const catRows = db
        .query(`SELECT category, COUNT(*) AS count
                FROM items
                GROUP BY category`)
        .all() as Array<{ category: string; count: number }>;

    const categories: Record<string, number> = {};
    for (const row of catRows) {
        categories[row.category] = row.count;
    }

    const totalItems = agg?.totalItems ?? 0;
    const claimedItems = agg?.claimedItems ?? 0;
    const value: ItemStats = {
        totalItems,
        totalPhotos: agg?.totalPhotos ?? 0,
        claimedItems,
        unclaimedItems: Math.max(0, totalItems - claimedItems),
        categories,
    };
    cachedStats = {changes, version, value};
    return {...value, categories: {...categories}};
}

const imageRefStmt = db.query(`
    SELECT 1 AS used
    FROM items, json_each(items.images_json)
    WHERE json_each.value = ?
    LIMIT 1
`);

export function getItemById(id: string): ItemRecord | null {
    const row = db
        .query("SELECT * FROM items WHERE id = ?")
        .get(id) as ItemRow | null;
    return row ? toRecord(row) : null;
}

export function isImageReferenced(filename: string): boolean {
    return imageRefStmt.get(filename) !== null;
}
