import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

/**
 * Absolute path to the `public/` directory containing static client assets.
 */
const PUBLIC_DIR = join(import.meta.dir, "..", "..", "public");

/**
 * Raw contents of `public/scripts/theme.js`.
 */
const themeJs = readFileSync(join(PUBLIC_DIR, "scripts", "theme.js"), "utf8");

/**
 * Raw contents of `public/scripts/api.js`.
 */
const apiJs = readFileSync(join(PUBLIC_DIR, "scripts", "api.js"), "utf8");

/**
 * Raw contents of `public/scripts/carousel.js`.
 */
const carouselJs = readFileSync(join(PUBLIC_DIR, "scripts", "carousel.js"), "utf8");

/**
 * Raw contents of `public/scripts/uploader.js`.
 */
const uploaderJs = readFileSync(join(PUBLIC_DIR, "scripts", "uploader.js"), "utf8");

/**
 * Raw contents of `public/scripts/grid.js`.
 */
const gridJs = readFileSync(join(PUBLIC_DIR, "scripts", "grid.js"), "utf8");

/**
 * Raw contents of `public/scripts/detail.js`.
 */
const detailJs = readFileSync(join(PUBLIC_DIR, "scripts", "detail.js"), "utf8");

/**
 * Raw contents of `public/scripts/app.js`.
 */
const appJs = readFileSync(join(PUBLIC_DIR, "scripts", "app.js"), "utf8");

/**
 * Raw contents of `public/scripts/gallery.js`.
 */
const galleryJs = readFileSync(join(PUBLIC_DIR, "scripts", "gallery.js"), "utf8");

/**
 * Concatenated application scripts evaluated together inside the client harness.
 */
const clientScripts = [themeJs, apiJs, carouselJs, uploaderJs, gridJs, detailJs, appJs].join("\n");

/**
 * Creates an in-memory Web Storage mock (`getItem`, `setItem`, `removeItem`).
 *
 * @returns Storage-compatible mock object backed by a `Map`.
 */
function makeStorage() {
    const store = new Map<string, string>();
    return {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
    };
}

/**
 * Creates a lightweight DOM element stub supporting attributes, classes, events, and tree traversal.
 *
 * @param tag - Element tag name (or `"#fragment"` for a document fragment stub).
 * @returns Mutable DOM stub object.
 */
function makeStubEl(tag = "div") {
    const listeners = new Map<string, Array<(evt: any) => void>>();
    const classes = new Set<string>();
    const node: Record<string, any> = {
        tagName: tag.toUpperCase(),
        children: [] as any[],
        parentNode: null,
        style: {} as Record<string, string>,
        attrs: {} as Record<string, string>,
        options: [] as any[],
        hidden: false,
        disabled: false,
        value: "",
        textContent: "",
        href: "",
        src: "",
        alt: "",
        loading: "",
        offsetWidth: 100,
        offsetLeft: 0,
        scrollTop: 0,
        isConnected: true,
        dataset: {} as Record<string, string>,
        classList: {
            add: (...names: string[]) => names.forEach((n) => classes.add(n)),
            remove: (...names: string[]) => names.forEach((n) => classes.delete(n)),
            contains: (n: string) => classes.has(n),
            toggle: (n: string, force?: boolean) => {
                if (force === undefined) {
                    if (classes.has(n)) classes.delete(n);
                    else classes.add(n);
                } else if (force) {
                    classes.add(n);
                } else {
                    classes.delete(n);
                }
            },
        },
        set className(val: string) {
            classes.clear();
            val.split(/\s+/).filter(Boolean).forEach((n) => classes.add(n));
        },
        get className() {
            return [...classes].join(" ");
        },
        setAttribute: (k: string, v: string) => {
            node.attrs[k] = v;
            if (k === "value") node.value = v;
            if (k === "src") node.src = v;
        },
        getAttribute: (k: string) => node.attrs[k] ?? null,
        removeAttribute: (k: string) => delete node.attrs[k],
        addEventListener: (type: string, fn: (evt: any) => void) => {
            const list = listeners.get(type) ?? [];
            list.push(fn);
            listeners.set(type, list);
        },
        dispatch: (type: string, evt: any = {}) => {
            for (const fn of listeners.get(type) ?? []) fn(evt);
        },
        append: (...items: any[]) => {
            for (const item of items) {
                if (item?.tagName === "#FRAGMENT") {
                    node.append(...item.children);
                    continue;
                }
                item.parentNode = node;
                node.children.push(item);
                if (tag === "select" && item?.tagName === "OPTION") {
                    node.options.push(item);
                }
            }
        },
        appendChild: (item: any) => {
            node.append(item);
            return item;
        },
        insertBefore: (item: any, ref: any) => {
            if (item?.tagName === "#FRAGMENT") {
                for (const c of [...item.children]) node.insertBefore(c, ref);
                return item;
            }
            item.parentNode = node;
            const idx = ref ? node.children.indexOf(ref) : -1;
            if (idx === -1) node.children.push(item);
            else node.children.splice(idx, 0, item);
            return item;
        },
        remove: () => {
            const parent = node.parentNode;
            if (parent) {
                const idx = parent.children.indexOf(node);
                if (idx !== -1) parent.children.splice(idx, 1);
                if (tag === "select" && parent.options) {
                    const optIdx = parent.options.indexOf(node);
                    if (optIdx !== -1) parent.options.splice(optIdx, 1);
                }
                node.parentNode = null;
            }
        },
        replaceChildren: (...items: any[]) => {
            node.children = [];
            node.options = [];
            node.append(...items);
        },
        replaceWith: (next: any) => {
            if (!node.parentNode) return;
            node.parentNode.insertBefore(next, node);
            node.remove();
        },
        querySelectorAll: (selector: string) => {
            const cls = selector.startsWith(".") ? selector.slice(1) : null;
            const res: any[] = [];
            const walk = (cur: any) => {
                for (const c of cur.children) {
                    const match = cls ? c.classList.contains(cls) : c.tagName === selector.toUpperCase();
                    if (match) res.push(c);
                    walk(c);
                }
            };
            walk(node);
            return res;
        },
        querySelector: (selector: string) => node.querySelectorAll(selector)[0] ?? null,
        closest: () => null,
        focus: () => {
        },
        select: () => {
        },
        getAnimations: () => [],
        getBoundingClientRect: () => ({left: 0, top: 0, width: 200, height: 150, bottom: 150}),
    };
    return node;
}

