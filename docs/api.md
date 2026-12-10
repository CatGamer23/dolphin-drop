# HTTP API Reference

Dolphin Drop exposes a JSON and multipart HTTP API served by `Bun.serve` in [`src/server/app.ts`](../src/server/app.ts).

## Authentication & Error Format

- **Admin auth**: Send `Authorization: Bearer <token>` obtained from `POST /api/login`.
- **Sessions**: Tokens are 32-byte random `base64url` values; only their SHA-256 digests are persisted in SQLite
  (`sessions` table) and cached in memory with a fixed TTL (`SESSION_TTL_HOURS`, default `12h`, up to `MAX_SESSIONS`).
  Rotating or unsetting `ADMIN_PASSWORD` immediately invalidates existing sessions.
- **Rate limiting**: `POST /api/login` locks out an IP after `MAX_LOGIN_FAILURES` (default `10`) within
  `LOGIN_RATE_WINDOW_MINUTES` (default `15`), returning `429` with a `Retry-After` header (in seconds).
- **Errors**: JSON error responses return `{ "error": "<message>" }` with an appropriate `4xx` or `5xx` status code.

---

## Endpoints

| Method   | Endpoint                      | Auth   | Description                                                                |
|----------|-------------------------------|--------|----------------------------------------------------------------------------|
| `GET`    | `/health`, `/api/health`      | Public | Liveness & SQLite database health check (`Cache-Control: no-store`)        |
| `GET`    | `/api/config`                 | Public | Public runtime configuration (branding, categories, limits, claim delay)   |
| `GET`    | `/api/session`                | Public | Check whether the supplied `Authorization: Bearer <token>` is valid        |
| `GET`    | `/api/items`                  | Public | Query paginated, filtered, and sorted listings                             |
| `GET`    | `/api/items/:id`              | Public | Fetch a single listing record (used for `?item=<id>` deep links & gallery) |
| `GET`    | `/api/stats`                  | Public | Total item count, total photo count, and per-category counts               |
| `GET`    | `/uploads/:file`              | Public | Serve a compressed full-size JPEG upload                                   |
| `GET`    | `/thumbs/:file`               | Public | Serve (or lazily generate) a 640px JPEG thumbnail                          |
| `POST`   | `/api/login`                  | Public | Exchange `ADMIN_PASSWORD` for a Bearer session token                       |
| `POST`   | `/api/logout`                 | Admin  | Revoke the active Bearer session token (`204 No Content`)                  |
| `POST`   | `/api/items`                  | Admin  | Create a listing (`multipart/form-data` with optional `photos`)            |
| `PATCH`  | `/api/items/:id`              | Admin  | Update listing metadata, claim status, or photo order                      |
| `POST`   | `/api/items/:id/photos`       | Admin  | Append photos to an existing listing (`multipart/form-data`)               |
| `DELETE` | `/api/items/:id/photos/:file` | Admin  | Detach a photo from a listing and delete unreferenced stored files         |
| `DELETE` | `/api/items/:id`              | Admin  | Permanently delete a `Claimed` listing after `CLAIM_DELETE_DELAY_HOURS`    |

---

## Public Endpoint Details

### `GET /health` and `GET /api/health`

Returns server and SQLite database liveness (`200 OK`, `Cache-Control: no-store`), or `503 Service Unavailable` if
SQLite is unreachable:

```json
{
  "ok": true,
  "status": "ok",
  "env": "prod",
  "uptimeSec": 42
}
```

### `GET /api/config`

Returns the public configuration snapshot:

```json
{
  "appName": "Dolphin Drop",
  "appSubtitle": "Campus Safety — Lost & Found",
  "campusName": "Le Moyne College",
  "brandLogoUrl": "/images/lemoyne-logo.svg",
  "categories": [
    "Electronics",
    "Keys & Cards",
    "Bags & Bottles",
    "Clothing",
    "Other"
  ],
  "maxFilesPerItem": 10,
  "maxUploadMb": 50,
  "maxImageDim": 2400,
  "pageSize": 36,
  "claimDeleteDelayHours": 24
}
```

### `GET /api/items`

Query parameters:

