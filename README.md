# Dolphin Drop

Campus Safety Lost & Found web application built with Bun, SQLite (WAL + FTS5 trigram search), `sharp`, and Alpine.js.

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
│   ├── styles/
│   │   └── main.css                   # Light/dark themes, animations, responsive layout
│   └── scripts/
│       ├── theme.js                   # Pre-paint light/dark/system theme bootstrap
│       └── app.js                     # Alpine.js state, carousel, upload queue, fetch API
├── src/
│   ├── index.ts                       # Server entrypoint
│   └── server/
│       ├── app.ts                     # HTTP router, CSP/security headers, upload endpoints
│       ├── auth.ts                    # SHA-256 timing-safe login, sessions, rate limiting
│       ├── config.ts                  # Environment & data directory resolution
│       ├── db.ts                      # SQLite WAL + FTS5 trigram search & pagination
│       └── images.ts                  # Magic-byte validation, compression, thumbnails
├── scripts/
│   └── seed.ts                        # Fetches sample photos & seeds data/test/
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

Automated tests use an isolated temporary directory (`DOLPHIN_DATA_DIR`) and ephemeral HTTP port (`PORT=0`), leaving both `data/production/` and `data/test/` untouched:

```sh
bun test
bun run typecheck
bun run check
```