/**
 * Instantiates the frontend application and exported helpers inside a mocked DOM and storage harness.
 *
 * @param mockFetch - Mocked `fetch` implementation used by API requests.
 * @param options - Optional overrides for reduced motion, URL location, and `IntersectionObserver`.
 * @returns Harness exposing the view-model `vm`, exported helper functions, and mocked browser objects.
 */
function createHarness(
    mockFetch: (url: string, init?: RequestInit) => Promise<Response>,
    options: {
        /** Simulate `prefers-reduced-motion: reduce`. */
        reducedMotion?: boolean;
        /** Initial `window.location.href` string. */
        href?: string;
        /** Initial `window.location.search` query string. */
        search?: string;
        /** Optional `IntersectionObserver` constructor mock. */
        intersectionObserver?: any;
    } = {},
) {
    const localStorage = makeStorage();
    const sessionStorage = makeStorage();
    const dataset: Record<string, string> = {};
    let seq = 0;

    const mockWindow: Record<string, any> = {
        innerHeight: 900,
        matchMedia: (query: string) => ({
            matches:
                Boolean(options.reducedMotion) && query.includes("prefers-reduced-motion"),
            addEventListener: () => {
            },
        }),
        localStorage,
        sessionStorage,
        location: {
            href: options.href ?? "http://localhost:3000/",
            search: options.search ?? "",
        },
        history: {
            replaceState: (_s: unknown, _t: string, nextUrl: string) => {
                const u = new URL(nextUrl);
                mockWindow.location.href = u.toString();
                mockWindow.location.search = u.search;
            },
        },
        ...(options.intersectionObserver
            ? {IntersectionObserver: options.intersectionObserver}
            : {}),
    };

    const mockDoc: Record<string, any> = {
        title: "Dolphin Drop",
        documentElement: {dataset},
        body: makeStubEl("body"),
        createElement: (tag: string) => makeStubEl(tag),
        createElementNS: (_ns: string, tag: string) => makeStubEl(tag),
        createDocumentFragment: () => makeStubEl("#fragment"),
        querySelector: () => null,
        getElementById: () => null,
    };

    /**
     * Mocked `URL` subclass returning deterministic `blob:edge-*` URLs.
     */
    const mockUrl = class extends URL {
        /**
         * Generates a mock object URL.
         *
         * @returns Mock `blob:` URL string.
         */
        static override createObjectURL(): string {
            return `blob:edge-${++seq}`;
        }

        /**
         * No-op revocation stub.
         */
        static override revokeObjectURL(): void {
        }
    };

    const factory = new Function(
        "window",
        "document",
        "localStorage",
        "sessionStorage",
        "fetch",
        "URL",
        "IntersectionObserver",
        `${clientScripts}; return { dolphinDrop, formatDate, formatDurationShort, formatBytes, populateCategorySelect, stepIndex, detectSwipeDirection, applyEdgeResistance, uploadFormData, cardSignature, prepareUploadFile };`,
    );

    const exported = factory(
        mockWindow,
        mockDoc,
        localStorage,
        sessionStorage,
        mockFetch,
        mockUrl,
        options.intersectionObserver,
    );
    const vm = exported.dolphinDrop();
    vm.$nextTick = (fn?: () => void) => fn?.();

    return {vm, exported, mockWindow, mockDoc, sessionStorage, localStorage};
}