- `q` — Search string (max 120 chars; uses FTS5 trigram matching for terms ≥ 3 chars and escaped `LIKE` for 1–2 char
  terms)
- `category` — Exact category name from configured `CATEGORIES`
- `status` — `Unclaimed` or `Claimed`
- `sort` — `newest` (default), `oldest`, `most_photos`, or `relevance` (FTS5 `bm25` ranking when `q` ≥ 3 chars)
- `page` — 1-based page number (clamped to `1..totalPages`)
- `cursor` — Opaque keyset pagination cursor returned as `nextCursor` (supported for `newest`, `oldest`, and
  `most_photos`)
- `limit` — Items per page (`1`–`100`, defaults to `PAGE_SIZE`)

Response:

```json
{
  "items": [
    ...
  ],
  "total": 42,
  "page": 1,
  "limit": 36,
  "totalPages": 2,
  "hasMore": true,
  "nextCursor": "eyJzIjoibmV3ZXN0Ii...",
  "queryMs": 0.84
}
```

### `GET /api/stats`

Returns aggregate counts across all stored listings:

```json
{
  "totalItems": 42,
  "totalPhotos": 108,
  "claimedItems": 11,
  "unclaimedItems": 31,
  "categories": {
    "Electronics": 14,
    "Keys & Cards": 9
  }
}
```

### `GET /uploads/:file` and `GET /thumbs/:file`

- Filenames must match `/^[a-zA-Z0-9_-]{1,128}\.jpg$/` and resolve safely inside `UPLOAD_DIR` / `THUMB_DIR`.
- Responses are served with `Cache-Control: public, max-age=31536000, immutable`.
- If a thumbnail does not yet exist in `thumbs/`, `GET /thumbs/:file` lazily generates it from the full-size upload in
  `uploads/` (deduplicating concurrent requests).

---

## Admin Endpoint Details

### `POST /api/login`

Request body (JSON):

```json
{
  "password": "..."
}
```

- `200 OK`: `{ "token": "<base64url-token>" }`
- `401 Unauthorized`: Invalid password or `ADMIN_PASSWORD` unset
- `413 Payload Too Large`: JSON request body exceeds `4 KiB`
- `429 Too Many Requests`: Rate limit exceeded (includes `Retry-After` header)

### `POST /api/items`

Accepts `multipart/form-data`:

- `title` (required, 1–120 chars)
- `category` (must be in `CATEGORIES`, otherwise defaults to `"Other"`)
- `location` (required, 1–120 chars)
- `description` (required, 1–1000 chars)
- `photos` (0 to `MAX_FILES_PER_ITEM` JPEG/PNG/WebP image files)

Returns `201 Created` with the created item record. If any uploaded image fails validation or compression, previously
processed files in that batch are rolled back.

### `PATCH /api/items/:id`

Accepts a partial JSON body (up to `16 KiB`, returning `413` if exceeded) with any combination of:

- `title`, `location`, `description` (must be strings when provided)
- `category` (string matching one of `CATEGORIES`)
- `status` (`"Unclaimed"` or `"Claimed"` — automatically sets or clears `claimed_at`)
- `images` (optional array of existing photo filenames to reorder; must be an exact permutation of the listing's current
  photos, otherwise returns `409 Conflict`)

Returns `200 OK` with the updated item record, or `400` / `401` / `404` / `409` / `413` on validation, conflict, or size
errors.

### `POST /api/items/:id/photos`

Accepts `multipart/form-data` with one or more `photos` files, enforcing the remaining slot budget
(`MAX_FILES_PER_ITEM - existing.images.length`). Returns `200 OK` with the updated item record.

### `DELETE /api/items/:id/photos/:file`

Detaches the specified image filename from the listing and removes the underlying image/thumbnail files if no other
listing references them. Returns `200 OK` with the updated item record.

### `DELETE /api/items/:id`

Permanently removes a listing and any unreferenced image/thumbnail files (`204 No Content`).

Returns `409 Conflict` if:

- The listing is not currently `Claimed`, or
- `CLAIM_DELETE_DELAY_HOURS` has not yet elapsed since `claimed_at` (includes
  `{ "error": "...", "deleteAvailableAt": "<ISO-8601>" }`).
