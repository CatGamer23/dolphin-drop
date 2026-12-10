# User & Staff Guide

Dolphin Drop has a single interface: anyone can browse and search found items without an account, while Campus Safety
staff sign in on the same page to create, edit, claim, and remove listings.

---

## Browsing & Searching (Students & Staff)

You do **not** need to log in or create an account to search and browse lost & found items.

### 1. Searching and Filtering Found Items

- **Search Box**: Type any keyword—such as an item name (`MacBook`, `bottle`, `wallet`), a building or room (`Library`,
  `Grewen`, `Lot C`), or a visual detail (`stickers`, `black`)—and results update automatically as you type.
- **Category Filter**: Narrow results with the **All Categories** dropdown (by default: `Electronics`, `Keys & Cards`,
  `Bags & Bottles`, `Clothing`, and `Other`).
- **Status Filter**: Use **All Statuses** to show only **Unclaimed** items waiting at Campus Safety, or check
  **Claimed** items that were recently picked up.
- **Sort Order**: Switch between **Newest First**, **Oldest First**, **Most Photos**, and **Best Match** (relevance
  ranking when searching).
- **Shareable Filter URLs**: Active search queries, category/status filters, and sort selections sync to the page URL,
  and browser **Back/Forward** navigation opens or closes inspected items cleanly.
- **Resetting Filters**: Click **Reset filters** next to the item counter anytime to clear active filters and return to
  the full list.

### 2. Inspecting Listings & Sharing Links

- **Quick Card Photo Browsing**: Listings with multiple photos show a counter badge in the top-right corner (such as
  `1 / 3`). Use the left/right arrows, click the indicator dots at the bottom of the image, or swipe left/right on
  touchscreens to flip through photos directly on the grid.
- **Full Item Detail**: Click or tap any card to open its detail modal showing the full description, location found,
  logged timestamp, and a clickable thumbnail strip beneath the main photo.
- **Fullscreen Photo Tab**: Click **Open Full Photos in New Tab** at the bottom of the detail modal to open the
  dedicated `/gallery` fullscreen viewer.
- **Direct Links**: Click **Copy Link** in the top-right of any detail modal to copy a shareable URL (`?item=<id>`) that
  opens that listing directly.

### 3. Light, Dark & Auto Themes

Use the **Light / Dark / Auto** switcher in the top-right header to choose your preferred appearance. **Auto** follows
your device's system color scheme automatically, and your choice is saved in `localStorage` for future visits.

### 4. Claiming Your Item

When you find an **Unclaimed** item that belongs to you, note its title (or copy its link with **Copy Link**) and visit
Campus Safety in person to verify ownership and pick it up.

---

## Staff Guide (Campus Safety Admins)

Campus Safety staff use the same web page with extra management controls unlocked after signing in.

### 1. Signing In & Out

1. Click **Admin Login** in the top-right corner of the header.
2. Enter your Campus Safety admin password (`ADMIN_PASSWORD`) and click **Sign In**. *(For security, repeated failed
   attempts temporarily rate-limit logins from that IP address—10 failures per 15-minute window by default.)*
3. When finished—especially on a shared front-desk computer—click **Logout** in the header to revoke your session and
   hide admin controls.

### 2. Posting a New Found Item

1. Click the gold **+ Add Item** button in the header to open the **New Listing** modal.
2. Fill in **Item** (up to 120 chars), select a **Category**, enter **Location Found** (up to 120 chars), and write a
   **Description** (up to 1,000 chars).
   > **Privacy tip:** Keep descriptions helpful for identification without exposing sensitive details (avoid posting ID
   > numbers, serial numbers, or full personal names so staff can verify the true owner in person).
3. Click the upload dropzone—or drag and drop image files into it—to attach up to **10 photos** by default (`JPEG`,
   `PNG`, or `WebP`, up to `50 MB` per file by default).
    - Use the **‹** / **›** buttons on queued previews to reorder photos; the **first photo** automatically becomes the
      listing's **Cover** image.
    - Uploaded photos are automatically validated, resized, compressed to JPEG, and stripped of EXIF/GPS metadata on the
      server.
4. Click **Post Listing**. A progress bar displays upload and processing status until the new card appears at the top of
   the grid.

### 3. Editing, Managing Photos, Marking Claimed & Removing Listings

Open any item card while signed in to access staff controls inside the detail modal:

- **Edit Details**: Update the title, category, location, or description, then click **Save Changes** (or **Cancel
  Edit**).
- **Manage Photos**: Click **+ Add more photos** to append images (with live upload progress) up to the per-item limit,
  use **‹** / **›** on any thumbnail to reorder photos (setting a new cover image), or click **×** to remove a photo.
- **Mark as Claimed / Mark Unclaimed**: Click **Mark as Claimed** when the owner picks up the item (adds a green
  `Claimed` badge). If marked by mistake, click **Mark Unclaimed** to revert it.
- **Remove Listing**: To prevent accidental data loss, a listing must first be marked **Claimed** and wait for the
  configured delay period (`CLAIM_DELETE_DELAY_HOURS`, `24` hours by default) before **Remove Listing** unlocks. Once
  unlocked, clicking **Remove Listing** prompts for a second confirmation (**Yes, Remove**) before permanently deleting
  the record and any unreferenced photo files.

---

## Keyboard Shortcuts

| Context              | Shortcut                   | Action                                                           |
|----------------------|----------------------------|------------------------------------------------------------------|
| Global (browsing)    | `/` or `Ctrl+K` / `Cmd+K`  | Focus and select the search bar                                  |
| Search input         | `Escape`                   | Clear search text (or blur if already empty)                     |
| Focused listing card | `Enter` or `Space`         | Open item detail modal                                           |
| Focused listing card | `ArrowLeft` / `ArrowRight` | Cycle card photos (when >1 photo)                                |
| Detail modal         | `ArrowLeft` / `ArrowRight` | Previous / next photo                                            |
| Detail modal         | `Home` / `End`             | Jump to first / last photo                                       |
| Fullscreen gallery   | `ArrowLeft` / `ArrowRight` | Previous / next photo                                            |
| Fullscreen gallery   | `Home` / `End`             | Jump to first / last photo                                       |
| Fullscreen gallery   | `Escape`                   | Close gallery tab / return to listings                           |
| Any open modal       | `Tab` / `Shift+Tab`        | Cycle focus within the modal                                     |
| Any open modal       | `Escape`                   | Cancel edit/delete confirmation or close modal and restore focus |

---

## Frequently Asked Questions

- **Do students or staff need an account to browse?**
  No. Anyone with access to the site can search, filter, inspect photos, and copy direct links without signing in.

- **Are hidden location tags (GPS/EXIF metadata) stripped from uploaded photos?**
  Yes. Every uploaded photo is re-encoded cleanly on the server with `sharp`, removing camera metadata and GPS
  coordinates before anyone can view or download the image.

- **What happens if an item is marked Claimed by accident?**
  Open the listing while signed in and click **Mark Unclaimed**. Because permanent deletion waits for the claim delay
  window (`CLAIM_DELETE_DELAY_HOURS`, 24 hours by default), accidental claims can be reversed safely.

- **Can we customize the app name, categories, or colors for another campus?**
  Yes. Most branding text and category labels are configured directly in `.env`, and campus colors/logos live in
  `public/`. See [Configuration & Deployment](configuration.md#adapting-for-another-campus).
