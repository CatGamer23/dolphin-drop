# Dolphin Drop

A fast, self-hosted **Campus Safety Lost & Found** web application built with [Bun](https://bun.sh), SQLite (WAL mode +
FTS5 trigram search), [`sharp`](https://sharp.pixelplumbing.com/), and zero-dependency vanilla HTML, CSS, and
JavaScript.

Originally built for Le Moyne College's Campus Safety, Dolphin Drop lets students and staff browse lost & found items
without an account, while giving Campus Safety staff a password-protected workflow to post listings, upload multi-photo
galleries, and track claimed items.

## Screenshots

<sub>Toggle Light or Dark Mode below · Click any image to open full size</sub>

<details open>
  <summary><strong>☀️ Light Mode</strong></summary>
  <br/>
  <table>
    <tr>
      <td>
        <a href="docs/screenshots/browse-light.png"><img src="docs/screenshots/thumbs/browse-light.png" alt="Dolphin Drop main browse page in Light mode" width="320" height="200"/></a><br/>
        <strong>Browse</strong>
      </td>
      <td>
        <a href="docs/screenshots/item-detail.png"><img src="docs/screenshots/thumbs/item-detail.png" alt="Item detail modal in Light mode showing multi-photo carousel, thumbnails, and Copy Link" width="320" height="200"/></a><br/>
        <strong>Item Detail &amp; Carousel</strong>
      </td>
    </tr>
    <tr>
      <td>
        <a href="docs/screenshots/admin-new-listing.png"><img src="docs/screenshots/thumbs/admin-new-listing.png" alt="New Listing modal in Light mode with item form and multi-photo drag-and-drop uploader" width="320" height="200"/></a><br/>
        <strong>Admin: New Listing</strong>
      </td>
      <td>
        <a href="docs/screenshots/admin-detail.png"><img src="docs/screenshots/thumbs/admin-detail.png" alt="Item detail modal in Light mode showing admin edit, claim, photo management, and delete controls" width="320" height="200"/></a><br/>
        <strong>Admin: Manage Item</strong>
      </td>
    </tr>
  </table>
</details>

<details>
  <summary><strong>🌙 Dark Mode</strong></summary>
  <br/>
  <table>
    <tr>
      <td>
        <a href="docs/screenshots/browse-dark.png"><img src="docs/screenshots/thumbs/browse-dark.png" alt="Dolphin Drop main browse page in Dark mode" width="320" height="200"/></a><br/>
        <strong>Browse</strong>
      </td>
      <td>
        <a href="docs/screenshots/item-detail-dark.png"><img src="docs/screenshots/thumbs/item-detail-dark.png" alt="Item detail modal in Dark mode showing multi-photo carousel and thumbnails" width="320" height="200"/></a><br/>
        <strong>Item Detail &amp; Carousel</strong>
      </td>
    </tr>
    <tr>
      <td>
        <a href="docs/screenshots/admin-new-listing-dark.png"><img src="docs/screenshots/thumbs/admin-new-listing-dark.png" alt="New Listing modal in Dark mode with item form and multi-photo drag-and-drop uploader" width="320" height="200"/></a><br/>
        <strong>Admin: New Listing</strong>
      </td>
      <td>
        <a href="docs/screenshots/admin-detail-dark.png"><img src="docs/screenshots/thumbs/admin-detail-dark.png" alt="Item detail modal in Dark mode showing admin edit, claim, photo management, and delete controls" width="320" height="200"/></a><br/>
        <strong>Admin: Manage Item</strong>
      </td>
    </tr>
  </table>
</details>

---

## Key Features

- **Instant Search & Filtering**: SQLite FTS5 trigram search (with `LIKE` fallback for 1–2 character queries), category
  and claim-status filters, sorting (`Newest First`, `Oldest First`, `Most Photos`, `Best Match`), URL-synced filters
  with browser Back/Forward support, and keyset cursor infinite scroll.
- **Multi-Photo Galleries & Safe Uploads**: Up to 10 photos per item (`JPEG`, `PNG`, `WebP`), drag-and-drop uploads,
  photo reordering (both when creating and after posting), server-side magic-byte validation, automatic EXIF/GPS
  metadata stripping, JPEG compression, lazy 640px thumbnails, and a fullscreen `/gallery` viewer.
- **Safety-First Admin Workflow**: Timing-safe admin login (`ADMIN_PASSWORD`), Bearer sessions persisted as SHA-256
  digests, per-IP login rate limiting (`429` + `Retry-After`), inline editing, and a configurable delay
  (`CLAIM_DELETE_DELAY_HOURS`, 24h default) before claimed items can be deleted.
- **Accessible & Themeable UI**: Light, Dark, and Auto (system) themes with pre-paint flash prevention,
  `prefers-reduced-motion` support, modal focus trapping, and full keyboard navigation.
- **Hardened & Self-Contained**: Strict Content Security Policy (`default-src 'self'`, zero external CDNs),
  path-traversal guards, and in-memory gzip/ETag asset bundling in production.

---

## Tech Stack

| Layer                 | Technology                                                       |
|-----------------------|------------------------------------------------------------------|
| Runtime & HTTP Server | [Bun](https://bun.sh) (`Bun.serve`)                              |
| Database & Search     | `bun:sqlite` (WAL mode + FTS5 trigram virtual table)             |
| Image Processing      | [`sharp`](https://sharp.pixelplumbing.com/)                      |
| Frontend              | Vanilla HTML, CSS, and ES JavaScript                             |
| Language & Tests      | TypeScript (`tsc --noEmit` + `tsconfig.client.json`), `bun test` |

---

## Quick Start

### Prerequisites

- [Bun](https://bun.sh) installed (`bun --version`)

### Setup & Run

1. **Install dependencies**:
   ```sh
   bun install
   ```

2. **Create `.env` from the example config**:
   ```sh
   cp .env.example .env
   ```
   Edit `.env` and set a strong `ADMIN_PASSWORD`.

3. **Start the server**:
   ```sh
   # Production environment (data/prod/)
   bun run dev      # watch mode for development
   bun run start    # standard run

   # Isolated test/demo environment (data/test/)
   bun run dev:test
   bun run start:test
   ```

4. Open `http://localhost:3000` (or your configured `PORT`).

---

## Scripts & Testing

| Command               | Purpose                                                                  |
|-----------------------|--------------------------------------------------------------------------|
| `bun run dev`         | Start server in watch mode (`DOLPHIN_ENV=prod`)                          |
| `bun run start`       | Start server (`DOLPHIN_ENV=prod`)                                        |
| `bun run dev:test`    | Start server in watch mode against isolated `data/test/`                 |
| `bun run start:test`  | Start server against isolated `data/test/`                               |
| `bun run seed`        | Populate `data/test/` with 2,500 sample listings & photos                |
| `bun run maintenance` | Clean orphaned photos, purge old claimed listings, or export CSV/JSON    |
| `bun test`            | Run unit and integration tests (uses temp `DOLPHIN_DATA_DIR` & `PORT=0`) |
| `bun run typecheck`   | Run TypeScript checks on server TS and JSDoc-typed client JS             |
| `bun run check`       | Run both `typecheck` and `bun test`                                      |

---

## Documentation

| Guide                                                    | Covers                                                                                       |
|----------------------------------------------------------|----------------------------------------------------------------------------------------------|
| [User & Staff Guide](docs/user-guide.md)                 | Browsing & searching, Campus Safety admin workflows, keyboard shortcuts, and FAQ             |
| [Configuration & Deployment](docs/configuration.md)      | All `.env` variables, storage layout, reverse proxies, maintenance CLI, Docker, and branding |
| [HTTP API Reference](docs/api.md)                        | Public & admin endpoints, Bearer auth, rate limiting, and request/response schemas           |
| [Architecture & Project Structure](docs/architecture.md) | Repository layout, FTS5 search, image pipeline, asset bundling, and security headers         |

---

## Attribution & License

Licensed under the [Apache License 2.0](LICENSE).

Originally developed as **Dolphin
Drop** — [https://github.com/CatGamer23/dolphin-drop](https://github.com/CatGamer23/dolphin-drop).  
See [NOTICE](NOTICE) for required attribution and institutional trademark notices before deploying for another campus.
