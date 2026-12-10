# Architecture & Project Structure

Dolphin Drop is a zero-framework full-stack TypeScript/JavaScript application running on [Bun](https://bun.sh), backed
by SQLite and `sharp`.

---

## Project Structure

```text
dolphin-drop/
├── .github/workflows/ci.yml           # GitHub Actions CI workflow (typecheck + tests)
├── LICENSE                            # Apache License 2.0
├── NOTICE                             # Upstream attribution & institutional trademark notice
├── Dockerfile                         # Production Bun container image with /health check
├── compose.yml                        # Docker Compose service & persistent /data volume
├── package.json
├── tsconfig.json
├── tsconfig.client.json               # Type-check JSDoc-annotated vanilla JS frontend scripts
├── bunfig.toml
├── .env.example
├── docs/
│   ├── api.md                         # HTTP API reference
│   ├── architecture.md                # Project structure & subsystem overview
│   ├── configuration.md               # Environment variables, seeding & campus customization
│   ├── user-guide.md                  # Student, staff & Campus Safety guides + FAQ
│   └── screenshots/                   # UI screenshots and thumbnails
├── data/                              # Ignored by git; isolated by environment
│   ├── prod/
│   │   ├── lost_and_found.sqlite      # Production SQLite database
│   │   └── uploads/                   # Compressed JPEGs + 640px thumbs/
│   └── test/
│       ├── lost_and_found.sqlite      # Seeded performance-test SQLite database
│       └── uploads/                   # Seeded test images + 640px thumbs/
├── public/                            # Static frontend assets
│   ├── index.html                     # Single-page UI, carousels, modals
│   ├── gallery.html                   # Fullscreen multi-photo carousel viewer (/gallery)
│   ├── favicon.ico                    # Campus favicon
│   ├── images/                        # Campus branding logo & PNG favicon
│   ├── styles/
│   │   ├── tokens.css                 # Light/dark theme tokens, base styles, animations
│   │   ├── layout.css                 # Header, toolbar, buttons, filters, stats bar
│   │   ├── cards.css                  # Grid, listing cards, card carousels, skeletons
│   │   ├── modals.css                 # Detail inspection modal, uploader dropzone, forms
│   │   └── gallery.css                # Fullscreen photo gallery viewer styles
│   └── scripts/
│       ├── theme.js                   # Pre-paint light/dark/system theme bootstrap
│       ├── api.js                     # Fetch/upload helpers, constants, formatters, DOM utils
│       ├── carousel.js                # Card & modal carousels, touch swipe, transitions
│       ├── uploader.js                # Multi-photo queue, upload & listing mutations
│       ├── grid.js                    # Listing grid, cards, FLIP reconciliation, search
│       ├── detail.js                  # Detail inspection modal, edit mode, deep links
│       ├── app.js                     # Root UI controller, DOM binding, auth, shortcuts
│       └── gallery.js                 # Fullscreen photo gallery viewer controller
├── src/
│   ├── index.ts                       # Server entrypoint
│   ├── shared/
│   │   └── pool.ts                    # Bounded-concurrency async worker pool
│   └── server/
│       ├── app.ts                     # HTTP router & Bun.serve setup
│       ├── assets.ts                  # In-memory prod CSS/JS bundling & minification
│       ├── auth.ts                    # Timing-safe login, SHA-256 sessions, rate limiting
│       ├── config.ts                  # Environment, categories & directory resolution
│       ├── http.ts                    # Security headers, static asset & JPEG serving
│       ├── images.ts                  # Magic-byte validation, compression, thumbnails
│       ├── maintenance.ts             # Orphan image cleanup, retention purge & CSV/JSON export
│       ├── db/
│       │   ├── connection.ts          # SQLite WAL, schema, FTS5 trigram index & triggers
│       │   ├── queries.ts             # FTS5/LIKE search, pagination, stats, lookups
│       │   └── mutations.ts           # Prepared insert, bulk upsert, update, delete
│       └── routes/
│           ├── auth.ts                # Login, session check & logout handlers
│           └── items.ts               # Listings CRUD & batch photo upload handlers
├── scripts/
│   ├── maintenance.ts                 # Maintenance, retention purge & export CLI
│   ├── seed.ts                        # Seed CLI entrypoint
│   └── seed/
│       ├── data.ts                    # Campus locations & item templates
│       ├── extreme.ts                 # Extreme stress-test & edge-case record generator
│       ├── photos.ts                  # Photo download, variant crops & seed cleanup
│       └── records.ts                 # Lost & found record synthesis
└── tests/
    ├── helpers/
    │   └── test-env.ts                # Ephemeral temp storage isolation for bun test
    ├── unit/
    │   ├── auth.test.ts
    │   ├── client-edge.test.ts
    │   ├── client.test.ts
    │   ├── db.test.ts
    │   ├── http-config.test.ts
    │   ├── images.test.ts
    │   ├── maintenance.test.ts
    │   ├── pool.test.ts
    │   └── seed.test.ts
    └── integration/
        └── api.test.ts
```

---

## Key Subsystems

### 1. Database & Full-Text Search (`src/server/db/`)

- Uses `bun:sqlite` in **WAL mode**.
- Maintains an **FTS5 trigram virtual table** (`items_fts`) kept in sync via SQLite triggers across `title`, `location`,
  and `description`.
- Search terms with **3+ characters** execute as FTS5 `MATCH` queries joined with `AND` (supporting
  `bm25(items_fts)` relevance sorting); **1–2 character** terms automatically fall back to escaped `LIKE` predicates so
  single-letter or short queries still return matches.
- Supports both `page`/`OFFSET` pagination and keyset `cursor` pagination (`newest`, `oldest`, `most_photos`).
- Inspects `items.images_json` via `json_each` inside SQLite transactions (`appendItemPhotosAtomic`,
  `removeItemPhotoAtomic`, `deleteItemAtomic`) so removing a photo or deleting a listing only unlinks files from disk
  once no remaining listing references them.

### 2. Image Pipeline (`src/server/images.ts`)

- Validates uploads by inspecting raw **magic bytes** (JPEG, PNG, WebP) rather than trusting MIME headers or file
  extensions.
- Enforces `MAX_UPLOAD_BYTES` and `MAX_INPUT_PIXELS` (`64,000,000` px) to guard against decompression bombs.
- Applies EXIF orientation, strips all camera/GPS metadata, resizes within `MAX_IMAGE_DIM` (default `2400px`), and
  iteratively compresses to JPEG within `TARGET_MAX_MB` (default `12 MB`) using a bounded worker pool
  (`UPLOAD_CONCURRENCY`).
- Generates `640px` card thumbnails (`THUMB_MAX_DIM`) lazily on `GET /thumbs/:file`, deduplicating concurrent generation
  requests for the same filename.

### 3. Production Asset Bundling & Caching (`src/server/assets.ts` & `http.ts`)

- In `DOLPHIN_ENV=prod`, `assets.ts` concatenates and minifies CSS/JS bundles in memory (applying `BRAND_*` logo and
  color overrides) with content-hashed filenames, strong `ETag`s, precomputed gzip payloads, and
  `Cache-Control: public, max-age=31536000, immutable`.
- In `DOLPHIN_ENV=test`, assets are served directly from `public/` for fast iteration.
- `src/index.ts` handles `SIGINT` and `SIGTERM` to drain `Bun.serve`, run `PRAGMA optimize`, and close SQLite cleanly;
  `GET /health` and `GET /api/health` expose uncached liveness/DB checks.

### 4. Security Headers & Auth (`src/server/http.ts` & `auth.ts`)

- Every HTTP response carries strict headers including:
    - `Content-Security-Policy`:
      `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`
    - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`,
      `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin`,
      `Cross-Origin-Resource-Policy: same-origin`
- Admin login compares `ADMIN_PASSWORD` using `timingSafeEqual` over SHA-256 digests, enforces per-IP sliding-window
  rate limits, and stores only SHA-256 token digests in SQLite and memory.
- Static asset and upload routes validate filenames against strict allowlists and canonical path-prefix checks to
  prevent path traversal.
