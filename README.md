# Dolphin Drop

Campus Safety Lost & Found web application built with Bun, SQLite (WAL + FTS5 trigram search), `sharp`, and
zero-dependency vanilla HTML/CSS/JS.

## Project Structure

```text
dolphin-drop/
├── package.json
├── tsconfig.json
├── bunfig.toml
├── .env.example
├── data/                              # Ignored by git; isolated by environment
│   ├── production/
│   │   ├── lost_and_found.sqlite      # Production SQLite database
│   │   └── uploads/                   # Compressed JPEGs + 640px thumbs/
│   └── test/
│       ├── lost_and_found.sqlite      # Seeded performance-test SQLite database
│       └── uploads/                   # Seeded test images + 640px thumbs/
├── public/                            # Static frontend assets
│   ├── index.html                     # Single-page UI, carousels, modals
│   ├── favicon.ico                    # Official Le Moyne College favicon
│   ├── images/                        # Official Le Moyne branding logo & PNG favicon
│   ├── styles/
│   │   ├── tokens.css                 # Light/dark theme tokens, base styles, animations
│   │   ├── layout.css                 # Header, toolbar, buttons, filters, stats bar
│   │   ├── cards.css                  # Grid, listing cards, card carousels, skeletons
│   │   └── modals.css                 # Detail inspection modal, uploader dropzone, forms
│   └── scripts/
│       ├── api.js                     # Fetch/upload helpers, constants, formatters, DOM utils
│       ├── carousel.js                # Card & modal carousels, touch swipe, transitions
│       ├── uploader.js                # Multi-photo queue, upload & listing mutations
│       └── app.js                     # Pre-paint theme bootstrap, DOM state, auth, filters
├── src/
│   ├── index.ts                       # Server entrypoint
│   ├── shared/
│   │   └── pool.ts                    # Bounded-concurrency async worker pool
│   └── server/
│       ├── app.ts                     # HTTP router & Bun.serve setup
│       ├── auth.ts                    # SHA-256 timing-safe login, sessions, rate limiting
│       ├── config.ts                  # Environment, categories & directory resolution
│       ├── http.ts                    # Security headers, static asset & JPEG serving
│       ├── images.ts                  # Magic-byte validation, compression, thumbnails
│       ├── db/
│       │   ├── connection.ts          # SQLite WAL, schema, FTS5 trigram index & triggers
│       │   ├── queries.ts             # FTS5/LIKE search, pagination, stats, lookups
│       │   └── mutations.ts           # Prepared insert, bulk upsert, update, delete
│       └── routes/
│           ├── auth.ts                # Login & logout handlers
│           └── items.ts               # Listings CRUD & batch photo upload handlers
├── scripts/
│   ├── seed.ts                        # Seed CLI entrypoint
│   └── seed/
│       ├── data.ts                    # Campus locations & item templates
│       ├── photos.ts                  # Photo download, variant crops & seed cleanup
│       └── records.ts                 # Lost & found record synthesis
└── tests/
    ├── helpers/
    │   └── test-env.ts                # Ephemeral temp storage isolation for bun test
    ├── unit/
    │   ├── auth.test.ts
    │   ├── client.test.ts
    │   ├── db.test.ts
    │   └── images.test.ts
    └── integration/
        └── api.test.ts
```

## Quick Start

1. Copy `.env.example` to `.env` and set `ADMIN_PASSWORD`.
2. Install dependencies:
   ```sh
   bun install
   ```
3. Run with the **production** database (`data/production/`):
   ```sh
   bun run dev
   # or
   bun run start
   ```
4. Run with the **test/performance** database (`data/test/`):
   ```sh
   bun run start:test
   # or with file watching
   bun run dev:test
   ```

## Seeding the Test Database

`scripts/seed.ts` targets `data/test/` by default so production data is never overwritten:

```sh
# Seed 2,500 listings & fetch sample photos into data/test/
bun run seed

# Reset previous seed-* records/images and generate a custom count
bun run seed -- --items=3000 --picsum=150 --reset
```

## Testing & Typechecking

Automated tests use an isolated temporary directory (`DOLPHIN_DATA_DIR`) and ephemeral HTTP port (`PORT=0`), leaving
both `data/production/` and `data/test/` untouched:

```sh
bun test
bun run typecheck
bun run check
```
