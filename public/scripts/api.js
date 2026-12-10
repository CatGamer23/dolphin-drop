/**
 * Claim state of a lost-and-found listing.
 *
 * @typedef {"Unclaimed" | "Claimed"} ItemStatus
 */

/**
 * Hydrated lost-and-found listing payload returned by the API.
 *
 * @typedef {Object} ItemRecord
 * @property {string} id - Unique listing identifier.
 * @property {string} title - Short item title.
 * @property {string} category - Category name.
 * @property {string} location - Campus location where the item was found.
 * @property {string} description - Detailed description and intake notes.
 * @property {ItemStatus} status - Current claim status.
 * @property {string | null} claimed_at - ISO-8601 timestamp when claimed, or `null`.
 * @property {string[]} images - Ordered list of stored JPEG filenames.
 * @property {string} created_at - ISO-8601 creation timestamp.
 */

/**
 * Public runtime configuration returned by `/api/config`.
 *
 * @typedef {Object} PublicConfig
 * @property {string} [appName] - Application display title.
 * @property {string} [appSubtitle] - Header subtitle text.
 * @property {string} [campusName] - Campus name for logo alt text.
 * @property {string} [brandLogoUrl] - Relative URL path to the header logo image.
 * @property {string[]} [categories] - Configured category names.
 * @property {number} [maxFilesPerItem] - Maximum photos allowed per listing.
 * @property {number} [maxUploadMb] - Maximum upload size per photo in megabytes.
 * @property {number} [maxImageDim] - Maximum pixel dimension along either axis for full-size uploads.
 * @property {number} [pageSize] - Default page size for listing queries.
 * @property {number} [claimDeleteDelayHours] - Wait time in hours after claiming before deletion.
 */

/**
 * Aggregate listing and photo counts returned by `/api/stats`.
 *
 * @typedef {Object} StatsResponse
 * @property {number} totalItems - Total number of listings.
 * @property {number} totalPhotos - Total number of photos across all listings.
 * @property {number} [claimedItems] - Total number of claimed listings.
 * @property {number} [unclaimedItems] - Total number of unclaimed listings.
 * @property {Record<string, number>} categories - Per-category listing counts.
 */

/**
 * Paginated listing query response returned by `/api/items`.
 *
 * @typedef {Object} ItemsQueryResponse
 * @property {ItemRecord[]} items - Listings on the requested page.
 * @property {number} total - Total matching listings.
 * @property {number} page - Current one-based page number.
 * @property {number} limit - Effective page size.
 * @property {number} totalPages - Total available pages.
 * @property {boolean} hasMore - Whether more pages exist.
 * @property {string | null} [nextCursor] - Opaque keyset pagination cursor for the next page.
 * @property {number} queryMs - Server query time in milliseconds.
 */

/**
 * Queued client-side photo pending upload.
 *
 * @typedef {Object} PhotoPreview
 * @property {string} uid - Unique client preview identifier.
 * @property {File} file - Selected `File` object.
 * @property {string} url - Object URL created for preview rendering.
 * @property {string} name - Original filename.
 * @property {number} size - File size in bytes.
 */

/**
 * Active horizontal touch swipe tracking state.
 *
 * @typedef {Object} TouchDragState
 * @property {number} x - Initial touch X coordinate.
 * @property {number} y - Initial touch Y coordinate.
 * @property {boolean} dragging - Whether horizontal drag threshold has been crossed.
 */

/**
 * Error instance augmented with HTTP status and parsed JSON response payload.
 *
 * @typedef {Error & { status?: number, data?: unknown }} ApiError
 */