describe("client edge cases, helpers, error paths, and gallery controls", () => {
    test("api.js formatters, select population, and carousel pure math helpers work on all edge inputs", () => {
        const {exported} = createHarness(async () => new Response("{}"));
        const {
            formatDate,
            formatDurationShort,
            formatBytes,
            populateCategorySelect,
            stepIndex,
            detectSwipeDirection,
            applyEdgeResistance,
            cardSignature,
        } = exported;

        // formatDate
        expect(formatDate("")).toBe("");
        expect(formatDate(null)).toBe("");
        expect(formatDate("not-a-date")).toBe("");
        expect(formatDate("2026-12-08T12:00:00.000Z").length).toBeGreaterThan(0);

        // formatDurationShort
        expect(formatDurationShort(0)).toBe("now");
        expect(formatDurationShort(-500)).toBe("now");
        expect(formatDurationShort(Number.NaN)).toBe("now");
        expect(formatDurationShort(30_000)).toBe("< 1m");
        expect(formatDurationShort(5 * 60_000)).toBe("5m");
        expect(formatDurationShort(2 * 3_600_000)).toBe("2h");
        expect(formatDurationShort(2 * 3_600_000 + 15 * 60_000)).toBe("2h 15m");
        expect(formatDurationShort(24 * 3_600_000)).toBe("1d");
        expect(formatDurationShort(27 * 3_600_000)).toBe("1d 3h");

        // formatBytes
        expect(formatBytes(100)).toBe("1 KB");
        expect(formatBytes(4096)).toBe("4 KB");
        expect(formatBytes(2.5 * 1024 * 1024)).toBe("2.5 MB");

        // populateCategorySelect preserves first option and previous selection when valid
        const select = makeStubEl("select");
        select.remove = (idx: number) => select.options.splice(idx, 1);
        const allOpt = makeStubEl("option");
        allOpt.value = "";
        select.appendChild(allOpt);
        populateCategorySelect(select, ["Alpha", "Beta"], true);
        expect(select.options.length).toBe(3);
        select.value = "Beta";
        populateCategorySelect(select, ["Alpha", "Beta", "Gamma"], true);
        expect(select.options.length).toBe(4);
        expect(select.value).toBe("Beta");
        populateCategorySelect(null, ["Alpha"]);

        // stepIndex / detectSwipeDirection / applyEdgeResistance
        expect(stepIndex(0, 0, 1)).toBe(0);
        expect(stepIndex(0, 3, -1)).toBe(2);
        expect(stepIndex(2, 3, 1)).toBe(0);
        expect(detectSwipeDirection(null, 100, 30)).toBe(0);
        expect(detectSwipeDirection(100, null, 30)).toBe(0);
        expect(detectSwipeDirection(100, 110, 30)).toBe(0);
        expect(detectSwipeDirection(150, 100, 30)).toBe(1);
        expect(detectSwipeDirection(100, 150, 30)).toBe(-1);
        expect(applyEdgeResistance(100, 0, 3)).toBe(32);
        expect(applyEdgeResistance(-100, 2, 3)).toBe(-32);
        expect(applyEdgeResistance(-100, 1, 3)).toBe(-100);

        // cardSignature reflects status and images changes
        const sigA = cardSignature({
            id: "1",
            title: "T",
            category: "C",
            location: "L",
            description: "D",
            status: "Unclaimed",
            claimed_at: null,
            images: ["a.jpg"],
            created_at: "2026-01-01",
        });
        const sigB = cardSignature({
            id: "1",
            title: "T",
            category: "C",
            location: "L",
            description: "D",
            status: "Claimed",
            claimed_at: "2026-01-02",
            images: ["a.jpg"],
            created_at: "2026-01-01",
        });
        expect(sigA).not.toBe(sigB);
    });

    test("gridMixin handles 0-photo cards, keyboard nav, reduced motion, AbortError, filters, and IntersectionObserver", async () => {
        let observedCallback: ((entries: Array<{ isIntersecting: boolean }>) => void) | null = null;

        /**
         * Mock `IntersectionObserver` capturing its callback for manual intersection triggers.
         */
        class MockIO {
            /**
             * Creates a mock observer and stores the callback in `observedCallback`.
             *
             * @param cb - Intersection observer callback.
             */
            constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
                observedCallback = cb;
            }

            /**
             * No-op `observe` stub.
             */
            observe(): void {
            }

            /**
             * No-op `disconnect` stub.
             */
            disconnect(): void {
            }
        }

        let callCount = 0;
        const {vm} = createHarness(
            async (_url, init) => {
                callCount += 1;
                if (callCount === 2) {
                    const err = new Error("Aborted");
                    err.name = "AbortError";
                    throw err;
                }
                if (callCount === 3 && init?.signal?.aborted) {
                    const err = new Error("Aborted");
                    err.name = "AbortError";
                    throw err;
                }
                return Response.json({
                    items:
                        callCount === 1
                            ? [
                                {
                                    id: "no-img",
                                    title: "Bare Key",
                                    category: "Other",
                                    location: "Quad",
                                    description: "Plain",
                                    status: "Claimed",
                                    claimed_at: "2026-12-01T00:00:00.000Z",
                                    images: [],
                                    created_at: "2026-12-01T00:00:00.000Z",
                                },
                                {
                                    id: "multi-img",
                                    title: "Laptop",
                                    category: "Electronics",
                                    location: "Lib",
                                    description: "Gray",
                                    status: "Unclaimed",
                                    claimed_at: null,
                                    images: ["1.jpg", "2.jpg", "3.jpg"],
                                    created_at: "2026-12-02T00:00:00.000Z",
                                },
                            ]
                            : [
                                {
                                    id: "page-2-item",
                                    title: "Scarf",
                                    category: "Clothing",
                                    location: "Hall",
                                    description: "Wool",
                                    status: "Unclaimed",
                                    claimed_at: null,
                                    images: ["3.jpg"],
                                    created_at: "2026-12-03T00:00:00.000Z",
                                },
                            ],
                    total: 3,
                    hasMore: callCount === 1,
                    queryMs: 0.8,
                });
            },
            {reducedMotion: true, intersectionObserver: MockIO},
        );

        const itemsGrid = makeStubEl("section");
        const gridStage = makeStubEl("div");
        const scrollSentinel = makeStubEl("div");
        vm.dom = {
            skeletonGrid: makeStubEl("section"),
            gridStage,
            emptyState: makeStubEl("section"),
            emptySearchIcon: makeStubEl("svg"),
            emptyBoxIcon: makeStubEl("svg"),
            emptyTitle: makeStubEl("h2"),
            emptyBody: makeStubEl("p"),
            emptyClearBtn: makeStubEl("button"),
            itemsGrid,
            loadingLabel: makeStubEl("span"),
            statsCounts: makeStubEl("span"),
            shownCount: makeStubEl("strong"),
            totalCount: makeStubEl("strong"),
            queryMsPill: makeStubEl("span"),
            totalPhotosPill: makeStubEl("span"),
            resetFiltersBtn: makeStubEl("button"),
            loadMoreWrap: makeStubEl("div"),
            scrollSentinel,
            loadMoreBtn: makeStubEl("button"),
            searchInput: makeStubEl("input"),
            searchClearBtn: makeStubEl("button"),
            categoryFilter: makeStubEl("select"),
            statusFilter: makeStubEl("select"),
            sortSelect: makeStubEl("select"),
        };

        await vm.fetchItems(true);
        expect(itemsGrid.children.length).toBe(2);
        const noImgCard = vm.cardEls.get("no-img");
        const multiCard = vm.cardEls.get("multi-img");
        expect(noImgCard.classList.contains("is-claimed")).toBe(true);
        expect(noImgCard.querySelector(".carousel-empty")).not.toBeNull();
        expect(multiCard.querySelector(".carousel-controls")).not.toBeNull();
        const slideImgs = multiCard.querySelectorAll("img");
        expect(slideImgs[0].src).toBe("/thumbs/1.jpg");
        expect(slideImgs[1].src).toBe("/thumbs/2.jpg");
        expect(slideImgs[2].src).toBe("");
        expect(slideImgs[2].attrs["data-src"]).toBe("/thumbs/3.jpg");

        // Card keyboard navigation cycles images on ArrowRight / ArrowLeft and hydrates deferred slides
        multiCard.dispatch("keydown", {
            key: "ArrowRight",
            preventDefault: () => {
            },
        });
        expect(vm.cardIndex(vm.items[1])).toBe(1);
        expect(slideImgs[2].src).toBe("/thumbs/3.jpg");
        multiCard.dispatch("keydown", {
            key: "ArrowLeft",
            preventDefault: () => {
            },
        });
        expect(vm.cardIndex(vm.items[1])).toBe(0);
        // Nested button keydown is ignored
        multiCard.dispatch("keydown", {
            key: "Enter",
            target: {closest: () => ({tagName: "BUTTON"})},
            preventDefault: () => {
                throw new Error("should not preventDefault");
            },
        });

        // Touch drag suppression blocks accidental click immediately after swipe
        vm.onCardTouchStart("multi-img", {changedTouches: [{clientX: 200, clientY: 50}]});
        vm.onCardTouchMove(vm.items[1], {changedTouches: [{clientX: 150, clientY: 50}]});
        vm.onCardTouchCancel(vm.items[1]);
        expect(vm.touchStarts["multi-img"]).toBeUndefined();

        // AbortError leaves fetchError empty
        await vm.fetchItems(true);
        expect(vm.fetchError).toBe("");

        // Setup infinite scroll and trigger intersection -> loads page 2
        vm.hasMore = true;
        vm.loading = false;
        vm.loadingMore = false;
        vm.setupInfiniteScroll();
        expect(observedCallback).not.toBeNull();
        observedCallback!([{isIntersecting: true}]);
        await new Promise((r) => setTimeout(r, 10));
        expect(vm.items.some((x: { id: string }) => x.id === "page-2-item")).toBe(true);

        // clearSearch and resetFilters update state and inputs
        vm.search = "Laptop";
        vm.category = "Electronics";
        vm.status = "Unclaimed";
        vm.sort = "oldest";
        vm.clearSearch(true);
        expect(vm.search).toBe("");
        vm.resetFilters();
        expect(vm.category).toBe("");
        expect(vm.status).toBe("");
        expect(vm.sort).toBe("newest");
    });

    test("detailMixin handles deep-link fallback, execCommand copy, edit Escape priority, and photo index adjustment", async () => {
        const item = {
            id: "d-1",
            title: "Watch",
            category: "Other",
            location: "Gym",
            description: "Silver",
            status: "Unclaimed",
            claimed_at: null,
            images: ["a.jpg", "b.jpg", "c.jpg"],
            created_at: "2026-12-01T00:00:00.000Z",
        };
        let failFetchItem = false;
        const {vm, mockWindow, mockDoc} = createHarness(
            async (url, init) => {
                if (url === "/api/items/missing-dl") {
                    return Response.json({error: "Not found"}, {status: 404});
                }
                if (url === "/api/items/d-1" && (!init?.method || init.method === "GET")) {
                    if (failFetchItem) return Response.json({error: "Err"}, {status: 500});
                    return Response.json(item);
                }
                if (url.startsWith("/api/items/d-1/photos/") && init?.method === "DELETE") {
                    const name = decodeURIComponent(url.split("/").pop()!);
                    item.images = item.images.filter((x) => x !== name);
                    return Response.json(item);
                }
                if (url === "/api/items/d-1" && init?.method === "DELETE") {
                    return Response.json({error: "Delete failed"}, {status: 409});
                }
                return Response.json({totalItems: 1, totalPhotos: 3, categories: {}});
            },
            {href: "http://localhost:3000/?item=missing-dl", search: "?item=missing-dl"},
        );

        // Deep link to missing item clears ?item= from URL
        await vm.openDeepLinkedItem();
        expect(mockWindow.location.search).toBe("");

        // Deep link to valid server item opens modal
        mockWindow.location.href = "http://localhost:3000/?item=d-1";
        mockWindow.location.search = "?item=d-1";
        vm.dom = {
            detailOverlay: makeStubEl("div"),
            detailSheet: makeStubEl("div"),
            detailCategory: makeStubEl("span"),
            detailStatusBadge: makeStubEl("span"),
            detailDate: makeStubEl("span"),
            detailTitle: makeStubEl("h2"),
            detailLocation: makeStubEl("strong"),
            detailDescription: makeStubEl("p"),
            detailCarousel: makeStubEl("div"),
            detailPrevBtn: makeStubEl("button"),
            detailNextBtn: makeStubEl("button"),
            detailCounter: makeStubEl("span"),
            detailThumbs: makeStubEl("div"),
            detailTrack: makeStubEl("div"),
            detailAppendWrap: makeStubEl("div"),
            detailAppendLabel: makeStubEl("label"),
            detailSlotsLeft: makeStubEl("span"),
            detailAppendInput: makeStubEl("input"),
            detailAppendStatus: makeStubEl("span"),
            detailFullLink: makeStubEl("a"),
            detailContent: makeStubEl("div"),
            detailEditForm: makeStubEl("form"),
            detailEditTitle: makeStubEl("input"),
            detailEditCategory: makeStubEl("select"),
            detailEditLocation: makeStubEl("input"),
            detailEditDescription: makeStubEl("textarea"),
            detailAdminBar: makeStubEl("div"),
            detailEditBtn: makeStubEl("button"),
            detailEditSaveBtn: makeStubEl("button"),
            detailClaimBtn: makeStubEl("button"),
            detailDeleteArea: makeStubEl("div"),
            detailDeleteBtn: makeStubEl("button"),
            detailDeleteConfirm: makeStubEl("div"),
            detailDeleteConfirmBtn: makeStubEl("button"),
            detailDeleteCancelBtn: makeStubEl("button"),
            detailCopyLinkBtn: makeStubEl("button"),
            detailCopyLinkLabel: makeStubEl("span"),
            detailError: makeStubEl("p"),
            createOverlay: makeStubEl("div"),
            loginOverlay: makeStubEl("div"),
        };
        await vm.openDeepLinkedItem();
        expect(vm.modalOpen).toBe(true);
        expect(vm.selectedItem.id).toBe("d-1");

        // Legacy execCommand("copy") fallback works when navigator.clipboard is absent
        const prevNav = (globalThis as { navigator?: unknown }).navigator;
        let execCmdCalled = "";
        (globalThis as { navigator?: unknown }).navigator = {};
        mockDoc.execCommand = (cmd: string) => {
            execCmdCalled = cmd;
            return true;
        };
        try {
            await vm.copySelectedItemLink();
            expect(execCmdCalled).toBe("copy");
            expect(vm.dom.detailCopyLinkLabel.textContent).toBe("Copied");
        } finally {
            (globalThis as { navigator?: unknown }).navigator = prevNav;
        }

        // Remove photo before active modalIndex decrements modalIndex cleanly
        vm.token = "tok";
        vm.modalIndex = 2;
        await vm.removePhotoFromSelected("a.jpg");
        expect(vm.modalIndex).toBe(1);
        await vm.removePhotoFromSelected("c.jpg");
        expect(vm.modalIndex).toBe(0);

        // Escape priority: editing -> cancels edit; confirmingDelete -> cancels confirm; else closes modal
        vm.openItemEdit();
        expect(vm.isEditingItem).toBe(true);
        vm.handleKeydown({key: "Escape"});
        expect(vm.isEditingItem).toBe(false);
        expect(vm.modalOpen).toBe(true);

        vm.selectedItem.status = "Claimed";
        vm.selectedItem.claimed_at = "2020-01-01T00:00:00.000Z";
        vm.beginDeleteConfirm();
        expect(vm.confirmingDelete).toBe(true);
        vm.handleKeydown({key: "Escape"});
        expect(vm.confirmingDelete).toBe(false);
        expect(vm.modalOpen).toBe(true);

        // removeItem error resets confirmingDelete and surfaces error
        vm.beginDeleteConfirm();
        await vm.removeItem("d-1");
        expect(vm.confirmingDelete).toBe(false);
        expect(vm.errorMsg).toBe("Delete failed");

        // getDeleteAvailability with invalid claimed_at allows delete immediately
        expect(
            vm.getDeleteAvailability({status: "Claimed", claimed_at: "not-a-date"})
                .canDelete,
        ).toBe(true);
    });

    test("login/logout/create dialogs, uploadFormData failure/abort, and 401 session expiration work", async () => {
        let loginFails = true;
        let logoutCalled = false;
        const {vm, sessionStorage, exported} = createHarness(async (url) => {
            if (url === "/api/login") {
                if (loginFails) {
                    return Response.json({error: "Bad password"}, {status: 401});
                }
                return Response.json({token: "fresh-tok"});
            }
            if (url === "/api/logout") {
                logoutCalled = true;
                return new Response(null, {status: 204});
            }
            return Response.json({});
        });

        const passEl = makeStubEl("input");
        const createTitleEl = makeStubEl("input");
        vm.dom = {
            loginOverlay: makeStubEl("div"),
            loginSheet: makeStubEl("div"),
            loginOpenBtn: makeStubEl("button"),
            loginPass: passEl,
            loginError: makeStubEl("p"),
            createOverlay: makeStubEl("div"),
            createSheet: makeStubEl("div"),
            createOpenBtn: makeStubEl("button"),
            createTitle: createTitleEl,
            createCategory: makeStubEl("select"),
            createLocation: makeStubEl("input"),
            createDescription: makeStubEl("textarea"),
            createForm: {
                reset: () => {
                }
            },
            createError: makeStubEl("p"),
            createCancelBtn: makeStubEl("button"),
            createSubmitBtn: makeStubEl("button"),
            adminActions: makeStubEl("div"),
            toolbar: makeStubEl("div"),
            themeSwitcher: makeStubEl("div"),
            themeSelect: makeStubEl("select"),
            logoutBtn: makeStubEl("button"),
            clearPhotosBtn: makeStubEl("button"),
            dropzoneSub: makeStubEl("div"),
            previewGrid: makeStubEl("div"),
            dropzone: makeStubEl("div"),
            uploadProgressWrap: makeStubEl("div"),
            uploadProgressBar: makeStubEl("progress"),
            uploadProgressLabel: makeStubEl("span"),
            detailOverlay: makeStubEl("div"),
        };

        // Failed login sets error and stays open
        vm.openAdminLogin();
        expect(vm.showLogin).toBe(true);
        await vm.login();
        expect(vm.errorMsg).toBe("Bad password");
        expect(vm.token).toBe("");

        // Successful login saves token and closes modal
        loginFails = false;
        vm.password = "good";
        await vm.login();
        expect(vm.token).toBe("fresh-tok");
        expect(sessionStorage.getItem("dd_token")).toBe("fresh-tok");
        expect(vm.showLogin).toBe(false);

        // Escape in create modal is blocked while isSubmitting=true, allowed when false
        vm.openCreateModal();
        expect(vm.showCreate).toBe(true);
        vm.isSubmitting = true;
        vm.handleKeydown({key: "Escape"});
        expect(vm.showCreate).toBe(true);
        vm.isSubmitting = false;
        vm.handleKeydown({key: "Escape"});
        expect(vm.showCreate).toBe(false);

        // Logout clears token and calls /api/logout
        await vm.logout();
        expect(vm.token).toBe("");
        expect(sessionStorage.getItem("dd_token")).toBeNull();
        expect(logoutCalled).toBe(true);

        // uploadFormData handles network error, abort, and HTTP error responses
        const prevXhr = (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest;
        /**
         * Builds a mock `XMLHttpRequest` class configured to trigger an error, abort, or HTTP 401 load event.
         *
         * @param mode - Failure mode simulated when `send()` is invoked.
         * @returns Mock `XMLHttpRequest` constructor.
         */
        const makeFailXhrClass = (mode: "error" | "abort" | "http401") =>
            /**
             * Mock `XMLHttpRequest` simulating failed or aborted uploads.
             */
            class {
                /** Registered lifecycle event listeners. */
                listeners = new Map<string, () => void>();
                /** Mock upload target. */
                upload = {
                    addEventListener: () => {
                    },
                };
                /** Mock HTTP status code. */
                status = 401;
                /** Mock JSON error payload. */
                responseText = JSON.stringify({error: "Unauthorized"});

                /**
                 * No-op `open` stub.
                 */
                open(): void {
                }

                /**
                 * No-op `setRequestHeader` stub.
                 */
                setRequestHeader(): void {
                }

                /**
                 * Registers a request event listener.
                 *
                 * @param type - Event name.
                 * @param fn - Event callback.
                 */
                addEventListener(type: string, fn: () => void): void {
                    this.listeners.set(type, fn);
                }

                /**
                 * Dispatches the configured failure event.
                 */
                send(): void {
                    this.listeners.get(mode === "http401" ? "load" : mode)?.();
                }
            };
        try {
            (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest =
                makeFailXhrClass("error");
            let netErr: unknown;
            try {
                await exported.uploadFormData("/api/items", new FormData(), "t", () => {
                });
            } catch (err) {
                netErr = err;
            }
            expect((netErr as Error)?.message).toContain("Network error");

            (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest =
                makeFailXhrClass("abort");
            let abortErr: unknown;
            try {
                await exported.uploadFormData("/api/items", new FormData(), "t", () => {
                });
            } catch (err) {
                abortErr = err;
            }
            expect((abortErr as Error)?.message).toContain("Upload aborted");

            (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest =
                makeFailXhrClass("http401");
            vm.token = "expired";
            await vm.createItem();
            expect(vm.token).toBe("");
            expect(vm.errorMsg).toContain("Session expired");
        } finally {
            (globalThis as { XMLHttpRequest?: unknown }).XMLHttpRequest = prevXhr;
        }
    });

    test("gallery.js handles photo clamping, Arrow/Home/End keys, error states, and closeTab fallback", async () => {
        const storage = makeStorage();
        storage.setItem("dd_theme", "dark");
        const listeners = new Map<string, Array<(evt: any) => void>>();
        let assignedUrl = "";
        let backCalled = 0;

        const els = new Map<string, any>();
        for (const id of [
            "gallery-error",
            "gallery-error-msg",
            "gallery-viewer",
            "gallery-stage",
            "gallery-back-btn",
            "gallery-track",
            "gallery-prev-btn",
            "gallery-next-btn",
            "gallery-dots",
        ]) {
            const el = makeStubEl("div");
            el.addEventListener = (type: string, fn: (evt: any) => void) => {
                const list = listeners.get(`${id}:${type}`) ?? [];
                list.push(fn);
                listeners.set(`${id}:${type}`, list);
            };
            els.set(id, el);
        }

        const mockWin: Record<string, any> = {
            closed: false,
            close: () => {
            },
            history: {
                length: 1,
                replaceState: () => {
                },
                back: () => {
                    backCalled += 1;
                },
            },
            location: {
                href: "http://localhost:3000/gallery?item=g-2&photo=999",
                search: "?item=g-2&photo=999",
                assign: (u: string) => {
                    assignedUrl = u;
                },
            },
            matchMedia: () => ({
                matches: false,
                addEventListener: () => {
                },
            }),
            addEventListener: (type: string, fn: (evt: any) => void) => {
                const list = listeners.get(`win:${type}`) ?? [];
                list.push(fn);
                listeners.set(`win:${type}`, list);
            },
            localStorage: storage,
        };
        const mockDoc: Record<string, any> = {
            title: "Dolphin Drop",
            documentElement: {dataset: {}},
            getElementById: (id: string) => els.get(id) ?? null,
            createElement: (tag: string) => makeStubEl(tag),
            createDocumentFragment: () => makeStubEl("#fragment"),
        };

        let mockMode: "ok" | "no-photos" | "not-found" = "ok";
        const factory = new Function(
            "window",
            "document",
            "localStorage",
            "fetch",
            `${themeJs}; ${apiJs}; ${carouselJs}; ${galleryJs}; return galleryViewer;`,
        );
        const makeViewer = () =>
            factory(mockWin, mockDoc, storage, async (url: string) => {
                if (url === "/api/config") return Response.json({appName: "Dolphin Drop"});
                if (mockMode === "not-found") return Response.json({error: "404"}, {status: 404});
                if (mockMode === "no-photos") {
                    return Response.json({id: "g-2", title: "Empty", images: []});
                }
                return Response.json({
                    id: "g-2",
                    title: "Backpack",
                    images: ["1.jpg", "2.jpg", "3.jpg"],
                });
            })();

        // 1. Clamps out-of-range photo index to maxIdx (2) and responds to Home/End/Arrow keys
        const v1 = makeViewer();
        await v1.init();
        expect(mockDoc.documentElement.dataset.theme).toBe("dark");
        expect(v1.index).toBe(2);

        listeners.get("win:keydown")?.forEach((fn) =>
            fn({
                key: "Home",
                preventDefault: () => {
                },
            }),
        );
        expect(v1.index).toBe(0);
        listeners.get("win:keydown")?.forEach((fn) =>
            fn({
                key: "End",
                preventDefault: () => {
                },
            }),
        );
        expect(v1.index).toBe(2);
        listeners.get("win:keydown")?.forEach((fn) => fn({key: "ArrowLeft"}));
        expect(v1.index).toBe(1);
        listeners.get("win:keydown")?.forEach((fn) => fn({key: "ArrowRight"}));
        expect(v1.index).toBe(2);

        // closeTab falls back to location.assign when history.length === 1 and !window.closed
        v1.closeTab();
        await new Promise((r) => setTimeout(r, 110));
        expect(assignedUrl).toBe("/?item=g-2");

        // When history.length > 1, closeTab calls history.back()
        mockWin.history.length = 3;
        v1.closeTab();
        await new Promise((r) => setTimeout(r, 110));
        expect(backCalled).toBe(1);

        // 2. Listing with 0 photos shows error state
        mockMode = "no-photos";
        const v2 = makeViewer();
        await v2.init();
        expect(els.get("gallery-error").hidden).toBe(false);
        expect(els.get("gallery-error-msg").textContent).toContain("does not have any photos");

        // 3. Missing listing shows not-found error state
        mockMode = "not-found";
        const v3 = makeViewer();
        await v3.init();
        expect(els.get("gallery-error").hidden).toBe(false);
        expect(els.get("gallery-error-msg").textContent).toContain("could not be found");
    });

    test("applyPublicConfig syncs maxImageDim and brandLogoUrl and prepareUploadFile uses custom maxDim", async () => {
        const {vm, exported} = createHarness(async () => new Response("{}"));
        const brandLogo = makeStubEl("img");
        vm.dom = {
            brandLogo,
            clearPhotosBtn: makeStubEl("button"),
            dropzoneSub: makeStubEl("div"),
            previewGrid: makeStubEl("div"),
        };

        vm.applyPublicConfig({
            campusName: "Test University",
            brandLogoUrl: "/images/test-crest.svg",
            maxImageDim: 3600,
        });
        expect(vm.maxImageDim).toBe(3600);
        expect(brandLogo.alt).toBe("Test University");
        expect(brandLogo.getAttribute("src")).toBe("/images/test-crest.svg");

        const drawnSizes: Array<{ width: number; height: number }> = [];
        const prevCreateImageBitmap = (globalThis as Record<string, unknown>).createImageBitmap;
        const prevOffscreenCanvas = (globalThis as Record<string, unknown>).OffscreenCanvas;
        try {
            (globalThis as Record<string, unknown>).createImageBitmap = async () => ({
                width: 4000,
                height: 2000,
                close: () => {
                },
            });
            (globalThis as Record<string, unknown>).OffscreenCanvas = class {
                width: number;
                height: number;

                constructor(w: number, h: number) {
                    this.width = w;
                    this.height = h;
                    drawnSizes.push({width: w, height: h});
                }

                getContext() {
                    return {
                        drawImage: () => {
                        },
                    };
                }

                async convertToBlob() {
                    return new Blob([new Uint8Array(100)], {type: "image/jpeg"});
                }
            };

            const bigMockFile = new File([new Uint8Array(2 * 1024 * 1024)], "big.png", {
                type: "image/png",
            });
            const resized = await exported.prepareUploadFile(bigMockFile, 3200);
            expect(drawnSizes).toEqual([{width: 3200, height: 1600}]);
            expect(resized.name).toBe("big.jpg");
        } finally {
            (globalThis as Record<string, unknown>).createImageBitmap = prevCreateImageBitmap;
            (globalThis as Record<string, unknown>).OffscreenCanvas = prevOffscreenCanvas;
        }
    });

    test("supports photo reordering, URL filter sync, popstate navigation, cursor loadMore, and custom default categories", async () => {
        const patchBodies: Array<Record<string, unknown>> = [];
        const fetchedUrls: string[] = [];
        const pushCalls: string[] = [];

        const itemA = {
            id: "nav-1",
            title: "Blue Scarf",
            category: "Apparel",
            location: "Hall",
            description: "Wool scarf",
            status: "Unclaimed",
            claimed_at: null,
            images: ["a.jpg", "b.jpg", "c.jpg"],
            created_at: "2026-12-01T10:00:00.000Z",
        };

        const {vm, mockWindow} = createHarness(
            async (url: string, init?: RequestInit) => {
                fetchedUrls.push(url);
                if (url === "/api/items/nav-1" && init?.method === "PATCH") {
                    const parsed = JSON.parse(String(init.body)) as Record<string, unknown>;
                    patchBodies.push(parsed);
                    return Response.json({...itemA, images: parsed.images});
                }
                if (url === "/api/items/nav-1") {
                    return Response.json(itemA);
                }
                return Response.json({
                    items: [itemA],
                    total: 2,
                    page: 1,
                    limit: 36,
                    totalPages: 2,
                    hasMore: true,
                    nextCursor: "cur-abc",
                    queryMs: 0.4,
                });
            },
            {
                reducedMotion: true,
                href: "http://localhost:3000/?q=scarf&category=Apparel&status=Unclaimed&sort=relevance",
                search: "?q=scarf&category=Apparel&status=Unclaimed&sort=relevance",
            },
        );

        mockWindow.history.pushState = (_s: unknown, _t: string, nextUrl: string) => {
            const u = new URL(nextUrl);
            mockWindow.location.href = u.toString();
            mockWindow.location.search = u.search;
            pushCalls.push(u.search);
        };

        // 1. Custom categories update draft.category when "Electronics" is absent
        vm.applyPublicConfig({categories: ["Apparel", "Misc"]});
        expect(vm.draft.category).toBe("Apparel");

        // 2. readFiltersFromUrl populates search/category/status/sort and preserves them in URL
        expect(vm.readFiltersFromUrl()).toBe(true);
        expect(vm.search).toBe("scarf");
        expect(vm.category).toBe("Apparel");
        expect(vm.status).toBe("Unclaimed");
        expect(vm.sort).toBe("relevance");

        await vm.fetchItems(true);
        expect(vm.nextCursor).toBe("cur-abc");
        await vm.loadMore();
        expect(fetchedUrls.some((u) => u.includes("cursor=cur-abc"))).toBe(true);

        // 3. openItem pushes ?item=nav-1 while preserving filter params; popstate closes/reopens modal
        vm.openItem(itemA);
        expect(vm.modalOpen).toBe(true);
        expect(pushCalls[0]).toContain("item=nav-1");
        expect(pushCalls[0]).toContain("q=scarf");
        expect(pushCalls[0]).toContain("sort=relevance");

        // Simulate browser Back removing ?item=
        mockWindow.location.href = "http://localhost:3000/?q=scarf&category=Apparel&status=Unclaimed&sort=relevance";
        mockWindow.location.search = "?q=scarf&category=Apparel&status=Unclaimed&sort=relevance";
        await vm.handlePopState();
        expect(vm.modalOpen).toBe(false);

        // Simulate browser Forward restoring ?item=nav-1
        mockWindow.location.href = "http://localhost:3000/?q=scarf&category=Apparel&status=Unclaimed&sort=relevance&item=nav-1";
        mockWindow.location.search = "?q=scarf&category=Apparel&status=Unclaimed&sort=relevance&item=nav-1";
        await vm.handlePopState();
        expect(vm.modalOpen).toBe(true);
        expect(vm.selectedItem?.id).toBe("nav-1");

        // 4. moveSelectedPhoto reorders images via PATCH and keeps modalIndex tracking active photo
        vm.token = "admin-tok";
        vm.modalIndex = 1; // "b.jpg"
        await vm.moveSelectedPhoto(1, -1); // Move "b.jpg" from index 1 -> 0
        expect(patchBodies[0]).toEqual({images: ["b.jpg", "a.jpg", "c.jpg"]});
        expect(vm.selectedItem.images).toEqual(["b.jpg", "a.jpg", "c.jpg"]);
        expect(vm.modalIndex).toBe(0);

        // Out-of-bounds moveSelectedPhoto is a no-op
        await vm.moveSelectedPhoto(0, -1);
        await vm.moveSelectedPhoto(2, 1);
        expect(patchBodies.length).toBe(1);

        // Detail modal thumbnail strip renders move-left/right buttons when authenticated with >1 photo
        vm.dom = {
            skeletonGrid: makeStubEl("section"),
            gridStage: makeStubEl("div"),
            emptyState: makeStubEl("section"),
            emptySearchIcon: makeStubEl("svg"),
            emptyBoxIcon: makeStubEl("svg"),
            emptyTitle: makeStubEl("h2"),
            emptyBody: makeStubEl("p"),
            emptyClearBtn: makeStubEl("button"),
            itemsGrid: makeStubEl("section"),
            loadingLabel: makeStubEl("span"),
            statsCounts: makeStubEl("span"),
            shownCount: makeStubEl("strong"),
            totalCount: makeStubEl("strong"),
            queryMsPill: makeStubEl("span"),
            totalPhotosPill: makeStubEl("span"),
            resetFiltersBtn: makeStubEl("button"),
            loadMoreWrap: makeStubEl("div"),
            loadMoreBtn: makeStubEl("button"),
            searchInput: makeStubEl("input"),
            searchClearBtn: makeStubEl("button"),
            categoryFilter: makeStubEl("select"),
            statusFilter: makeStubEl("select"),
            sortSelect: makeStubEl("select"),
            detailOverlay: makeStubEl("div"),
            detailSheet: makeStubEl("div"),
            detailCategory: makeStubEl("span"),
            detailStatusBadge: makeStubEl("span"),
            detailDate: makeStubEl("span"),
            detailTitle: makeStubEl("h2"),
            detailLocation: makeStubEl("strong"),
            detailDescription: makeStubEl("p"),
            detailCarousel: makeStubEl("div"),
            detailPrevBtn: makeStubEl("button"),
            detailNextBtn: makeStubEl("button"),
            detailCounter: makeStubEl("span"),
            detailThumbs: makeStubEl("div"),
            detailTrack: makeStubEl("div"),
            detailAppendWrap: makeStubEl("div"),
            detailAppendLabel: makeStubEl("label"),
            detailSlotsLeft: makeStubEl("span"),
            detailAppendInput: makeStubEl("input"),
            detailAppendProgressWrap: makeStubEl("div"),
            detailAppendProgressBar: makeStubEl("progress"),
            detailAppendStatus: makeStubEl("span"),
            detailFullLink: makeStubEl("a"),
            detailContent: makeStubEl("div"),
            detailEditForm: makeStubEl("form"),
            detailEditTitle: makeStubEl("input"),
            detailEditCategory: makeStubEl("select"),
            detailEditLocation: makeStubEl("input"),
            detailEditDescription: makeStubEl("textarea"),
            detailAdminBar: makeStubEl("div"),
            detailEditBtn: makeStubEl("button"),
            detailEditSaveBtn: makeStubEl("button"),
            detailClaimBtn: makeStubEl("button"),
            detailDeleteArea: makeStubEl("div"),
            detailDeleteBtn: makeStubEl("button"),
            detailDeleteConfirm: makeStubEl("div"),
            detailDeleteConfirmBtn: makeStubEl("button"),
            detailDeleteCancelBtn: makeStubEl("button"),
            detailCopyLinkBtn: makeStubEl("button"),
            detailCopyLinkLabel: makeStubEl("span"),
            detailError: makeStubEl("p"),
            createOverlay: makeStubEl("div"),
            loginOverlay: makeStubEl("div"),
        };
        vm.renderedModalImagesKey = "";
        vm.renderDetailModal();
        const moveBtns = vm.dom.detailThumbs.querySelectorAll(".modal-thumb-move");
        expect(moveBtns.length).toBe(6);
        expect(moveBtns[0].disabled).toBe(true);
        expect(moveBtns[5].disabled).toBe(true);

        // popstate with changed filter params triggers a fresh fetch
        mockWindow.location.href = "http://localhost:3000/?q=keys&status=Claimed";
        mockWindow.location.search = "?q=keys&status=Claimed";
        await vm.handlePopState();
        expect(vm.search).toBe("keys");
        expect(vm.status).toBe("Claimed");
        expect(vm.sort).toBe("newest");
        expect(vm.modalOpen).toBe(false);
    });
});
