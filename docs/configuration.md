# Configuration & Deployment

All runtime settings can be configured via `.env` or process environment variables (see [
`.env.example`](../.env.example)).

---

## Environment Variables

### Server & Storage

| Variable           | Default  | Bounds / Notes                                                                                                                          |
|--------------------|----------|-----------------------------------------------------------------------------------------------------------------------------------------|
| `PORT`             | `3000`   | HTTP server port (`0`–`65535`; `0` binds an ephemeral port)                                                                             |
| `DOLPHIN_ENV`      | `prod`   | Storage environment (`prod` or `test`). Also controls asset bundling (`prod` bundles & minifies JS/CSS in memory).                      |
| `DOLPHIN_DATA_DIR` | *(auto)* | Optional custom directory overriding `data/<DOLPHIN_ENV>/` for SQLite and uploads                                                       |
| `TRUST_PROXY`      | `false`  | Set to `true` behind Nginx/Caddy/ALB (`X-Real-IP` / rightmost `X-Forwarded-For`) or `cloudflare` behind Cloudflare (`CF-Connecting-IP`) |

### Branding & Listing Defaults

Served dynamically to the frontend via `GET /api/config`:

| Variable              | Default                                                  | Bounds / Notes                                                                                   |
|-----------------------|----------------------------------------------------------|--------------------------------------------------------------------------------------------------|
| `APP_NAME`            | `Dolphin Drop`                                           | Application title shown in the header and page `<title>`                                         |
| `APP_SUBTITLE`        | `Campus Safety — Lost & Found`                           | Subtitle shown under `APP_NAME` (text after `—` is used on compact viewports)                    |
| `CAMPUS_NAME`         | `Le Moyne College`                                       | Institution name used for logo `alt` text                                                        |
| `BRAND_LOGO_URL`      | `/images/lemoyne-logo.svg`                               | Relative same-origin path under `public/` for the header logo (e.g. `/images/custom-logo.svg`)   |
| `BRAND_PRIMARY_COLOR` | *(CSS default)*                                          | Optional `#rgb` or `#rrggbb` hex override for the header/primary green theme tokens (light/dark) |
| `BRAND_ACCENT_COLOR`  | *(CSS default)*                                          | Optional `#rgb` or `#rrggbb` hex override for the gold accent/button/focus tokens (light/dark)   |
| `CATEGORIES`          | `Electronics,Keys & Cards,Bags & Bottles,Clothing,Other` | Comma-separated category names (max 48 chars each, deduplicated)                                 |
| `PAGE_SIZE`           | `36`                                                     | Default listings fetched per page (`1`–`100`)                                                    |

### Authentication, Sessions & Claim Policy

| Variable                    | Default                | Bounds / Notes                                                                                     |
|-----------------------------|------------------------|----------------------------------------------------------------------------------------------------|
| `ADMIN_PASSWORD`            | *(required for login)* | Admin login password. If unset/empty, login returns `401`.                                         |
| `SESSION_TTL_HOURS`         | `12`                   | Admin Bearer session lifetime in hours (`0.1`–`720`)                                               |
| `MAX_SESSIONS`              | `64`                   | Maximum concurrent active admin sessions (`1`–`1024`; oldest evicted first)                        |
| `LOGIN_RATE_WINDOW_MINUTES` | `15`                   | Sliding lockout window for failed login attempts (`0.5`–`1440`)                                    |
| `MAX_LOGIN_FAILURES`        | `10`                   | Failed attempts per IP before returning `429` (`1`–`200`)                                          |
| `CLAIM_DELETE_DELAY_HOURS`  | `24`                   | Wait time in hours after marking `Claimed` before deletion unlocks (`0`–`8760`; `0` for immediate) |

### Image Uploads & Compression

| Variable             | Default | Bounds / Notes                                                                              |
|----------------------|---------|---------------------------------------------------------------------------------------------|
| `MAX_FILES_PER_ITEM` | `10`    | Maximum photos allowed per listing (`1`–`50`)                                               |
| `MAX_UPLOAD_MB`      | `50`    | Maximum raw upload size per photo in MB (`1`–`250`)                                         |
| `TARGET_MAX_MB`      | `12`    | Target compressed JPEG size ceiling per stored image in MB (`0.5`–`100`)                    |
| `MAX_IMAGE_DIM`      | `2400`  | Maximum width/height in pixels for client pre-scale & stored full-size JPEGs (`320`–`8000`) |
| `IMAGE_QUALITY`      | `82`    | Starting MozJPEG quality factor for stored full-size JPEGs (`45`–`100`)                     |
| `THUMB_MAX_DIM`      | `640`   | Maximum width/height in pixels for generated card thumbnails (`120`–`2000`)                 |
| `THUMB_QUALITY`      | `78`    | MozJPEG quality factor for generated card thumbnails (`45`–`100`)                           |
| `UPLOAD_CONCURRENCY` | `3`     | Concurrent image compression workers per upload batch (`1`–`16`)                            |

---

## Data Storage & Environments

By default, Dolphin Drop isolates data by `DOLPHIN_ENV`:

```text
data/
├── prod/
│   ├── lost_and_found.sqlite
│   └── uploads/
│       └── thumbs/
└── test/
    ├── lost_and_found.sqlite
    └── uploads/
        └── thumbs/
```

Set `DOLPHIN_DATA_DIR` to point to a persistent volume or custom path outside the repository (e.g.,
`/var/lib/dolphin-drop`). Automated tests (`bun test`) automatically use an isolated temporary directory via
`DOLPHIN_DATA_DIR` and `PORT=0`, leaving `data/prod/` and `data/test/` untouched.

