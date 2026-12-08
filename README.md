# Dolphin Drop

A fast, self-hosted **Campus Safety Lost & Found** web application built with [Bun](https://bun.sh), SQLite (WAL mode +
FTS5 trigram search), [`sharp`](https://sharp.pixelplumbing.com/), and zero-dependency vanilla HTML/CSS/JS.

Designed originally for Le Moyne College Campus Safety, Dolphin Drop lets students and staff browse and search found
items quickly while giving Campus Safety admins a simple, authenticated workflow to post listings and multi-photo
galleries.

---

## Features

- **Fast Search & Filtering**: Sub-millisecond/low-millisecond SQLite FTS5 trigram full-text search (with `LIKE`
  fallback for 1–2 character queries), category filtering, sorting (`Newest First`, `Oldest First`, `Most Photos`), and
  infinite scroll + manual `Load More`.
- **Multi-Photo Galleries & Uploader**:
    - Up to **10 photos per listing** (up to **50 MB** per raw upload by default).
    - Drag-and-drop queue with reordering, cover selection, upload progress bar, and post-creation photo appending.
    - Server-side magic-byte validation (JPEG, PNG, WebP), automatic EXIF/GPS metadata stripping, orientation
      normalization, iterative JPEG compression, and lazy 640px thumbnail generation.
    - Card & fullscreen detail carousels with touch swipe + edge resistance, thumbnail strip, and FLIP grid transitions.
- **Themes & Accessibility**:
    - Light, Dark, and System (`Auto`) themes with a pre-paint bootstrap script to prevent light/dark flash and smooth
      theme transitions.
    - Respects `prefers-reduced-motion: reduce`.
    - Automatic modal focus & focus restoration, modal `Tab` focus trapping, keyboard-navigable listing cards, and
      global keyboard shortcuts.
- **Security-First Design**:
    - Strict Content Security Policy (`default-src 'self'`, zero inline scripts/styles/handlers, zero external CDN
      dependencies).
    - Timing-safe admin login (`ADMIN_PASSWORD`), high-entropy Bearer session tokens, per-IP login rate limiting
      (`429` + `Retry-After` after 10 failed attempts), and strict path-traversal protection on uploads/assets.

---

## Tech Stack

| Layer                 | Technology                                            |
|-----------------------|-------------------------------------------------------|
| Runtime & HTTP Server | Bun (`Bun.serve`)                                     |
| Database & Search     | `bun:sqlite` (WAL mode + FTS5 trigram virtual table)  |
| Image Processing      | `sharp`                                               |
| Frontend              | Vanilla HTML, CSS (tokens/layout/cards/modals), ES JS |
| Language & Tests      | TypeScript (`tsc --noEmit`), `bun test`               |

---

## Quick Start

### Prerequisites

- [Bun](https://bun.sh) installed (`bun --version`)

### Setup & Run

1. **Install dependencies**:
   ```sh
   bun install
   ```

2. **Configure environment**:
   ```sh
   cp .env.example .env
   ```
   Edit `.env` and set a strong `ADMIN_PASSWORD`.

3. **Start the server**:
   ```sh
   # Production database (data/prod/)
   bun run dev      # watch mode for development
   bun run start    # standard run

   # Isolated test/demo database (data/test/)
   bun run dev:test
   bun run start:test
   ```

4. Open `http://localhost:3000` (or your configured `PORT`).

---

## Configuration

All settings can be configured via `.env` or environment variables (see [`.env.example`](.env.example)):

| Variable                    | Default                        | Description                                                                        |
|-----------------------------|--------------------------------|------------------------------------------------------------------------------------|
| `PORT`                      | `3000`                         | HTTP server port                                                                   |
| `DOLPHIN_ENV`               | `prod`                         | Storage environment (`prod` or `test`)                                             |
| `DOLPHIN_DATA_DIR`          | *(auto)*                       | Optional custom directory overriding `data/<env>/`                                 |
| `TRUST_PROXY`               | `false`                        | Trust `CF-Connecting-IP` / `X-Forwarded-For` / `X-Real-IP` for login rate limiting |
| `APP_NAME`                  | `Dolphin Drop`                 | Application title served via `/api/config`                                         |
| `APP_SUBTITLE`              | `Campus Safety — Lost & Found` | Subtitle served via `/api/config`                                                  |
| `CAMPUS_NAME`               | `Le Moyne College`             | Institution name (`alt` text) served via `/api/config`                             |
| `CATEGORIES`                | `Electronics,Keys & Cards,...` | Comma-separated listing categories served via `/api/config`                        |
| `PAGE_SIZE`                 | `36`                           | Listings fetched per page                                                          |
| `ADMIN_PASSWORD`            | *(required for login)*         | Password required to sign in as admin                                              |
| `SESSION_TTL_HOURS`         | `12`                           | Admin Bearer session lifetime (hours)                                              |
| `MAX_SESSIONS`              | `64`                           | Maximum concurrent active admin sessions                                           |
| `LOGIN_RATE_WINDOW_MINUTES` | `15`                           | Rate-limit lockout window for failed logins (minutes)                              |
| `MAX_LOGIN_FAILURES`        | `10`                           | Failed login attempts per IP before returning `429`                                |
| `CLAIM_DELETE_DELAY_HOURS`  | `24`                           | Wait time after marking `Claimed` before deletion is allowed (`0` for immediate)   |
| `MAX_FILES_PER_ITEM`        | `10`                           | Maximum photos allowed per listing                                                 |
| `MAX_UPLOAD_MB`             | `50`                           | Maximum upload size per photo (MB)                                                 |
| `TARGET_MAX_MB`             | `12`                           | Target compressed JPEG size ceiling (MB)                                           |
| `MAX_IMAGE_DIM`             | `2400`                         | Maximum width/height (px) for stored full images                                   |
| `THUMB_MAX_DIM`             | `640`                          | Maximum width/height (px) for card thumbnails                                      |
| `UPLOAD_CONCURRENCY`        | `3`                            | Bounded parallel image compression workers per upload                              |

---

## Keyboard Shortcuts

| Context              | Shortcut                   | Action                                       |
|----------------------|----------------------------|----------------------------------------------|
| Global (browsing)    | `/` or `Ctrl+K` / `Cmd+K`  | Focus and select the search bar              |
| Search input         | `Escape`                   | Clear search text (or blur if already empty) |
| Focused listing card | `Enter` or `Space`         | Open item detail modal                       |
| Focused listing card | `ArrowLeft` / `ArrowRight` | Cycle card photos (when >1 photo)            |
| Detail modal         | `ArrowLeft` / `ArrowRight` | Previous / next photo                        |
| Detail modal         | `Home` / `End`             | Jump to first / last photo                   |
| Any open modal       | `Tab` / `Shift+Tab`        | Cycle focus within the modal                 |
| Any open modal       | `Escape`                   | Close the active modal and restore focus     |

---

## HTTP API

| Method   | Endpoint                      | Auth   | Description                                                                                                        |
|----------|-------------------------------|--------|--------------------------------------------------------------------------------------------------------------------|
| `GET`    | `/api/config`                 | Public | Public runtime configuration (branding, categories, limits, claim delay)                                           |
| `GET`    | `/api/session`                | Public | Check whether the current Bearer token is still valid                                                              |
| `GET`    | `/api/items`                  | Public | Query listings (`q`, `category`, `status`, `sort`, `page`, `limit`)                                                |
| `GET`    | `/api/items/:id`              | Public | Fetch a single listing (used for `?item=<id>` deep links)                                                          |
| `GET`    | `/api/stats`                  | Public | Total items, total photos, claimed/unclaimed & per-category counts                                                 |
| `GET`    | `/uploads/:file`              | Public | Serve compressed full-size JPEG image                                                                              |
| `GET`    | `/thumbs/:file`               | Public | Serve (or lazily generate) 640px JPEG thumbnail                                                                    |
| `POST`   | `/api/login`                  | Public | Exchange `ADMIN_PASSWORD` for a Bearer token                                                                       |
| `POST`   | `/api/logout`                 | Admin  | Revoke the active Bearer session token                                                                             |
| `POST`   | `/api/items`                  | Admin  | Create a listing (`multipart/form-data` with `photos`)                                                             |
| `PATCH`  | `/api/items/:id`              | Admin  | Edit listing details (`title`, `category`, `location`, `description`) or toggle `status` (`Unclaimed` / `Claimed`) |
| `POST`   | `/api/items/:id/photos`       | Admin  | Append photos to an existing listing                                                                               |
| `DELETE` | `/api/items/:id/photos/:file` | Admin  | Remove a specific photo and its thumbnail from a listing                                                           |
| `DELETE` | `/api/items/:id`              | Admin  | Delete a `Claimed` listing after `CLAIM_DELETE_DELAY_HOURS` has elapsed                                            |

---

## Seeding & Testing

### Seeding Sample Data

`scripts/seed.ts` targets `data/test/` by default so production data is never touched:

```sh
# Seed 2,500 listings & sample photos into data/test/
bun run seed

# Clear previous seeded records and generate a custom count
bun run seed -- --items=3000 --picsum=150 --reset
```

Available flags: `--items=<n>`, `--picsum=<n>`, `--reset`, `--no-variants`, `--env=test|prod`.

### Running Tests & Typechecks

Automated tests run against an isolated temporary directory (`DOLPHIN_DATA_DIR`) and ephemeral port (`PORT=0`), leaving
`data/prod/` and `data/test/` untouched:

```sh
bun test           # Run unit and integration tests
bun run typecheck  # Run TypeScript compiler check (tsc --noEmit)
bun run check      # Run both typecheck and test suite
```

---

## Adapting for Another Campus

To deploy Dolphin Drop for another college or university:

1. **Replace Campus Branding**: Swap out [`public/images/lemoyne-logo.svg`](public/images/lemoyne-logo.svg), [
   `public/images/favicon.png`](public/images/favicon.png), and [`public/favicon.ico`](public/favicon.ico), and update
   the header branding/title in [`public/index.html`](public/index.html). *(Note: Campus logos and trademarks are not
   part of the open-source codebase.)*
2. **Customize Branding, Colors & Categories**:
    - Set `APP_NAME`, `APP_SUBTITLE`, `CAMPUS_NAME`, and `CATEGORIES` in `.env` (automatically served to the frontend
      via `/api/config`).
    - Update `--brand-green*` and `--brand-gold*` tokens in [`public/styles/tokens.css`](public/styles/tokens.css).
3. **Attribution**: Keep the copyright/attribution notice and link back to the upstream repository:
   `https://github.com/CatGamer23/dolphin-drop`

---

## Project Structure

```text
dolphin-drop/
├── .github/workflows/ci.yml           # GitHub Actions CI workflow (typecheck + tests)
├── LICENSE                            # License (add your chosen LICENSE file)
├── NOTICE                             # Upstream attribution & trademark notice
├── package.json
├── tsconfig.json
├── bunfig.toml
├── .env.example
├── data/                              # Ignored by git; isolated by environment
│   ├── prod/
│   │   ├── lost_and_found.sqlite      # Production SQLite database
│   │   └── uploads/                   # Compressed JPEGs + 640px thumbs/
│   └── test/
│       ├── lost_and_found.sqlite      # Seeded performance-test SQLite database
│       └── uploads/                   # Seeded test images + 640px thumbs/
├── public/                            # Static frontend assets
│   ├── index.html                     # Single-page UI, carousels, modals
│   ├── gallery.html                   # Fullscreen multi-photo carousel viewer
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
│       ├── app.js                     # Pre-paint theme bootstrap, DOM state, auth, dialogs
│       └── gallery.js                 # Fullscreen photo gallery viewer controller
├── src/
│   ├── index.ts                       # Server entrypoint
│   ├── shared/
│   │   └── pool.ts                    # Bounded-concurrency async worker pool
│   └── server/
│       ├── app.ts                     # HTTP router & Bun.serve setup
│       ├── assets.ts                  # In-memory prod CSS/JS bundling & minification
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

---

## Attribution & License

Originally created at **Dolphin
Drop** — [https://github.com/CatGamer23/dolphin-drop](https://github.com/CatGamer23/dolphin-drop).

See [NOTICE](NOTICE) for required attribution and branding notices, and [LICENSE](LICENSE) for license terms.
