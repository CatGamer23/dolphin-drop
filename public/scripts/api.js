/**
 * @typedef {"Unclaimed" | "Claimed"} ItemStatus
 *
 * @typedef {Object} ItemRecord
 * @property {string} id
 * @property {string} title
 * @property {string} category
 * @property {string} location
 * @property {string} description
 * @property {ItemStatus} status
 * @property {string | null} claimed_at
 * @property {string[]} images
 * @property {string} created_at
 *
 * @typedef {Object} PublicConfig
 * @property {string} [appName]
 * @property {string} [appSubtitle]
 * @property {string} [campusName]
 * @property {string[]} [categories]
 * @property {number} [maxFilesPerItem]
 * @property {number} [maxUploadMb]
 * @property {number} [pageSize]
 * @property {number} [claimDeleteDelayHours]
 *
 * @typedef {Object} StatsResponse
 * @property {number} totalItems
 * @property {number} totalPhotos
 * @property {Record<string, number>} categories
 *
 * @typedef {Object} ItemsQueryResponse
 * @property {ItemRecord[]} items
 * @property {number} total
 * @property {number} page
 * @property {number} limit
 * @property {number} totalPages
 * @property {boolean} hasMore
 * @property {number} queryMs
 *
 * @typedef {Object} PhotoPreview
 * @property {string} uid
 * @property {File} file
 * @property {string} url
 * @property {string} name
 * @property {number} size
 *
 * @typedef {Object} TouchDragState
 * @property {number} x
 * @property {number} y
 * @property {boolean} dragging
 *
 * @typedef {Error & { status?: number, data?: unknown }} ApiError
 */

const MAX_PHOTOS_PER_ITEM = 10;
const MAX_UPLOAD_MB = 50;
const PAGE_SIZE = 36;
const CLAIM_DELETE_DELAY_HOURS = 24;
const CATEGORIES = [
    "Electronics",
    "Keys & Cards",
    "Bags & Bottles",
    "Clothing",
    "Other",
];
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * @param {string} message
 * @param {number} status
 * @param {unknown} data
 * @returns {ApiError}
 */
function createApiError(message, status, data) {
    const err = /** @type {ApiError} */ (new Error(message));
    err.status = status;
    err.data = data;
    return err;
}

/**
 * @template [T=any]
 * @param {string} url
 * @param {RequestInit} [options]
 * @returns {Promise<T>}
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

function authHeaders(token, json = false) {
    const headers = {Authorization: `Bearer ${token}`};
    if (json) headers["Content-Type"] = "application/json";
    return headers;
}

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

function formatDate(iso) {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
    }).format(date);
}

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

function formatBytes(bytes) {
    if (bytes < 1024 * 1024) {
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * @param {string} tag
 * @param {Record<string, unknown>} [attrs]
 * @param {...(Node | string | null | undefined)} children
 * @returns {HTMLElement}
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