/** Default maximum photos allowed per listing before `/api/config` loads. */
const MAX_PHOTOS_PER_ITEM = 10;
/** Default maximum raw upload size per photo in megabytes. */
const MAX_UPLOAD_MB = 50;
/** Default maximum pixel dimension along either axis for full-size uploads. */
const MAX_IMAGE_DIM = 2400;
/** Default number of listings fetched per page. */
const PAGE_SIZE = 36;
/** Default waiting period in hours after claiming before deletion. */
const CLAIM_DELETE_DELAY_HOURS = 24;
/** Fallback list of listing categories used until `/api/config` responds. */
const CATEGORIES = [
    "Electronics",
    "Keys & Cards",
    "Bags & Bottles",
    "Clothing",
    "Other",
];
/** Accepted browser MIME types for photo uploads. */
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
/** XML namespace URI for inline SVG element creation. */
const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Creates an `Error` instance augmented with HTTP status and response payload metadata.
 *
 * @param {string} message - Human-readable error description.
 * @param {number} status - HTTP status code returned by the server.
 * @param {unknown} data - Parsed response payload associated with the error.
 * @returns {ApiError} Error object carrying `status` and `data`.
 */
function createApiError(message, status, data) {
    const err = /** @type {ApiError} */ (new Error(message));
    err.status = status;
    err.data = data;
    return err;
}

/**
 * Performs a `fetch` request and parses a JSON response, throwing an {@link ApiError} on non-2xx statuses.
 *
 * @template [T=any]
 * @param {string} url - Request URL.
 * @param {RequestInit} [options] - Optional `fetch` request configuration.
 * @returns {Promise<T>} Parsed JSON body, or `null` for `204 No Content`.
 */
async function apiJson(url, options = {}) {
    const res = await fetch(url, options);
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw createApiError(
            data?.error ?? `Request failed (${res.status})`,
            res.status,
            data,
        );
    }
    return data;
}

/**
 * Constructs authorization headers for authenticated admin API requests.
 *
 * @param {string} token - Active admin Bearer token.
 * @param {boolean} [json=false] - Whether to include `Content-Type: application/json`.
 * @returns {Record<string, string>} Request headers object.
 */
function authHeaders(token, json = false) {
    const headers = {Authorization: `Bearer ${token}`};
    if (json) headers["Content-Type"] = "application/json";
    return headers;
}

/**
 * Uploads a `FormData` payload via `XMLHttpRequest` with upload progress callbacks.
 *
 * @param {string} url - Upload endpoint URL.
 * @param {FormData} formData - Multipart form payload.
 * @param {string} token - Active admin Bearer token.
 * @param {(pct: number) => void} onProgress - Callback receiving integer upload completion percentage (`0..100`).
 * @returns {Promise<any>} Parsed JSON response body on HTTP `2xx`.
 */
function uploadFormData(url, formData, token, onProgress) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("POST", url);
        xhr.setRequestHeader("Authorization", `Bearer ${token}`);

        xhr.upload.addEventListener("progress", (evt) => {
            if (evt.lengthComputable && evt.total > 0) {
                onProgress(Math.round((evt.loaded / evt.total) * 100));
            }
        });

        xhr.addEventListener("load", () => {
            let parsed = {};
            try {
                parsed = JSON.parse(xhr.responseText || "{}");
            } catch {
                // Keep empty fallback object
            }
            if (xhr.status >= 200 && xhr.status < 300) {
                resolve(parsed);
            } else {
                reject(
                    createApiError(
                        parsed?.error ?? `Upload failed (${xhr.status})`,
                        xhr.status,
                        parsed,
                    ),
                );
            }
        });

        xhr.addEventListener("error", () => reject(new Error("Network error")));
        xhr.addEventListener("abort", () => reject(new Error("Upload aborted")));
        xhr.send(formData);
    });
}

/**
 * Formats an ISO-8601 timestamp into a concise localized month-and-day label.
 *
 * @param {string | null | undefined} iso - ISO-8601 date string.
 * @returns {string} Formatted short date (e.g., `"Dec 8"`), or `""` if invalid.
 */
function formatDate(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
    }).format(date);
}

