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

/**
 * Parameterized SQL `LIKE` predicate matching a search term across title, location, and description.
 */
const LIKE_CONDITION =
    "(items.title LIKE ? ESCAPE '\\' OR items.location LIKE ? ESCAPE '\\' OR items.description LIKE ? ESCAPE '\\')";

/**
 * Parses a JSON-encoded image filename array from SQLite into a string list.
 *
 * @param raw - Raw `images_json` column value.
 * @returns An array of string filenames, or an empty array when invalid or non-array.
 */
export function parseImagesJson(raw: string): string[] {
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

/**
 * Converts a raw SQLite {@link ItemRow} into a hydrated {@link ItemRecord}.
 *
 * @param row - Database row from the `items` table.
 * @returns The hydrated listing record with parsed `images` array.
 */
export function toRecord(row: ItemRow): ItemRecord {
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

/**
 * Appends an escaped `LIKE` filter clause and its three bindings for a short search term.
 *
 * @param term - Raw search term (typically 1–2 characters) to match as a substring.
 * @param conditions - Mutable list of SQL `WHERE` conditions to append to.
 * @param bindings - Mutable list of SQL parameter bindings to append to.
 */
function pushLikeTerm(
    term: string,
    conditions: string[],
    bindings: (string | number)[],
): void {
    const pattern = `%${term.replace(/[%_\\]/g, "\\$&")}%`;
    conditions.push(LIKE_CONDITION);
    bindings.push(pattern, pattern, pattern);
}

/**
 * Maximum number of FTS5 terms included in a single search query.
 */
const MAX_FTS_TERMS = 12;

/**
 * Maximum number of short-token `LIKE` clauses permitted per search query.
 */
const MAX_LIKE_TERMS = 8;

/**
 * Search filter metadata produced by {@link buildSearchFilters}.
 */
interface SearchFilterResult {
    /** SQL `FROM` clause (`"FROM items"` or an `INNER JOIN` with `items_fts`). */
    fromClause: string;
    /** Whether `items_fts` is joined and `bm25(items_fts)` is available for relevance sorting. */
    hasFts: boolean;
}

/**
 * Keyset pagination cursor payload encoded as base64url JSON.
 */
interface KeysetCursor {
    /** Sort mode this cursor was issued for. */
    s: "newest" | "oldest" | "most_photos";
    /** Last row's `created_at` timestamp. */
    c: string;
    /** Last row's `id`. */
    i: string;
    /** Last row's `image_count` (present for `"most_photos"`). */
    n?: number;
}

/**
 * Encodes a keyset pagination cursor for the last item on a page.
 *
 * @param sort - Active sort order.
 * @param item - Last {@link ItemRecord} returned on the current page.
 * @returns Opaque base64url cursor string, or `null` for non-keyset sorts (`"relevance"`).
 */
function encodeCursor(sort: SortOrder, item: ItemRecord): string | null {
    if (sort === "relevance") return null;
    const payload: KeysetCursor =
        sort === "most_photos"
            ? {s: sort, c: item.created_at, i: item.id, n: item.images.length}
            : {s: sort, c: item.created_at, i: item.id};
    return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

/**
 * Decodes and validates an opaque keyset pagination cursor against the active `sort` order.
 *
 * @param raw - Raw `cursor` query parameter.
 * @param sort - Active sort order.
 * @returns Validated {@link KeysetCursor}, or `null` if invalid or mismatched.
 */
function decodeCursor(raw: string | undefined, sort: SortOrder): KeysetCursor | null {
    if (!raw || raw.length > 512 || sort === "relevance") return null;
    try {
        const parsed = JSON.parse(
            Buffer.from(raw, "base64url").toString("utf8"),
        ) as Partial<KeysetCursor> | null;
        if (
            !parsed ||
            typeof parsed !== "object" ||
            parsed.s !== sort ||
            typeof parsed.c !== "string" ||
            !parsed.c ||
            typeof parsed.i !== "string" ||
            !parsed.i
        ) {
            return null;
        }
        if (
            sort === "most_photos" &&
            (typeof parsed.n !== "number" || !Number.isInteger(parsed.n) || parsed.n < 0)
        ) {
            return null;
        }
        return parsed as KeysetCursor;
    } catch {
        return null;
    }
}

/**
 * Appends keyset seek predicates to `conditions` and `bindings` for deterministic cursor pagination.
 *
 * @param cursor - Validated keyset cursor.
 * @param conditions - Mutable SQL `WHERE` conditions array.
 * @param bindings - Mutable SQL parameter bindings array.
 */
function applyKeysetCursor(
    cursor: KeysetCursor,
    conditions: string[],
    bindings: (string | number)[],
): void {
    if (cursor.s === "newest") {
        conditions.push("(items.created_at < ? OR (items.created_at = ? AND items.id < ?))");
        bindings.push(cursor.c, cursor.c, cursor.i);
        return;
    }
    if (cursor.s === "oldest") {
        conditions.push("(items.created_at > ? OR (items.created_at = ? AND items.id > ?))");
        bindings.push(cursor.c, cursor.c, cursor.i);
        return;
    }
    const count = cursor.n ?? 0;
    conditions.push(
        "(items.image_count < ? OR (items.image_count = ? AND (items.created_at < ? OR (items.created_at = ? AND items.id < ?))))",
    );
    bindings.push(count, count, cursor.c, cursor.c, cursor.i);
}

/**
 * Builds SQL `FROM` and search filter predicates using FTS5 trigram matching and `LIKE` fallbacks.
 *
 * @remarks
 * Terms of 3 or more characters are combined into an FTS5 `MATCH` expression joined with `AND`,
 * while 1–2 character queries or tokens fall back to escaped `LIKE` clauses (capped to bound scan cost).
 *
 * @param q - Trimmed search query string.
 * @param conditions - Mutable list of SQL `WHERE` conditions to append to.
 * @param bindings - Mutable list of SQL parameter bindings to append to.
 * @returns The SQL `FROM` clause and whether `items_fts` is joined.
 */
function buildSearchFilters(
    q: string,
    conditions: string[],
    bindings: (string | number)[],
): SearchFilterResult {
    if (q.length === 0) return {fromClause: "FROM items", hasFts: false};

    if (q.length < 3) {
        pushLikeTerm(q, conditions, bindings);
        return {fromClause: "FROM items", hasFts: false};
    }

    const terms = Array.from(
        new Set(
            q
                .split(/\s+/)
                .map((t) => t.trim())
                .filter(Boolean),
        ),
    );

    const ftsExpr = terms
        .filter((term) => term.length >= 3)
        .slice(0, MAX_FTS_TERMS)
        .map((term) => `"${term.replace(/"/g, '""')}"`)
        .join(" AND ");

    let fromClause = "FROM items";
    let hasFts = false;
    if (ftsExpr) {
        fromClause =
            "FROM items INNER JOIN items_fts ON items.rowid = items_fts.rowid";
        conditions.push("items_fts MATCH ?");
        bindings.push(ftsExpr);
        hasFts = true;
    }

    let likeCount = 0;
    for (const term of terms) {
        if (term.length < 3) {
            if (likeCount >= MAX_LIKE_TERMS) break;
            pushLikeTerm(term, conditions, bindings);
            likeCount += 1;
        }
    }

    return {fromClause, hasFts};
}

/**
 * Queries listings from SQLite with optional full-text search, filters, sorting, and offset/cursor pagination.
 *
 * @param params - Query filter, sort, and pagination options.
 * @returns A {@link QueryItemsResult} containing the matching page of items and timing metadata.
 */
export function queryItems(params: QueryItemsParams = {}): QueryItemsResult {
    const start = performance.now();
    const q = (params.q ?? "").trim();
    const category = (params.category ?? "").trim();
    const status: ItemStatus | "" =
        params.status === "Unclaimed" || params.status === "Claimed"
            ? params.status
            : "";
    const sort: SortOrder =
        params.sort === "oldest" ||
        params.sort === "most_photos" ||
        params.sort === "relevance"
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

    const {fromClause, hasFts} = buildSearchFilters(q, conditions, bindings);
    const whereClause =
        conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const orderBy =
        sort === "oldest"
            ? "ORDER BY items.created_at ASC, items.id ASC"
            : sort === "most_photos"
                ? "ORDER BY items.image_count DESC, items.created_at DESC, items.id DESC"
                : sort === "relevance" && hasFts
                    ? "ORDER BY bm25(items_fts) ASC, items.created_at DESC, items.id DESC"
                    : "ORDER BY items.created_at DESC, items.id DESC";

    let total: number;
    if (conditions.length === 0) {
        total = getStats().totalItems;
    } else {
        const countRow = db
            .query(`SELECT COUNT(*) AS count ${fromClause} ${whereClause}`)
            .get(...bindings) as {
            /** Total matching row count. */
            count: number;
        } | null;
        total = countRow?.count ?? 0;
    }
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const cursor = decodeCursor(params.cursor, sort);

    let items: ItemRecord[];
    let hasMore: boolean;
    let page: number;

    if (cursor) {
        const cursorConditions = [...conditions];
        const cursorBindings = [...bindings];
        applyKeysetCursor(cursor, cursorConditions, cursorBindings);
        const cursorWhere = `WHERE ${cursorConditions.join(" AND ")}`;
        const rows = db
            .query(
                `SELECT items.* ${fromClause} ${cursorWhere} ${orderBy} LIMIT ?`,
            )
            .all(...cursorBindings, limit + 1) as ItemRow[];
        hasMore = rows.length > limit;
        items = (hasMore ? rows.slice(0, limit) : rows).map(toRecord);
        page = Math.min(requestedPage, totalPages);
    } else {
        page = Math.min(requestedPage, totalPages);
        const offset = (page - 1) * limit;
        const rows = db
            .query(
                `SELECT items.* ${fromClause} ${whereClause} ${orderBy} LIMIT ? OFFSET ?`,
            )
            .all(...bindings, limit, offset) as ItemRow[];
        items = rows.map(toRecord);
        hasMore = page < totalPages;
    }

    const lastItem = items[items.length - 1];
    const nextCursor =
        hasMore && lastItem ? encodeCursor(sort, lastItem) : null;

    const queryMs = Number((performance.now() - start).toFixed(2));
    return {
        items,
        total,
        page,
        limit,
        totalPages,
        hasMore,
        nextCursor,
        queryMs,
    };
}

/**
 * Aggregate listing and photo counts returned by {@link getStats}.
 */
export interface ItemStats {
    /** Total number of stored listings. */
    totalItems: number;
    /** Sum of image counts across all listings. */
    totalPhotos: number;
    /** Number of listings marked `"Claimed"`. */
    claimedItems: number;
    /** Number of listings currently `"Unclaimed"`. */
    unclaimedItems: number;
    /** Map of category names to listing counts. */
    categories: Record<string, number>;
}

/**
 * Prepared statement reading SQLite's connection write counter for stats cache validation.
 */
const totalChangesStmt = db.query("SELECT total_changes() AS changes");

/**
 * Prepared statement reading SQLite's `data_version` pragma for cross-connection invalidation.
 */
const dataVersionStmt = db.query("PRAGMA data_version");

/**
 * In-memory cache holding the latest computed {@link ItemStats} and SQLite change counters.
 */
let cachedStats: {
    /** SQLite `total_changes()` counter at cache write time. */
    changes: number;
    /** SQLite `PRAGMA data_version` counter at cache write time. */
    version: number;
    /** Cached aggregate statistics snapshot. */
    value: ItemStats;
} | null = null;

/**
 * Computes aggregate listing statistics, cached against SQLite write and data-version counters.
 *
 * @returns A cloned {@link ItemStats} snapshot safe for callers to mutate.
 */
export function getStats(): ItemStats {
    const changesRow = totalChangesStmt.get() as {
        /** Cumulative connection change count. */
        changes: number;
    } | null;
    const versionRow = dataVersionStmt.get() as {
        /** SQLite database file data version. */
        data_version: number;
    } | null;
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
        .get() as {
        /** Total rows in `items`. */
        totalItems: number;
        /** Sum of `image_count` across all items. */
        totalPhotos: number;
        /** Count of items with `status = 'Claimed'`. */
        claimedItems: number;
    } | null;

    const catRows = db
        .query(`SELECT category, COUNT(*) AS count
                FROM items
                GROUP BY category`)
        .all() as Array<{
        /** Category name. */
        category: string;
        /** Number of listings in the category. */
        count: number;
    }>;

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

/**
 * Prepared statement checking whether any listing still references an image filename.
 */
const imageRefStmt = db.query(`
    SELECT 1 AS used
    FROM items, json_each(items.images_json)
    WHERE json_each.value = ?
    LIMIT 1
`);

/**
 * Fetches a single listing by its identifier.
 *
 * @param id - Listing ID to look up.
 * @returns The matching {@link ItemRecord}, or `null` if no record exists.
 */
export function getItemById(id: string): ItemRecord | null {
    const row = db
        .query("SELECT * FROM items WHERE id = ?")
        .get(id) as ItemRow | null;
    return row ? toRecord(row) : null;
}

/**
 * Checks whether a stored image filename is still referenced by at least one listing.
 *
 * @param filename - Sanitized JPEG filename to search for.
 * @returns `true` if any item's `images_json` array contains `filename`.
 */
export function isImageReferenced(filename: string): boolean {
    return imageRefStmt.get(filename) !== null;
}