### Reverse Proxy Notes

When running behind Nginx, Caddy, Cloudflare, or another reverse proxy:

1. Set `TRUST_PROXY=true` (for Nginx, Caddy, or ALB — trusts `X-Real-IP` and the rightmost `X-Forwarded-For` hop) or
   `TRUST_PROXY=cloudflare` (for Cloudflare — trusts `CF-Connecting-IP` first) so login rate limiting tracks individual
   client IPs without header spoofing.
2. Terminate HTTPS/TLS at the reverse proxy (and set `Strict-Transport-Security`) so `ADMIN_PASSWORD` and Bearer tokens
   are encrypted in transit.
3. Ensure the proxy request body limit accommodates multi-photo uploads (up to
   `MAX_UPLOAD_MB * MAX_FILES_PER_ITEM + 2 MB`).

---

## Seeding Sample Data

[`scripts/seed.ts`](../scripts/seed.ts) populates sample listings and photos for testing and performance benchmarking.
It targets `data/test/` by default so production data is never touched:

```sh
# Seed 2,500 listings & 140 sample base photos (plus cropped variants) into data/test/
bun run seed

# Clear previous seeded records/files and generate a custom count
bun run seed -- --items=3000 --picsum=150 --reset
```

Available flags:

| Flag               | Default                           | Description                                                                             |
|--------------------|-----------------------------------|-----------------------------------------------------------------------------------------|
| `--items=<n>`      | `2500` (`50000` with `--extreme`) | Number of synthetic listings to generate (minimum `10`)                                 |
| `--picsum=<n>`     | `140`                             | Number of sample base photos to download from Picsum (`0` skips downloads)              |
| `--reset`          | `false`                           | Remove existing `seed-*` records and files before seeding                               |
| `--reset-db`       | `false`                           | Clear all rows from `items` and `sessions` and rebuild FTS, keeping cached image files  |
| `--reuse-photos`   | `false`                           | Skip remote image downloads and reuse existing JPEG files in `uploads/`                 |
| `--extreme`        | `false`                           | Generate extreme-scale & edge-case records (50k default) for performance stress testing |
| `--no-variants`    | `false`                           | Skip generating cropped/modulated detail variants from base photos                      |
| `--env=test\|prod` | `test`                            | Target environment (`test` or `prod`) unless `DOLPHIN_ENV` is set                       |

---

## Maintenance, Exports & Docker Deployment

### Maintenance & Export CLI

[`scripts/maintenance.ts`](../scripts/maintenance.ts) provides safe cleanup, retention enforcement, and record exports:

```sh
# Preview orphaned image files older than 5 minutes
bun run maintenance -- --cleanup-orphans --dry-run

# Delete orphaned image/thumbnail files in data/prod/ (customize age threshold via --min-age-min)
bun run maintenance -- --cleanup-orphans --min-age-min=10 --env=prod

# Purge Claimed listings older than 30 days (always enforces CLAIM_DELETE_DELAY_HOURS floor)
bun run maintenance -- --purge-claimed --days=30 --env=prod

# Export listings to CSV (with formula-injection protection) or JSON
bun run maintenance -- --export-csv --status=Unclaimed --out=unclaimed.csv
bun run maintenance -- --export-json --out=listings.json
```

### Docker Compose

Run Dolphin Drop in a non-root container with persistent SQLite and upload storage via [`Dockerfile`](../Dockerfile)
and [`compose.yml`](../compose.yml):

```sh
docker compose up -d --build
```

The container runs as the non-root `bun` user with a read-only root filesystem (`tmpfs` mounted at `/tmp`), all Linux
capabilities dropped, `init: true` for clean `SIGINT`/`SIGTERM` shutdown, port `3000` mapped to `${PORT:-3000}`,
persistent `/data` volume (`DOLPHIN_DATA_DIR=/data`), and a `HEALTHCHECK` against `GET /health`. (`.env` is optional
when using `environment:` overrides.)

---

## Adapting for Another Campus

To deploy Dolphin Drop for another college, university, or organization:

1. **Replace Institutional Branding Assets**:
   Swap out [`public/images/lemoyne-logo.svg`](../public/images/lemoyne-logo.svg), [
   `public/images/favicon.png`](../public/images/favicon.png), and [`public/favicon.ico`](../public/favicon.ico), and
   update any fallback header/title text in [`public/index.html`](../public/index.html) and [
   `public/gallery.html`](../public/gallery.html). *(Institutional logos and trademarks are not granted under the
   Apache-2.0 open-source license—see [`NOTICE`](../NOTICE).)*
2. **Configure Text, Logo & Colors**:
   Set `APP_NAME`, `APP_SUBTITLE`, `CAMPUS_NAME`, `BRAND_LOGO_URL`, `BRAND_PRIMARY_COLOR`, `BRAND_ACCENT_COLOR`, and
   `CATEGORIES` in `.env` (automatically applied to UI/CSS and served via `/api/config`).
3. **Fine-Tune Theme Tokens (Optional)**:
   For full control beyond `BRAND_PRIMARY_COLOR` and `BRAND_ACCENT_COLOR`, edit the light and dark tokens directly in [
   `public/styles/tokens.css`](../public/styles/tokens.css).
4. **Preserve Attribution**:
   Keep the copyright and upstream attribution notice in [`NOTICE`](../NOTICE) and [`LICENSE`](../LICENSE) referencing
   `https://github.com/CatGamer23/dolphin-drop`.