/**
 * Formats a millisecond duration into a compact human-readable countdown string.
 *
 * @param {number} ms - Duration in milliseconds.
 * @returns {string} Formatted duration such as `"now"`, `"< 1m"`, `"15m"`, `"2h 30m"`, or `"1d 4h"`.
 */
function formatDurationShort(ms) {
    if (!Number.isFinite(ms) || ms <= 0) return "now";
    if (ms < 60_000) return "< 1m";
    const totalMinutes = Math.ceil(ms / 60_000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours >= 24) {
        const days = Math.floor(hours / 24);
        const remHours = hours % 24;
        return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
    }
    if (hours > 0) {
        return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
    }
    return `${minutes}m`;
}

/**
 * Formats a byte count into KB or MB for upload queue preview badges.
 *
 * @param {number} bytes - File size in bytes.
 * @returns {string} Human-readable file size string.
 */
function formatBytes(bytes) {
    if (bytes < 1024 * 1024) {
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Creates an HTML element with attributes/properties and child nodes.
 *
 * @param {string} tag - HTML tag name.
 * @param {Record<string, unknown>} [attrs] - Attributes or special keys (`className`, `text`, `disabled`, `hidden`).
 * @param {...(Node | string | null | undefined)} children - Child nodes or text strings to append.
 * @returns {HTMLElement} Constructed DOM element.
 */
function createEl(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, val] of Object.entries(attrs)) {
        if (val === undefined || val === null || val === false) continue;
        if (key === "className") {
            node.className = String(val);
        } else if (key === "text") {
            node.textContent = String(val);
        } else if (key === "disabled") {
            const control = /** @type {HTMLButtonElement} */ (node);
            control.disabled = Boolean(val);
        } else if (key === "hidden") {
            node.hidden = Boolean(val);
        } else {
            node.setAttribute(key, String(val));
        }
    }
    for (const child of children) {
        if (child != null) node.append(child);
    }
    return node;
}

/**
 * Creates a stroked inline SVG element from a declarative list of shape definitions.
 *
 * @param {string} viewBox - SVG `viewBox` coordinate string.
 * @param {number} strokeWidth - Stroke width applied to the root `<svg>` element.
 * @param {Array<[string, Record<string, unknown>]>} shapes - List of `[tagName, attributes]` pairs.
 * @param {boolean} [ariaHidden=true] - Whether to set `aria-hidden="true"`.
 * @returns {SVGSVGElement} Constructed SVG element.
 */
function createSvg(viewBox, strokeWidth, shapes, ariaHidden = true) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", String(strokeWidth));
    svg.setAttribute("viewBox", viewBox);
    if (ariaHidden) svg.setAttribute("aria-hidden", "true");
    for (const [tag, attrs] of shapes) {
        const child = document.createElementNS(SVG_NS, tag);
        for (const [k, v] of Object.entries(attrs)) {
            child.setAttribute(k, String(v));
        }
        svg.appendChild(child);
    }
    return svg;
}

/**
 * Populates a `<select>` element with category `<option>` nodes while optionally keeping its first option.
 *
 * @param {HTMLSelectElement | null | undefined} selectEl - Target `<select>` element.
 * @param {string[]} [categories=CATEGORIES] - Category names to insert.
 * @param {boolean} [preserveFirstOption=false] - Whether to retain the first existing option (e.g. `"All Categories"`).
 * @returns {void}
 */
function populateCategorySelect(
    selectEl,
    categories = CATEGORIES,
    preserveFirstOption = false,
) {
    if (!selectEl) return;
    const previous = selectEl.value;
    if (preserveFirstOption && selectEl.options?.length > 0) {
        while (selectEl.options.length > 1) {
            selectEl.remove(1);
        }
    } else if (selectEl.replaceChildren) {
        selectEl.replaceChildren();
    }
    for (const cat of categories) {
        selectEl.appendChild(createEl("option", {value: cat, text: cat}));
    }
    if (previous && categories.includes(previous)) {
        selectEl.value = previous;
    }
}
