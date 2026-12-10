import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

/**
 * Absolute path to the `public/` directory containing static client assets.
 */
const PUBLIC_DIR = join(import.meta.dir, "..", "..", "public");

/**
 * Raw contents of `public/index.html`.
 */
const html = readFileSync(join(PUBLIC_DIR, "index.html"), "utf8");

/**
 * Raw contents of `public/gallery.html`.
 */
const galleryHtml = readFileSync(join(PUBLIC_DIR, "gallery.html"), "utf8");

/**
 * Raw contents of `public/styles/tokens.css`.
 */
const tokensCss = readFileSync(join(PUBLIC_DIR, "styles", "tokens.css"), "utf8");

/**
 * Raw contents of `public/styles/cards.css`.
 */
const cardsCss = readFileSync(join(PUBLIC_DIR, "styles", "cards.css"), "utf8");

/**
 * Raw contents of `public/styles/modals.css`.
 */
const modalsCss = readFileSync(join(PUBLIC_DIR, "styles", "modals.css"), "utf8");

/**
 * Raw contents of `public/styles/gallery.css`.
 */
const galleryCss = readFileSync(join(PUBLIC_DIR, "styles", "gallery.css"), "utf8");

/**
 * Combined client CSS stylesheets inspected by static style assertions.
 */
const css = [
    tokensCss,
    readFileSync(join(PUBLIC_DIR, "styles", "layout.css"), "utf8"),
    cardsCss,
    modalsCss,
    galleryCss,
].join("\n");

/**
 * Raw contents of `public/scripts/theme.js`.
 */
const themeJs = readFileSync(join(PUBLIC_DIR, "scripts", "theme.js"), "utf8");

/**
 * Raw contents of `public/scripts/app.js`.
 */
const appJs = readFileSync(join(PUBLIC_DIR, "scripts", "app.js"), "utf8");

/**
 * Concatenated client scripts evaluated inside the unit-test sandbox.
 */
const clientScripts = [
    themeJs,
    readFileSync(join(PUBLIC_DIR, "scripts", "api.js"), "utf8"),
    readFileSync(join(PUBLIC_DIR, "scripts", "carousel.js"), "utf8"),
    readFileSync(join(PUBLIC_DIR, "scripts", "uploader.js"), "utf8"),
    readFileSync(join(PUBLIC_DIR, "scripts", "grid.js"), "utf8"),
    readFileSync(join(PUBLIC_DIR, "scripts", "detail.js"), "utf8"),
    appJs,
].join("\n");

/**
 * Creates an in-memory Web Storage mock (`getItem`, `setItem`, `removeItem`).
 *
 * @returns Storage-compatible mock object backed by a `Map`.
 */
function createStorage() {
    const store = new Map<string, string>();
    return {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
    };
}

/**
 * Instantiates the frontend `dolphinDrop` state object inside a mocked browser environment.
 *
 * @param mockFetch - Mocked `fetch` implementation used by client API calls.
 * @returns Test harness containing the view-model instance and mocked browser globals.
 */
function loadClientApp(
    mockFetch: (url: string, init?: RequestInit) => Promise<Response>,
) {
    const localStorage = createStorage();
    const sessionStorage = createStorage();
    const dataset: Record<string, string> = {};
    const revokedUrls: string[] = [];
    let urlSeq = 0;

    const mockWindow: Record<string, any> = {
        matchMedia: () => ({
            matches: false,
        }),
        localStorage,
        sessionStorage,
    };

    const mockDoc: {
        title: string;
        documentElement: { dataset: Record<string, string>; classList?: unknown };
        querySelector: () => unknown;
    } = {
        title: "Dolphin Drop",
        documentElement: {dataset},
        querySelector: () => null,
    };

    /**
     * Mocked `URL` subclass tracking generated and revoked `blob:` object URLs.
     */
    const mockUrl = class extends URL {
        /**
         * Generates a deterministic mock object URL.
         *
         * @returns Mock `blob:` URL string.
         */
        static override createObjectURL(): string {
            return `blob:mock-${++urlSeq}`;
        }

        /**
         * Records a revoked object URL in `revokedUrls`.
         *
         * @param u - Object URL to revoke.
         */
        static override revokeObjectURL(u: string): void {
            revokedUrls.push(u);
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
        `${clientScripts}; return dolphinDrop;`,
    ) as (
        w: unknown,
        d: unknown,
        ls: unknown,
        ss: unknown,
        f: unknown,
        u: unknown,
        io: unknown,
    ) => () => Record<string, any>;

    const createApp = factory(
        mockWindow,
        mockDoc,
        localStorage,
        sessionStorage,
        mockFetch,
        mockUrl,
        undefined,
    );
    const vm = createApp();
    vm.$refs = {};
    vm.$nextTick = (fn?: () => void) => {
        if (fn) fn();
    };

    return {vm, mockWindow, mockDoc, dataset, localStorage, sessionStorage, revokedUrls};
}

describe("client HTML, CSS, vanilla JS, animations, and state logic", () => {
    test("index.html uses zero external JS/CDN frameworks and includes Le Moyne branding", () => {
        expect(html).not.toContain("alpinejs");
        expect(html).not.toMatch(/\bx-(?:data|if|for|show|model|text|cloak)=/);
        expect(html).not.toMatch(/https?:\/\//i);
        expect(html).toContain('href="/favicon.ico"');
        expect(html).toContain('href="/images/favicon.png"');
        expect(html).toContain('src="/images/lemoyne-logo.svg"');
    });

    test("index.html adheres to strict CSP with zero inline scripts, styles, or handlers", () => {
        expect(html).toContain("<title>Dolphin Drop</title>");
        expect(html).not.toContain("axios");
        // No inline <script> bodies in index.html or gallery.html
        for (const docHtml of [html, galleryHtml]) {
            const scriptTags = [
                ...docHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi),
            ];
            for (const [, , body] of scriptTags) {
                expect(body?.trim()).toBe("");
            }
            expect(docHtml).not.toMatch(/\s:?style=/i);
            expect(docHtml).not.toMatch(/\son[a-z]+=/i);
        }
        expect(galleryHtml).toContain("<title>Dolphin Drop</title>");
        expect(galleryHtml).not.toContain("<header");
        expect(galleryHtml).toContain('id="gallery-back-btn"');
        expect(galleryHtml).toContain('id="gallery-dots"');
        expect(galleryHtml).not.toContain('id="gallery-thumbs"');
        expect(galleryHtml).toMatch(/<script\b[^>]*src="\/scripts\/gallery\.js"[^>]*>/i);
        expect(html).toContain('id="brand-subtitle-compact"');
        expect(html).toContain('id="theme-select"');
        expect(galleryHtml).toContain("<svg");
        expect(html).toMatch(/<script\b[^>]*src="\/scripts\/app\.js"[^>]*>/i);
        expect(html).toMatch(/<link\b[^>]*href="\/styles\/tokens\.css"[^>]*>/i);
        expect(html).toContain('class="progress-bar"');
    });

    test("CSS defines light/dark themes, scroll-jump prevention, sliding carousels, and motion support", () => {
        expect(tokensCss).toContain(':root[data-theme="light"]');
        expect(tokensCss).toContain(':root[data-theme="dark"]');
        expect(tokensCss).toContain("@keyframes cardReveal");
        expect(tokensCss).toContain("@media (prefers-reduced-motion: reduce)");
        expect(css).toContain("overflow-anchor: none");
        expect(css).toContain(".carousel-track");
        expect(css).toContain(".modal-track");
        expect(css).toContain(".grid-stage");
        expect(css).toContain(".card-exiting");
        expect(css).toContain(".theme-slider");
        expect(css).toContain(".is-theme-transitioning");
        expect(modalsCss).toContain(".stage-nav:active:not(:disabled)");
        expect(modalsCss).toContain("transform: translateY(-50%)");
        expect(css).toContain(".theme-select");
        expect(css).toContain(".brand-subtitle-compact");
        expect(css).toContain("text-overflow: ellipsis");
        expect(css).toContain("min-height: 40px");
        expect(galleryCss).toContain("height: 100dvh");
        expect(galleryCss).toContain("min-height: 0");
        expect(galleryCss).toContain("justify-content: center");
        expect(galleryCss).not.toContain("min-height: 100vh");
        expect(galleryCss).toContain("display: flex");
        expect(modalsCss).toContain(".sheet-header-meta .badge-status");
        expect(css).toContain(".dot:hover:not(.is-active)");
        expect(galleryCss).toContain(".gallery-dots .dot:hover:not(.is-active)");
        expect(css).toContain("-webkit-appearance: none");
        expect(css).toContain("padding-right: 2.25rem");
        expect(modalsCss).toContain(".field select");
    });

    test("theme.js pre-paint bootstrap resolves light, dark, and system theme preferences", () => {
        const runTheme = (pref: string | null, prefersDark: boolean) => {
            const storage = createStorage();
            if (pref) storage.setItem("dd_theme", pref);
            const dataset: Record<string, string> = {};
            const fn = new Function("localStorage", "window", "document", themeJs);
            fn(
                storage,
                {matchMedia: () => ({matches: prefersDark})},
                {documentElement: {dataset}},
            );
            return dataset;
        };

        expect(runTheme(null, false)).toEqual({
            theme: "light",
            themePref: "system",
        });
        expect(runTheme(null, true)).toEqual({
            theme: "dark",
            themePref: "system",
        });
        expect(runTheme("dark", false)).toEqual({
            theme: "dark",
            themePref: "dark",
        });
        expect(runTheme("light", true)).toEqual({
            theme: "light",
            themePref: "light",
        });
    });

    test("card & modal carousels, touch swipe, keyboard shortcuts, and animated open/close work", async () => {
        const {vm, dataset} = loadClientApp(async () => new Response("{}"));

        vm.setTheme("dark");
        expect(dataset.theme).toBe("dark");
        vm.setTheme("light");
        expect(dataset.theme).toBe("light");

        const item = {
            id: "item-1",
            title: "Laptop",
            category: "Electronics",
            location: "Library",
            description: "Silver",
            images: ["1.jpg", "2.jpg", "3.jpg"],
            created_at: "2026-12-01T12:00:00.000Z",
        };

        expect(vm.cardIndex(item)).toBe(0);
        vm.nextCardImage(item);
        expect(vm.cardIndex(item)).toBe(1);
        vm.prevCardImage(item);
        expect(vm.cardIndex(item)).toBe(0);
        vm.prevCardImage(item);
        expect(vm.cardIndex(item)).toBe(2);

        // Swipe left advances, swipe right goes back
        vm.onCardTouchStart(item.id, {changedTouches: [{clientX: 200}]});
        vm.onCardTouchEnd(item, {changedTouches: [{clientX: 120}]});
        expect(vm.cardIndex(item)).toBe(0);

        // Open modal captures card rect and animates detailSheet
        let animatedCalls = 0;
        vm.$refs.detailSheet = {
            getBoundingClientRect: () => ({
                left: 100,
                top: 60,
                width: 900,
                height: 600,
            }),
            animate: () => {
                animatedCalls += 1;
            },
        };
        vm.openItem(item, {
            currentTarget: {
                getBoundingClientRect: () => ({
                    left: 20,
                    top: 200,
                    width: 280,
                    height: 320,
                }),
            },
        });
        expect(vm.selectedItem).toEqual(item);
        expect(vm.modalOpen).toBe(true);
        expect(animatedCalls).toBe(1);

        vm.handleKeydown({key: "ArrowRight"});
        expect(vm.modalIndex).toBe(1);
        expect(vm.activeModalImage()).toBe("2.jpg");

        vm.handleKeydown({key: "ArrowLeft"});
        expect(vm.modalIndex).toBe(0);

        vm.handleKeydown({key: "Escape"});
        expect(vm.modalOpen).toBe(false);
        expect(animatedCalls).toBe(2);

        // Open modal captures card rect and animates detailSheet (even via querySelector fallback on Escape)
        const {vm: vm2, mockDoc} = loadClientApp(async () => new Response("{}"));
        let fallbackAnimCalls = 0;
        const sheetNode = {
            getBoundingClientRect: () => ({
                left: 100,
                top: 60,
                width: 900,
                height: 600,
            }),
            getAnimations: () => [],
            animate: () => {
                fallbackAnimCalls += 1;
            },
        };
        mockDoc.querySelector = () => sheetNode;
        vm2.openItem(item, {
            currentTarget: {
                getBoundingClientRect: () => ({
                    left: 20,
                    top: 200,
                    width: 280,
                    height: 320,
                }),
            },
        });
        expect(fallbackAnimCalls).toBe(1);
        let prevented = false;
        vm2.handleKeydown({
            key: "Escape",
            preventDefault: () => {
                prevented = true;
            },
        });
        expect(prevented).toBe(true);
        expect(vm2.modalOpen).toBe(false);
        expect(fallbackAnimCalls).toBe(2);

        // Wait for close animation timer to clear selectedItem
        await new Promise((r) => setTimeout(r, 300));
        expect(vm.selectedItem).toBeNull();
        expect(vm2.selectedItem).toBeNull();
    });

    test("multi-photo queue deduplicates, limits to 10, reorders, and revokes object URLs", () => {
        const {vm, revokedUrls} = loadClientApp(async () => new Response("{}"));

        const makeMockFile = (name: string, type = "image/jpeg", size = 2048) => ({
            name,
            type,
            size,
            lastModified: 1000,
        });

        // Rejects unsupported type
        vm.queuePhotoFiles([makeMockFile("doc.pdf", "application/pdf")]);
        expect(vm.photoPreviews.length).toBe(0);
        expect(vm.errorMsg).toContain("JPEG, PNG, and WebP");

        // Deduplicates identical file and caps at 10
        const batch = Array.from({length: 12}, (_, i) =>
            makeMockFile(`p${i}.jpg`),
        );
        vm.queuePhotoFiles([batch[0], batch[0], ...batch.slice(1)]);
        expect(vm.photoPreviews.length).toBe(10);
        expect(vm.errorMsg).toContain("Maximum 10");

        const firstUid = vm.photoPreviews[0].uid;
        const secondUid = vm.photoPreviews[1].uid;
        vm.moveQueuedPhoto(0, 1);
        expect(vm.photoPreviews[0].uid).toBe(secondUid);
        expect(vm.photoPreviews[1].uid).toBe(firstUid);

        const removedUrl = vm.photoPreviews[0].url;
        vm.removeQueuedPhoto(0);
        expect(vm.photoPreviews.length).toBe(9);
        expect(revokedUrls).toContain(removedUrl);

        vm.clearQueuedPhotos();
        expect(vm.photoPreviews.length).toBe(0);
        expect(revokedUrls.length).toBe(10);
    });

    test("loadMore appends new items in-place without replacing existing array reference", async () => {
        let callNum = 0;
        const {vm} = loadClientApp(async (url: string) => {
            if (url.startsWith("/api/stats")) {
                return Response.json({totalItems: 4, totalPhotos: 4, categories: {}});
            }
            callNum += 1;
            if (callNum === 1) {
                return Response.json({
                    items: [
                        {
                            id: "1",
                            title: "A",
                            category: "Other",
                            location: "X",
                            description: "d",
                            images: [],
                        },
                        {
                            id: "2",
                            title: "B",
                            category: "Other",
                            location: "X",
                            description: "d",
                            images: [],
                        },
                    ],
                    total: 4,
                    hasMore: true,
                    queryMs: 0.4,
                });
            }
            return Response.json({
                items: [
                    {
                        id: "2",
                        title: "B",
                        category: "Other",
                        location: "X",
                        description: "d",
                        images: [],
                    },
                    {
                        id: "3",
                        title: "C",
                        category: "Other",
                        location: "X",
                        description: "d",
                        images: [],
                    },
                    {
                        id: "4",
                        title: "D",
                        category: "Other",
                        location: "X",
                        description: "d",
                        images: [],
                    },
                ],
                total: 4,
                hasMore: false,
                queryMs: 0.5,
            });
        });

        await vm.fetchItems(true);
        const originalArrayRef = vm.items;
        expect(vm.items.length).toBe(2);
        expect(vm.hasMore).toBe(true);

        await vm.loadMore();
        expect(vm.items).toBe(originalArrayRef);
        expect((vm.items as Array<{ id: string }>).map((x) => x.id)).toEqual([
            "1",
            "2",
            "3",
            "4",
        ]);
        expect(vm.hasMore).toBe(false);
    });

    test("sliding carousels and smooth search reconciliation work without skeletons or jumps", async () => {
        /**
         * Minimal `DOMTokenList` mock backing `MockEl.classList`.
         */
        class MockClassList {
            /** Active CSS class tokens. */
            private set = new Set<string>();

            /**
             * Adds one or more CSS class names.
             *
             * @param names - Class names to add.
             */
            add(...names: string[]): void {
                names.forEach((n) => this.set.add(n));
            }

            /**
             * Removes one or more CSS class names.
             *
             * @param names - Class names to remove.
             */
            remove(...names: string[]): void {
                names.forEach((n) => this.set.delete(n));
            }

            /**
             * Toggles a class name or forces its presence.
             *
             * @param name - Class name to toggle.
             * @param force - Optional explicit boolean target state.
             */
            toggle(name: string, force?: boolean): void {
                if (force === undefined) {
                    if (this.set.has(name)) this.set.delete(name);
                    else this.set.add(name);
                } else if (force) {
                    this.set.add(name);
                } else {
                    this.set.delete(name);
                }
            }

            /**
             * Checks whether `name` is present in the class list.
             *
             * @param name - Class name to test.
             * @returns `true` if present.
             */
            contains(name: string): boolean {
                return this.set.has(name);
            }

            /**
             * Replaces the stored class set from a whitespace-delimited `className` string.
             *
             * @param str - Space-separated class names.
             */
            syncFromString(str: string): void {
                this.set = new Set(str.split(/\s+/).filter(Boolean));
            }

            /**
             * Serializes the class tokens into a space-delimited string.
             *
             * @returns Joined class string.
             */
            toString(): string {
                return [...this.set].join(" ");
            }
        }

        /**
         * Lightweight DOM element mock supporting tree operations, selectors, and WAAPI animations.
         */
        class MockEl {
            /** Uppercase or synthetic tag name (e.g., `"#fragment"`). */
            tagName: string;
            /** Child elements attached to this node. */
            children: MockEl[] = [];
            /** Parent element reference, or `null` when detached. */
            parentNode: MockEl | null = null;
            /** Mutable inline style map. */
            style: Record<string, string> = {};
            /** HTML attribute map. */
            attrs: Record<string, string> = {};
            /** Visibility flag mirroring `HTMLElement.hidden`. */
            hidden = false;
            /** Disabled flag mirroring form control state. */
            disabled = false;
            /** Text content string. */
            textContent = "";
            /** Image `src` property. */
            src = "";
            /** Image `alt` property. */
            alt = "";
            /** Image `loading` hint. */
            loading = "";
            /** Anchor `href` property. */
            href = "";
            /** Mocked `offsetLeft` layout coordinate. */
            offsetLeft = 0;
            /** Mocked `offsetWidth` layout width. */
            offsetWidth = 300;
            /** Mocked `dataset` attribute map. */
            dataset: Record<string, string> = {};
            /** Recorded Web Animations API calls. */
            animations: Array<{
                /** Animation keyframes passed to `animate`. */
                keyframes: unknown;
                /** Timing options passed to `animate`. */
                options: unknown;
            }> = [];
            /** Mocked bounding client rect returned by `getBoundingClientRect`. */
            rect = {left: 0, top: 0, width: 280, height: 320, bottom: 320};
            /** Token list synchronized with `className`. */
            classList = new MockClassList();

            /**
             * Creates a new mock element for `tag`.
             *
             * @param tag - Element tag name.
             */
            constructor(tag: string) {
                this.tagName = tag;
            }

            /** Backing field for `className`. */
            private _className = "";

            /**
             * Returns the element's `className` string.
             *
             * @returns Space-delimited CSS class string.
             */
            get className(): string {
                return this._className;
            }

            /**
             * Sets the element's `className` string and synchronizes `classList`.
             *
             * @param val - New class string.
             */
            set className(val: string) {
                this._className = val;
                this.classList.syncFromString(val);
            }

            /**
             * Sets an HTML attribute and mirrors key media attributes onto properties.
             *
             * @param k - Attribute name.
             * @param v - Attribute value.
             */
            setAttribute(k: string, v: string): void {
                this.attrs[k] = v;
                if (k === "src") this.src = v;
                if (k === "alt") this.alt = v;
                if (k === "loading") this.loading = v;
            }

            /**
             * Removes an attribute from `attrs`.
             *
             * @param k - Attribute name to delete.
             */
            removeAttribute(k: string): void {
                delete this.attrs[k];
            }

            /**
             * Clones this mock element, optionally recursively cloning descendants.
             *
             * @param deep - Whether to clone child elements.
             * @returns Cloned {@link MockEl} instance.
             */
            cloneNode(deep = false): MockEl {
                const clone = new MockEl(this.tagName);
                clone.className = this._className;
                clone.textContent = this.textContent;
                clone.attrs = {...this.attrs};
                clone.rect = {...this.rect};
                if (deep) {
                    for (const child of this.children) {
                        clone.appendChild(child.cloneNode(true));
                    }
                }
                return clone;
            }

            /**
             * No-op event listener registration stub.
             */
            addEventListener(): void {
            }

            /**
             * Appends nodes (expanding `#fragment` children) onto this element.
             *
             * @param nodes - Elements or fragments to append.
             */
            append(...nodes: MockEl[]): void {
                for (const node of nodes) {
                    if (node.tagName === "#fragment") {
                        this.append(...node.children);
                        continue;
                    }
                    node.parentNode?.removeChild(node);
                    node.parentNode = this;
                    this.children.push(node);
                }
            }

            /**
             * Appends a single child element and returns it.
             *
             * @param node - Child element to append.
             * @returns The appended `node`.
             */
            appendChild(node: MockEl): MockEl {
                this.append(node);
                return node;
            }

            /**
             * Inserts `node` before `ref` (or appends when `ref` is `null` or missing).
             *
             * @param node - Element or `#fragment` to insert.
             * @param ref - Reference sibling node, or `null`.
             * @returns The inserted `node`.
             */
            insertBefore(node: MockEl, ref: MockEl | null): MockEl {
                if (node.tagName === "#fragment") {
                    for (const child of [...node.children]) {
                        this.insertBefore(child, ref);
                    }
                    return node;
                }
                node.parentNode?.removeChild(node);
                node.parentNode = this;
                if (!ref) {
                    this.children.push(node);
                } else {
                    const idx = this.children.indexOf(ref);
                    if (idx === -1) this.children.push(node);
                    else this.children.splice(idx, 0, node);
                }
                return node;
            }

            /**
             * Detaches a direct child element if present.
             *
             * @param node - Child element to remove.
             */
            removeChild(node: MockEl): void {
                const idx = this.children.indexOf(node);
                if (idx !== -1) {
                    this.children.splice(idx, 1);
                    node.parentNode = null;
                }
            }

            /**
             * Detaches this element from its parent node.
             */
            remove(): void {
                this.parentNode?.removeChild(this);
            }

            /**
             * Replaces this element in its parent with `next`.
             *
             * @param next - Replacement element.
             */
            replaceWith(next: MockEl): void {
                if (!this.parentNode) return;
                this.parentNode.insertBefore(next, this);
                this.remove();
            }

            /**
             * Clears existing children and appends `nodes`.
             *
             * @param nodes - Replacement child nodes.
             */
            replaceChildren(...nodes: MockEl[]): void {
                for (const c of this.children) c.parentNode = null;
                this.children = [];
                this.append(...nodes);
            }

            /**
             * Queries descendant elements matching a class or tag selector.
             *
             * @param selector - Class selector (`.foo`) or tag name.
             * @returns Matching descendant elements in depth-first order.
             */
            querySelectorAll(selector: string): MockEl[] {
                const cls = selector.startsWith(".") ? selector.slice(1) : null;
                const res: MockEl[] = [];
                /**
                 * Recursively traverses descendant nodes collecting matches.
                 *
                 * @param el - Current subtree root.
                 */
                const walk = (el: MockEl): void => {
                    for (const c of el.children) {
                        const matches = cls
                            ? c.classList.contains(cls)
                            : c.tagName === selector;
                        if (matches) res.push(c);
                        walk(c);
                    }
                };
                walk(this);
                return res;
            }

            /**
             * Returns the first descendant matching `selector`, or `null`.
             *
             * @param selector - Class selector or tag name.
             * @returns First matched descendant or `null`.
             */
            querySelector(selector: string): MockEl | null {
                return this.querySelectorAll(selector)[0] ?? null;
            }

            /**
             * Returns the mocked bounding client rect.
             *
             * @returns Mock `DOMRect`-like object.
             */
            getBoundingClientRect() {
                return this.rect;
            }

            /**
             * Returns an empty list of active WAAPI animations.
             *
             * @returns Empty animation list.
             */
            getAnimations(): unknown[] {
                return [];
            }

            /**
             * Records an animation call and returns a cancellable animation handle.
             *
             * @param keyframes - Keyframes passed by the caller.
             * @param options - Timing options passed by the caller.
             * @returns Mock animation object with `onfinish`, `oncancel`, and `cancel`.
             */
            animate(keyframes: unknown, options: unknown) {
                this.animations.push({keyframes, options});
                const anim: {
                    /** Finish callback slot. */
                    onfinish: null | (() => void);
                    /** Cancel callback slot. */
                    oncancel: null | (() => void);
                    /** Cancels the animation by invoking `oncancel`. */
                    cancel: () => void;
                } = {
                    onfinish: null,
                    oncancel: null,
                    cancel: () => anim.oncancel?.(),
                };
                return anim;
            }
        }

        const localStorage = createStorage();
        const sessionStorage = createStorage();
        const dataset: Record<string, string> = {};
        const byId = new Map<string, MockEl>();
        const ids = [
            "skeleton-grid",
            "grid-stage",
            "empty-state",
            "empty-clear-btn",
            "items-grid",
            "loading-label",
            "stats-counts",
            "shown-count",
            "total-count",
            "query-ms-pill",
            "reset-filters-btn",
            "load-more-wrap",
            "load-more-btn",
            "detail-overlay",
            "detail-sheet",
            "detail-category",
            "detail-date",
            "detail-title",
            "detail-location",
            "detail-description",
            "detail-carousel",
            "detail-track",
            "detail-prev-btn",
            "detail-next-btn",
            "detail-counter",
            "detail-thumbs",
            "detail-append-wrap",
            "detail-slots-left",
            "detail-append-input",
            "detail-append-status",
            "detail-full-link",
            "detail-delete-btn",
            "detail-error",
            "login-overlay",
            "create-overlay",
        ];
        for (const id of ids) byId.set(id, new MockEl("div"));
        byId.get("grid-stage")!.rect = {
            left: 0,
            top: 0,
            width: 900,
            height: 700,
            bottom: 700,
        };

        const itemsByCall = [
            [
                {
                    id: "item-1",
                    title: "Blue Bottle",
                    category: "Bags & Bottles",
                    location: "Library",
                    description: "Metal",
                    images: ["a.jpg", "b.jpg", "c.jpg"],
                    created_at: "2026-12-01T12:00:00.000Z",
                },
                {
                    id: "item-2",
                    title: "Red Keys",
                    category: "Keys & Cards",
                    location: "Gym",
                    description: "Lanyard",
                    images: ["k1.jpg"],
                    created_at: "2026-12-02T12:00:00.000Z",
                },
            ],
            [
                {
                    id: "item-3",
                    title: "Blue Hoodie",
                    category: "Clothing",
                    location: "Science",
                    description: "Navy",
                    images: [],
                    created_at: "2026-12-03T12:00:00.000Z",
                },
                {
                    id: "item-1",
                    title: "Blue Bottle",
                    category: "Bags & Bottles",
                    location: "Library",
                    description: "Metal",
                    images: ["a.jpg", "b.jpg", "c.jpg"],
                    created_at: "2026-12-01T12:00:00.000Z",
                },
            ],
        ];
        let callIdx = 0;

        const mockWindow = {
            innerHeight: 900,
            matchMedia: () => ({matches: false}),
            localStorage,
            sessionStorage,
        };
        const mockDoc: {
            documentElement: { dataset: Record<string, string>; classList?: MockClassList };
            createElement: (tag: string) => MockEl;
            createElementNS: (_ns: string, tag: string) => MockEl;
            createDocumentFragment: () => MockEl;
            getElementById: (id: string) => MockEl | null;
            querySelector: () => MockEl | null;
        } = {
            documentElement: {dataset},
            createElement: (tag: string) => new MockEl(tag),
            createElementNS: (_ns: string, tag: string) => new MockEl(tag),
            createDocumentFragment: () => new MockEl("#fragment"),
            getElementById: (id: string) => byId.get(id) ?? null,
            querySelector: () => null,
        };

        const factory = new Function(
            "window",
            "document",
            "localStorage",
            "sessionStorage",
            "fetch",
            "URL",
            "IntersectionObserver",
            `${clientScripts}; return dolphinDrop;`,
        );
        const vm = factory(
            mockWindow,
            mockDoc,
            localStorage,
            sessionStorage,
            async () => {
                const list = itemsByCall[Math.min(callIdx++, itemsByCall.length - 1)]!;
                return Response.json({
                    items: list,
                    total: list.length,
                    hasMore: false,
                    queryMs: 1.2,
                });
            },
            {
                createObjectURL: () => "blob:1", revokeObjectURL: () => {
                }
            },
            undefined,
        )();
        vm.$nextTick = (fn?: () => void) => fn?.();

        vm.dom = {
            skeletonGrid: byId.get("skeleton-grid"),
            gridStage: byId.get("grid-stage"),
            emptyState: byId.get("empty-state"),
            emptyClearBtn: byId.get("empty-clear-btn"),
            itemsGrid: byId.get("items-grid"),
            loadingLabel: byId.get("loading-label"),
            statsCounts: byId.get("stats-counts"),
            shownCount: byId.get("shown-count"),
            totalCount: byId.get("total-count"),
            queryMsPill: byId.get("query-ms-pill"),
            resetFiltersBtn: byId.get("reset-filters-btn"),
            loadMoreWrap: byId.get("load-more-wrap"),
            loadMoreBtn: byId.get("load-more-btn"),
            detailOverlay: byId.get("detail-overlay"),
            detailSheet: byId.get("detail-sheet"),
            detailCategory: byId.get("detail-category"),
            detailDate: byId.get("detail-date"),
            detailTitle: byId.get("detail-title"),
            detailLocation: byId.get("detail-location"),
            detailDescription: byId.get("detail-description"),
            detailCarousel: byId.get("detail-carousel"),
            detailTrack: byId.get("detail-track"),
            detailPrevBtn: byId.get("detail-prev-btn"),
            detailNextBtn: byId.get("detail-next-btn"),
            detailCounter: byId.get("detail-counter"),
            detailThumbs: byId.get("detail-thumbs"),
            detailAppendWrap: byId.get("detail-append-wrap"),
            detailSlotsLeft: byId.get("detail-slots-left"),
            detailAppendInput: byId.get("detail-append-input"),
            detailAppendStatus: byId.get("detail-append-status"),
            detailFullLink: byId.get("detail-full-link"),
            detailDeleteBtn: byId.get("detail-delete-btn"),
            detailError: byId.get("detail-error"),
            loginOverlay: byId.get("login-overlay"),
            createOverlay: byId.get("create-overlay"),
        };

        // Initial load populates cards with sliding carousel tracks
        await vm.fetchItems(true);
        expect(vm.hasLoadedOnce).toBe(true);
        const item1CardBefore = vm.cardEls.get("item-1") as MockEl;
        const item2CardBefore = vm.cardEls.get("item-2") as MockEl;
        item1CardBefore.rect = {left: 0, top: 0, width: 280, height: 320, bottom: 320};
        item2CardBefore.rect = {left: 300, top: 0, width: 280, height: 320, bottom: 320};

        const cardTrack = item1CardBefore.querySelector(".carousel-track")!;
        expect(cardTrack.children.length).toBe(3);
        expect(cardTrack.style.transform).toBe("translate3d(-0%, 0, 0)");

        // Card carousel slides on next/prev and touchmove drag
        vm.nextCardImage(vm.items[0]);
        expect(cardTrack.style.transform).toBe("translate3d(-100%, 0, 0)");
        vm.onCardTouchStart("item-1", {changedTouches: [{clientX: 200, clientY: 50}]});
        vm.onCardTouchMove(vm.items[0], {changedTouches: [{clientX: 150, clientY: 52}]});
        expect(cardTrack.classList.contains("is-dragging")).toBe(true);
        expect(cardTrack.style.transform).toContain("calc(-100% + -50.0px)");
        vm.onCardTouchEnd(vm.items[0], {changedTouches: [{clientX: 120, clientY: 52}]});
        expect(cardTrack.classList.contains("is-dragging")).toBe(false);
        expect(cardTrack.style.transform).toBe("translate3d(-200%, 0, 0)");

        // Modal carousel is independent of card carousel and starts at photo 0
        vm.openItem(vm.items[0]);
        const modalTrack = byId.get("detail-track")!;
        expect(modalTrack.children.length).toBe(3);
        expect(modalTrack.style.transform).toBe("translate3d(-0%, 0, 0)");
        vm.nextModalImage();
        expect(modalTrack.style.transform).toBe("translate3d(-100%, 0, 0)");
        // Cycling modal does not change the card behind it
        expect(vm.cardIndex(vm.items[0])).toBe(2);
        expect(cardTrack.style.transform).toBe("translate3d(-200%, 0, 0)");
        vm.closeItem();

        // Subsequent search does NOT flash skeleton or hide statsCounts
        vm.search = "Blue";
        const gridEl = byId.get("items-grid")!;
        item1CardBefore.getBoundingClientRect = () =>
            gridEl.children.indexOf(item1CardBefore) === 0
                ? {left: 0, top: 0, width: 280, height: 320, bottom: 320}
                : {left: 300, top: 0, width: 280, height: 320, bottom: 320};
        const searchPromise = vm.fetchItems(true);
        expect(byId.get("skeleton-grid")!.hidden).toBe(true);
        expect(byId.get("loading-label")!.hidden).toBe(true);
        expect(byId.get("stats-counts")!.hidden).toBe(false);

        await searchPromise;

        // item-1 DOM node is reused and FLIP-animated, item-2 becomes exiting ghost, item-3 enters
        expect(vm.cardEls.get("item-1")).toBe(item1CardBefore);
        expect(item1CardBefore.animations.length).toBe(2);
        expect((item1CardBefore.animations[1]?.keyframes as Array<{
            transform: string
        }>)[0]?.transform).toContain("-300.0px");
        expect(item2CardBefore.classList.contains("card-exiting")).toBe(true);
        expect(item2CardBefore.animations.length).toBe(2);
        expect((item2CardBefore.animations[1]?.keyframes as Array<{ opacity: number }>)[1]?.opacity).toBe(0);
        const item3Card = vm.cardEls.get("item-3") as MockEl;
        expect(item3Card.animations.length).toBe(1);
        expect(byId.get("items-grid")!.children).toEqual([item3Card, item1CardBefore]);

        // Toolbar auth animations: login slides theme-switcher left, slides in + Add Item, morphs Admin Login -> Logout
        const toolbarEl = new MockEl("div");
        const themeSwitcherEl = new MockEl("div");
        const loginOpenBtn = new MockEl("button");
        const adminActionsEl = new MockEl("div");
        const createOpenBtn = new MockEl("button");
        const logoutBtn = new MockEl("button");
        adminActionsEl.hidden = true;
        adminActionsEl.append(createOpenBtn, logoutBtn);
        toolbarEl.append(themeSwitcherEl, loginOpenBtn, adminActionsEl);

        toolbarEl.getBoundingClientRect = () =>
            adminActionsEl.hidden
                ? {left: 890, top: 20, width: 310, height: 38, bottom: 58}
                : {left: 790, top: 20, width: 410, height: 38, bottom: 58};
        themeSwitcherEl.getBoundingClientRect = () =>
            adminActionsEl.hidden
                ? {left: 890, top: 22, width: 180, height: 34, bottom: 56}
                : {left: 790, top: 22, width: 180, height: 34, bottom: 56};
        loginOpenBtn.rect = {left: 1080, top: 20, width: 120, height: 38, bottom: 58};
        createOpenBtn.rect = {left: 980, top: 20, width: 120, height: 38, bottom: 58};
        logoutBtn.rect = {left: 1110, top: 20, width: 90, height: 38, bottom: 58};

        Object.assign(vm.dom, {
            toolbar: toolbarEl,
            themeSwitcher: themeSwitcherEl,
            loginOpenBtn,
            adminActions: adminActionsEl,
            createOpenBtn,
            logoutBtn,
        });

        // Non-animated initial sync produces zero animations
        vm.syncAuthUi(false);
        expect(themeSwitcherEl.animations.length).toBe(0);

        // Animated login transition
        vm.token = "tok-admin";
        vm.syncAuthUi(true);
        expect(loginOpenBtn.hidden).toBe(true);
        expect(adminActionsEl.hidden).toBe(false);
        // Theme switcher smoothly slides 100px left out of the way
        expect(themeSwitcherEl.animations.length).toBe(1);
        expect(
            (themeSwitcherEl.animations[0]?.keyframes as Array<{ transform: string }>)[0]?.transform,
        ).toContain("100.0px");
        // + Add Item button slides in from right
        expect(createOpenBtn.animations.length).toBe(1);
        expect(
            (createOpenBtn.animations[0]?.keyframes as Array<{ transform: string }>)[0]?.transform,
        ).toContain("24px");
        // Logout button morphs in from Admin Login's spot & ghost fades out at exact screen offset
        expect(logoutBtn.animations.length).toBe(1);
        const loginGhost = toolbarEl.querySelectorAll(".toolbar-ghost")[0];
        expect(loginGhost).toBeDefined();
        expect(loginGhost?.style.left).toBe("290.0px");

        // Animated logout transition
        vm.token = "";
        vm.syncAuthUi(true);
        expect(loginOpenBtn.hidden).toBe(false);
        expect(adminActionsEl.hidden).toBe(true);
        // Theme switcher slides back right (-100px -> 0)
        expect(themeSwitcherEl.animations.length).toBe(2);
        expect(
            (themeSwitcherEl.animations[1]?.keyframes as Array<{ transform: string }>)[0]?.transform,
        ).toContain("-100.0px");
        // Admin Login morphs back in and 2 ghosts (+ Add Item & Logout) animate out
        expect(loginOpenBtn.animations.length).toBe(1);
        const logoutGhosts = toolbarEl.querySelectorAll(".toolbar-ghost");
        expect(logoutGhosts.length).toBe(2);

        // Theme slider snaps on initial sync and slides + transitions theme smoothly on change
        const themeSliderEl = new MockEl("span");
        const lightBtn = new MockEl("button");
        lightBtn.dataset = {themeBtn: "light"};
        lightBtn.offsetLeft = 3;
        lightBtn.offsetWidth = 58;
        const darkBtn = new MockEl("button");
        darkBtn.dataset = {themeBtn: "dark"};
        darkBtn.offsetLeft = 63;
        darkBtn.offsetWidth = 56;
        const autoBtn = new MockEl("button");
        autoBtn.dataset = {themeBtn: "system"};
        autoBtn.offsetLeft = 121;
        autoBtn.offsetWidth = 56;

        const rootClassList = new MockClassList();
        mockDoc.documentElement.classList = rootClassList;

        Object.assign(vm.dom, {
            themeSlider: themeSliderEl,
            themeButtons: [lightBtn, darkBtn, autoBtn],
        });

        vm.themePref = "light";
        dataset.theme = "light";
        vm.syncThemeUi(false);
        expect(themeSwitcherEl.classList.contains("has-slider")).toBe(true);
        expect(themeSliderEl.style.width).toBe("58px");
        expect(themeSliderEl.style.transform).toBe("translate3d(3px, 0, 0)");
        expect(rootClassList.contains("is-theme-transitioning")).toBe(false);

        vm.setTheme("dark");
        expect(dataset.theme).toBe("dark");
        expect(themeSliderEl.style.width).toBe("56px");
        expect(themeSliderEl.style.transform).toBe("translate3d(63px, 0, 0)");
        expect(rootClassList.contains("is-theme-transitioning")).toBe(true);

        await new Promise((r) => setTimeout(r, 340));
        expect(rootClassList.contains("is-theme-transitioning")).toBe(false);
    });

    test("client upload workflow creates items with progress, appends photos, and updates sliding carousel", async () => {
        const uploadedFormDatas: FormData[] = [];
        const createdItem = {
            id: "uploaded-1",
            title: "Water Bottle",
            category: "Bags & Bottles",
            location: "Library",
            description: "Blue bottle",
            images: ["u1.jpg"],
            created_at: "2026-12-07T19:00:00.000Z",
        };
        const appendedItem = {
            ...createdItem,
            images: ["u1.jpg", "u2.jpg", "u3.jpg"],
        };

        /**
         * Subset of `ProgressEvent` properties used by `MockXHR.upload`.
         */
        interface UploadProgressEvent {
            /** Whether total upload size is known. */
            lengthComputable: boolean;
            /** Bytes uploaded so far. */
            loaded: number;
            /** Total bytes to upload. */
            total: number;
        }

        /**
         * Mock `XMLHttpRequest` simulating upload progress events and completion.
         */
        class MockXHR {
            /** Event listeners registered on the request instance. */
            listeners = new Map<string, () => void>();
            /** Mocked `upload` target collecting progress listeners. */
            upload = {
                listeners: new Map<string, (evt: UploadProgressEvent) => void>(),
                addEventListener(
                    type: string,
                    fn: (evt: UploadProgressEvent) => void,
                ) {
                    this.listeners.set(type, fn);
                },
            };
            /** HTTP response status code. */
            status = 201;
            /** Serialized JSON response body. */
            responseText = JSON.stringify(createdItem);
            /** Captured request URL. */
            requestUrl = "";
            /** Captured request headers. */
            headers: Record<string, string> = {};

            /**
             * Captures target URL and switches mock response for photo appends.
             *
             * @param _method - HTTP method.
             * @param url - Request URL.
             */
            open(_method: string, url = ""): void {
                this.requestUrl = url;
                if (url.endsWith("/photos")) {
                    this.status = 200;
                    this.responseText = JSON.stringify(appendedItem);
                } else {
                    this.status = 201;
                    this.responseText = JSON.stringify(createdItem);
                }
            }

            /**
             * Captures an outgoing request header.
             *
             * @param k - Header name.
             * @param v - Header value.
             */
            setRequestHeader(k: string, v: string): void {
                this.headers[k] = v;
            }

            /**
             * Registers a request lifecycle listener.
             *
             * @param type - Event type (e.g., `"load"`).
             * @param fn - Listener callback.
             */
            addEventListener(type: string, fn: () => void): void {
                this.listeners.set(type, fn);
            }

            /**
             * Records the `FormData` payload and synchronously emits progress and `load` events.
             *
             * @param fd - Uploaded multipart form data.
             */
            send(fd: FormData): void {
                uploadedFormDatas.push(fd);
                this.upload.listeners.get("progress")?.({
                    lengthComputable: true,
                    loaded: 50,
                    total: 100,
                });
                this.upload.listeners.get("progress")?.({
                    lengthComputable: true,
                    loaded: 100,
                    total: 100,
                });
                this.listeners.get("load")?.();
            }
        }

        const globalWithXhr = globalThis as unknown as {
            XMLHttpRequest: unknown;
        };
        const prevXhr = globalWithXhr.XMLHttpRequest;
        globalWithXhr.XMLHttpRequest = MockXHR;
        try {
            const {vm, revokedUrls} = loadClientApp(async (url: string) => {
                if (url === "/api/items/uploaded-1/photos") {
                    return Response.json(appendedItem);
                }
                if (url.startsWith("/api/stats")) {
                    return Response.json({totalItems: 1, totalPhotos: 3, categories: {}});
                }
                return Response.json({
                    items: [createdItem],
                    total: 1,
                    hasMore: false,
                    queryMs: 0.9,
                });
            });

            vm.token = "admin-tok";
            vm.draft = {
                title: "Water Bottle",
                category: "Bags & Bottles",
                location: "Library",
                description: "Blue bottle",
            };
            vm.queuePhotoFiles([
                {name: "bottle.jpg", type: "image/jpeg", size: 4096, lastModified: 1},
            ]);
            expect(vm.photoPreviews.length).toBe(1);

            await vm.createItem();
            expect(uploadedFormDatas.length).toBe(1);
            expect(uploadedFormDatas[0]?.get("title")).toBe("Water Bottle");
            expect(uploadedFormDatas[0]?.getAll("photos").length).toBe(1);
            expect(vm.photoPreviews.length).toBe(0);
            expect(revokedUrls.length).toBe(1);
            expect(vm.items.length).toBe(1);
            expect(vm.showCreate).toBe(false);

            // Append 2 more photos while item is selected
            vm.selectedItem = createdItem;
            vm.modalOpen = true;
            await vm.appendPhotosToSelected({
                target: {
                    files: [
                        {name: "p2.jpg", type: "image/jpeg", size: 2048, lastModified: 2},
                        {name: "p3.jpg", type: "image/jpeg", size: 2048, lastModified: 3},
                    ],
                    value: "fake",
                },
            });
            expect(vm.selectedItem.images).toEqual(["u1.jpg", "u2.jpg", "u3.jpg"]);
            expect(vm.modalIndex).toBe(1);
            expect(vm.cardIndex(appendedItem)).toBe(0);
            expect(vm.appendUploadProgress).toBe(0);

            // Rejects unsupported MIME type and over-limit batch client-side
            await vm.appendPhotosToSelected({
                target: {
                    files: [{name: "doc.pdf", type: "application/pdf", size: 512, lastModified: 4}],
                    value: "fake",
                },
            });
            expect(vm.errorMsg).toContain("Only JPEG, PNG, and WebP");

            vm.maxPhotos = 3;
            await vm.appendPhotosToSelected({
                target: {
                    files: [{name: "p4.jpg", type: "image/jpeg", size: 512, lastModified: 5}],
                    value: "fake",
                },
            });
            expect(vm.errorMsg).toContain("already has 3 photos");
        } finally {
            globalWithXhr.XMLHttpRequest = prevXhr;
        }
    });

    test("automatic focus, focus restoration, focus trap, and keyboard shortcuts work", async () => {
        const {vm, mockDoc} = loadClientApp(async () => new Response("{}"));
        const makeDomStub = () => ({
            setAttribute: () => {
            },
            addEventListener: () => {
            },
            append: () => {
            },
            appendChild: () => {
            },
            style: {},
        });
        Object.assign(mockDoc, {
            createElement: () => makeDomStub(),
            createDocumentFragment: () => makeDomStub(),
        });
        const focusLog: string[] = [];
        const selectLog: string[] = [];

        const makeFocusable = (id: string, extra: Record<string, unknown> = {}) => ({
            id,
            hidden: false,
            disabled: false,
            isConnected: true,
            value: "",
            classList: {
                add: () => {
                },
                remove: () => {
                },
                toggle: () => {
                },
            },
            closest: () => null,
            focus: () => {
                focusLog.push(id);
                (mockDoc as Record<string, unknown>).activeElement = node;
            },
            select: () => {
                selectLog.push(id);
            },
            getBoundingClientRect: () => ({left: 0, top: 0, width: 200, height: 100, bottom: 100}),
            getAnimations: () => [],
            ...extra,
        });

        let node: Record<string, unknown>;
        const searchInput = (node = makeFocusable("search-input"));
        const loginOpenBtn = makeFocusable("login-open-btn");
        const createOpenBtn = makeFocusable("create-open-btn");
        const loginPass = makeFocusable("pass");
        const loginCancelBtn = makeFocusable("login-cancel-btn");
        const createTitle = makeFocusable("title");
        const detailCloseBtn = makeFocusable("detail-close-btn");
        const detailDeleteBtn = makeFocusable("detail-delete-btn", {hidden: true});

        const makeSheet = (id: string, focusables: unknown[]) => ({
            id,
            contains: (el: unknown) => focusables.includes(el),
            querySelectorAll: () => focusables,
            focus: () => {
                focusLog.push(id);
                (mockDoc as Record<string, unknown>).activeElement = null;
            },
            getBoundingClientRect: () => ({left: 50, top: 40, width: 600, height: 400, bottom: 440}),
            getAnimations: () => [],
        });

        const detailSheet = makeSheet("detail-sheet", [detailCloseBtn, detailDeleteBtn]);
        const loginSheet = makeSheet("login-sheet", [loginPass, loginCancelBtn]);
        const createSheet = makeSheet("create-sheet", [createTitle]);

        const detailOverlay = {hidden: true, getAnimations: () => []};
        const loginOverlay = {hidden: true, getAnimations: () => []};
        const createOverlay = {hidden: true, getAnimations: () => []};

        vm.dom = {
            searchInput,
            searchClearBtn: {hidden: true},
            loginOpenBtn,
            createOpenBtn,
            loginOverlay,
            loginSheet,
            loginPass,
            loginError: {hidden: true, textContent: ""},
            createOverlay,
            createSheet,
            createTitle,
            createError: {hidden: true, textContent: ""},
            clearPhotosBtn: {hidden: true},
            dropzoneSub: {textContent: ""},
            previewGrid: {
                hidden: true, replaceChildren: () => {
                }
            },
            uploadProgressWrap: {hidden: true},
            uploadProgressBar: {value: 0},
            uploadProgressLabel: {textContent: ""},
            createCancelBtn: {disabled: false},
            createSubmitBtn: {disabled: false, textContent: ""},
            dropzone: {
                classList: {
                    toggle: () => {
                    }
                }
            },
            detailOverlay,
            detailSheet,
            detailCategory: {textContent: ""},
            detailDate: {textContent: ""},
            detailTitle: {textContent: ""},
            detailLocation: {textContent: ""},
            detailDescription: {textContent: ""},
            detailCarousel: {hidden: false},
            detailPrevBtn: {hidden: false},
            detailNextBtn: {hidden: false},
            detailCounter: {hidden: false, textContent: ""},
            detailThumbs: {
                hidden: false, replaceChildren: () => {
                }, appendChild: () => {
                }, querySelectorAll: () => []
            },
            detailTrack: {
                classList: {
                    add: () => {
                    }, remove: () => {
                    }
                },
                style: {},
                offsetWidth: 0,
                replaceChildren: () => {
                },
                appendChild: () => {
                },
                querySelectorAll: () => [],
            },
            detailAppendWrap: {hidden: true},
            detailSlotsLeft: {textContent: ""},
            detailAppendInput: {disabled: false},
            detailAppendStatus: {hidden: true},
            detailFullLink: {hidden: true, href: ""},
            detailDeleteBtn,
            detailError: {hidden: true, textContent: ""},
        };

        // '/' focuses & selects search when not in editable input
        let prevented = false;
        vm.handleKeydown({
            key: "/", preventDefault: () => {
                prevented = true;
            }
        });
        expect(prevented).toBe(true);
        expect(focusLog.at(-1)).toBe("search-input");
        expect(selectLog.at(-1)).toBe("search-input");

        // '/' does NOT steal focus when typing inside an INPUT
        prevented = false;
        vm.handleKeydown({
            key: "/",
            target: {tagName: "INPUT"},
            preventDefault: () => {
                prevented = true;
            },
        });
        expect(prevented).toBe(false);

        // Cmd/Ctrl+K focuses search even from an input
        vm.handleKeydown({
            key: "k",
            ctrlKey: true,
            target: {tagName: "INPUT"},
            preventDefault: () => {
                prevented = true;
            },
        });
        expect(prevented).toBe(true);
        expect(focusLog.at(-1)).toBe("search-input");

        // Opening login modal focuses #pass; closing restores focus
        (mockDoc as Record<string, unknown>).activeElement = loginOpenBtn;
        vm.openAdminLogin();
        expect(focusLog.at(-1)).toBe("pass");
        // Tab wraps inside login sheet
        (mockDoc as Record<string, unknown>).activeElement = loginCancelBtn;
        vm.handleKeydown({
            key: "Tab", preventDefault: () => {
            }
        });
        expect(focusLog.at(-1)).toBe("pass");
        vm.closeLoginModal();
        expect(focusLog.at(-1)).toBe("login-open-btn");

        // Opening create modal auto-focuses #title; closing restores focus
        (mockDoc as Record<string, unknown>).activeElement = createOpenBtn;
        vm.openCreateModal();
        expect(focusLog.at(-1)).toBe("title");
        vm.closeCreateModal();
        expect(focusLog.at(-1)).toBe("create-open-btn");

        // Single-photo item hides detailCounter; multi-photo item supports Home/End
        const singlePhotoItem = {
            id: "single-1",
            title: "Hat",
            category: "Clothing",
            location: "Quad",
            description: "Green",
            images: ["only.jpg"],
            created_at: "2026-12-01T12:00:00.000Z",
        };
        vm.openItem(singlePhotoItem);
        expect(vm.dom.detailCounter.hidden).toBe(true);
        expect(focusLog.at(-1)).toBe("detail-sheet");
        vm.closeItem();
        await new Promise((r) => setTimeout(r, 300));

        const multiPhotoItem = {
            ...singlePhotoItem,
            id: "multi-1",
            images: ["1.jpg", "2.jpg", "3.jpg"],
        };
        const cardBtn = makeFocusable("card-multi-1");
        vm.openItem(multiPhotoItem, {currentTarget: cardBtn});
        expect(vm.dom.detailCounter.hidden).toBe(false);
        vm.handleKeydown({
            key: "End", preventDefault: () => {
            }
        });
        expect(vm.modalIndex).toBe(2);
        vm.handleKeydown({
            key: "Home", preventDefault: () => {
            }
        });
        expect(vm.modalIndex).toBe(0);
        vm.closeItem();
        await new Promise((r) => setTimeout(r, 300));
        expect(focusLog.at(-1)).toBe("card-multi-1");
    });

    test("empty state distinguishes no listings currently vs no matching listings vs fetch error", async () => {
        let shouldFail = false;
        const {vm} = loadClientApp(async () => {
            if (shouldFail) {
                throw new Error("Network unavailable");
            }
            return Response.json({
                items: [],
                total: 0,
                hasMore: false,
                queryMs: 0.4,
            });
        });

        const emptyTitle = {textContent: ""};
        const emptyBody = {textContent: ""};
        const emptySearchIcon = {hidden: true};
        const emptyBoxIcon = {hidden: false};
        const emptyClearBtn = {hidden: true};
        const emptyState = {hidden: true};

        vm.dom = {
            skeletonGrid: {hidden: false},
            gridStage: {getBoundingClientRect: () => ({height: 0}), getAnimations: () => []},
            emptyState,
            emptySearchIcon,
            emptyBoxIcon,
            emptyTitle,
            emptyBody,
            emptyClearBtn,
            itemsGrid: {
                hidden: true, children: [], classList: {
                    remove: () => {
                    }
                }
            },
            loadingLabel: {hidden: false},
            statsCounts: {hidden: true},
            shownCount: {textContent: ""},
            totalCount: {textContent: ""},
            queryMsPill: {hidden: true, textContent: ""},
            resetFiltersBtn: {hidden: true},
            loadMoreWrap: {hidden: true},
            loadMoreBtn: {disabled: false, textContent: ""},
        };

        // No filters and no items -> "No listings currently"
        await vm.fetchItems(true);
        expect(emptyState.hidden).toBe(false);
        expect(emptyTitle.textContent).toBe("No listings currently");
        expect(emptyBoxIcon.hidden).toBe(false);
        expect(emptySearchIcon.hidden).toBe(true);
        expect(emptyClearBtn.hidden).toBe(true);

        // Active search filter with 0 results -> "No matching listings"
        vm.search = "umbrella";
        await vm.fetchItems(true);
        expect(emptyTitle.textContent).toBe("No matching listings");
        expect(emptySearchIcon.hidden).toBe(false);
        expect(emptyBoxIcon.hidden).toBe(true);
        expect(emptyClearBtn.hidden).toBe(false);

        // Fetch error -> "Could not load listings"
        shouldFail = true;
        await vm.fetchItems(true);
        expect(emptyTitle.textContent).toBe("Could not load listings");
        expect(emptyBody.textContent).toBe("Network unavailable");
        expect(emptyClearBtn.hidden).toBe(true);
    });

    test("stale session validation, config sync, edit, photo removal, claim delay, inline delete confirm, and deep-link copy work", async () => {
        let itemState = {
            id: "item-99",
            title: "Silver Bottle",
            category: "Bags & Bottles",
            location: "Library",
            description: "Scratched cap",
            status: "Unclaimed" as "Unclaimed" | "Claimed",
            claimed_at: null as string | null,
            images: ["p1.jpg", "p2.jpg"],
            created_at: "2026-12-01T12:00:00.000Z",
        };
        let nextPatchUnauthorized = false;

        const {vm, mockWindow, mockDoc, sessionStorage} = loadClientApp(
            async (url: string, init?: RequestInit) => {
                if (url === "/api/session") {
                    return Response.json({authenticated: false});
                }
                if (url === "/api/config") {
                    return Response.json({
                        appName: "Campus Drop",
                        appSubtitle: "Lost & Found",
                        campusName: "Test College",
                        categories: ["Tech", "Bags & Bottles", "Other"],
                        maxFilesPerItem: 6,
                        maxUploadMb: 25,
                        pageSize: 20,
                        claimDeleteDelayHours: 24,
                    });
                }
                if (url === "/api/items/item-99" && (!init?.method || init.method === "GET")) {
                    return Response.json(itemState);
                }
                if (url === "/api/items/item-99" && init?.method === "PATCH") {
                    if (nextPatchUnauthorized) {
                        return Response.json({error: "Unauthorized"}, {status: 401});
                    }
                    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
                    itemState = {
                        ...itemState,
                        title: (body.title as string) ?? itemState.title,
                        category: (body.category as string) ?? itemState.category,
                        location: (body.location as string) ?? itemState.location,
                        description: (body.description as string) ?? itemState.description,
                        status: (body.status as "Unclaimed" | "Claimed") ?? itemState.status,
                        claimed_at:
                            body.status === "Claimed"
                                ? new Date().toISOString()
                                : body.status === "Unclaimed"
                                    ? null
                                    : itemState.claimed_at,
                    };
                    return Response.json(itemState);
                }
                if (url === "/api/items/item-99/photos/p1.jpg" && init?.method === "DELETE") {
                    itemState = {
                        ...itemState,
                        images: itemState.images.filter((x) => x !== "p1.jpg"),
                    };
                    return Response.json(itemState);
                }
                if (url === "/api/items/item-99" && init?.method === "DELETE") {
                    return new Response(null, {status: 204});
                }
                if (url.startsWith("/api/stats")) {
                    return Response.json({totalItems: 1, totalPhotos: 1, categories: {}});
                }
                return Response.json({items: [itemState], total: 1, hasMore: false, queryMs: 0.5});
            },
        );

        const replacedUrls: string[] = [];
        mockWindow.location = {
            href: "http://localhost:3000/?item=item-99",
            search: "?item=item-99",
        };
        mockWindow.history = {
            replaceState: (_state: unknown, _title: string, nextUrl: string) => {
                replacedUrls.push(nextUrl);
                const parsed = new URL(nextUrl);
                mockWindow.location.href = parsed.toString();
                mockWindow.location.search = parsed.search;
            },
        };

        const copiedTexts: string[] = [];
        const prevNav = (globalThis as { navigator?: unknown }).navigator;
        (globalThis as { navigator?: unknown }).navigator = {
            clipboard: {
                writeText: async (text: string) => {
                    copiedTexts.push(text);
                },
            },
        };

        try {
            const makeDomStub = () => ({
                setAttribute: () => {
                },
                addEventListener: () => {
                },
                append: () => {
                },
                appendChild: () => {
                },
                style: {},
            });
            Object.assign(mockDoc, {
                createElement: () => makeDomStub(),
                createDocumentFragment: () => makeDomStub(),
            });
            const copyClasses = new Set<string>();
            const copyBtn = {
                offsetWidth: 100,
                classList: {
                    add: (c: string) => copyClasses.add(c),
                    remove: (c: string) => copyClasses.delete(c),
                    contains: (c: string) => copyClasses.has(c),
                },
            };
            const copyLabel = {textContent: "Copy Link"};
            const deleteBtn = {
                hidden: false,
                disabled: false,
                textContent: "",
                getAnimations: () => [],
                animate: () => ({}),
            };
            const deleteConfirm = {
                hidden: true,
                getAnimations: () => [],
                animate: () => {
                    const anim = {onfinish: null as null | (() => void), oncancel: null};
                    setTimeout(() => anim.onfinish?.(), 10);
                    return anim;
                },
            };
            const deleteConfirmBtn = {disabled: false, textContent: "Yes, Remove"};
            const deleteCancelBtn = {
                disabled: false, focus: () => {
                }
            };
            const editBtnAnims: unknown[] = [];
            const saveBtnAnims: unknown[] = [];
            const claimBtnAnims: unknown[] = [];
            let editModeRect = false;

            let trackRebuildCount = 0;
            let sheetScrolledTo = -1;
            const detailSheetObj = {
                scrollTop: 0,
                scrollTo: (opts: { top?: number }) => {
                    sheetScrolledTo = opts.top ?? 0;
                },
                getBoundingClientRect: () => ({left: 0, top: 0, bottom: 500, width: 500, height: 500}),
                getAnimations: () => [],
            };
            vm.dom = {
                brandTitle: {textContent: ""},
                brandSubtitle: {textContent: ""},
                brandLogo: {alt: ""},
                categoryFilter: {
                    value: "", options: [{value: ""}], remove: () => {
                    }, appendChild: () => {
                    }
                },
                createCategory: {
                    value: "", replaceChildren: () => {
                    }, appendChild: () => {
                    }
                },
                detailEditCategory: {
                    value: "", replaceChildren: () => {
                    }, appendChild: () => {
                    }
                },
                maxPhotosLabel: {textContent: ""},
                maxUploadMbLabel: {textContent: ""},
                loginOpenBtn: {hidden: false},
                adminActions: {hidden: true},
                createOpenBtn: {
                    focus: () => {
                    }
                },
                toolbar: {querySelectorAll: () => []},
                clearPhotosBtn: {hidden: true},
                dropzoneSub: {textContent: ""},
                previewGrid: {
                    hidden: true, replaceChildren: () => {
                    }
                },
                detailOverlay: {hidden: true, getAnimations: () => []},
                detailSheet: detailSheetObj,
                detailCategory: {textContent: ""},
                detailStatusBadge: {textContent: "", className: ""},
                detailDate: {textContent: ""},
                detailCopyLinkBtn: copyBtn,
                detailCopyLinkLabel: copyLabel,
                detailTitle: {textContent: ""},
                detailLocation: {textContent: ""},
                detailDescription: {textContent: ""},
                detailContent: {
                    hidden: false, animate: () => {
                    }
                },
                detailEditForm: {
                    hidden: true,
                    animate: () => {
                    },
                    getBoundingClientRect: () => ({top: 220, bottom: 420}),
                },
                detailEditTitle: {
                    value: "", focus: () => {
                    }
                },
                detailEditLocation: {value: ""},
                detailEditDescription: {value: ""},
                detailEditBtn: {
                    textContent: "",
                    disabled: false,
                    focus: () => {
                    },
                    getAnimations: () => [],
                    getBoundingClientRect: () => ({left: 0, top: 0, width: 110, height: 36}),
                    animate: (kf: unknown) => {
                        editBtnAnims.push(kf);
                        return {};
                    },
                },
                detailEditSaveBtn: {
                    hidden: true,
                    textContent: "",
                    disabled: false,
                    getAnimations: () => [],
                    getBoundingClientRect: () => ({left: 120, top: 0, width: 120, height: 36}),
                    animate: (kf: unknown) => {
                        saveBtnAnims.push(kf);
                        return {};
                    },
                },
                detailAdminBar: {
                    hidden: true,
                    querySelectorAll: () => [],
                    getBoundingClientRect: () => ({left: 0, top: 630, bottom: 670, width: 400, height: 36}),
                },
                detailClaimBtn: {
                    textContent: "",
                    disabled: false,
                    classList: {
                        toggle: () => {
                        }
                    },
                    getAnimations: () => [],
                    getBoundingClientRect: () => ({
                        left: editModeRect ? 250 : 120,
                        top: 0,
                        width: 130,
                        height: 36,
                    }),
                    animate: (kf: unknown) => {
                        claimBtnAnims.push(kf);
                        return {};
                    },
                },
                detailCarousel: {hidden: false},
                detailTrack: {
                    classList: {
                        add: () => {
                        }, remove: () => {
                        }
                    },
                    style: {},
                    offsetWidth: 0,
                    replaceChildren: () => {
                        trackRebuildCount += 1;
                    },
                    appendChild: () => {
                    },
                    querySelectorAll: () => [],
                },
                detailPrevBtn: {hidden: false},
                detailNextBtn: {hidden: false},
                detailCounter: {hidden: false, textContent: ""},
                detailThumbs: {
                    hidden: false, replaceChildren: () => {
                    }, appendChild: () => {
                    }, querySelectorAll: () => []
                },
                detailAppendWrap: {
                    hidden: true,
                    getBoundingClientRect: () => ({top: 680, bottom: 730, height: 50}),
                },
                detailAppendLabel: {hidden: false},
                detailSlotsLeft: {textContent: ""},
                detailAppendInput: {disabled: false},
                detailAppendStatus: {hidden: true, textContent: ""},
                detailFullLink: {hidden: true, href: "", textContent: ""},
                detailDeleteArea: {
                    hidden: true,
                    querySelectorAll: () => [],
                    getBoundingClientRect: () => ({top: 740, bottom: 790, height: 50}),
                },
                detailDeleteBtn: deleteBtn,
                detailDeleteConfirm: deleteConfirm,
                detailDeleteCancelBtn: deleteCancelBtn,
                detailDeleteConfirmBtn: deleteConfirmBtn,
                detailError: {hidden: true, textContent: ""},
                emptyState: {hidden: true},
                emptySearchIcon: {hidden: true},
                emptyBoxIcon: {hidden: false},
                emptyTitle: {textContent: ""},
                emptyBody: {textContent: ""},
                emptyClearBtn: {hidden: true},
                skeletonGrid: {hidden: true},
                itemsGrid: {
                    hidden: false, children: [], classList: {
                        remove: () => {
                        }
                    }
                },
                loadingLabel: {hidden: true},
                statsCounts: {hidden: false},
                shownCount: {textContent: ""},
                totalCount: {textContent: ""},
                queryMsPill: {hidden: true, textContent: ""},
                resetFiltersBtn: {hidden: true},
                loadMoreWrap: {hidden: true},
                loadMoreBtn: {disabled: false, textContent: ""},
            };

            // 1. Stale session cleared by validateSession()
            vm.token = "stale-tok";
            sessionStorage.setItem("dd_token", "stale-tok");
            await vm.validateSession();
            expect(vm.token).toBe("");
            expect(sessionStorage.getItem("dd_token")).toBeNull();

            // 2. Centralized config updates client limits & branding (title stays baseTitle)
            await vm.fetchConfig();
            expect(vm.maxPhotos).toBe(6);
            expect(vm.maxUploadMb).toBe(25);
            expect(vm.pageSize).toBe(20);
            expect(vm.claimDeleteDelayHours).toBe(24);
            expect(vm.dom.brandTitle.textContent).toBe("Campus Drop");
            expect(mockDoc.title).toBe("Campus Drop");

            // 3. Deep link opens item, updates title to "Base — Item Title", & preserves photo index in gallery link
            await vm.openDeepLinkedItem();
            expect(vm.modalOpen).toBe(true);
            expect(vm.selectedItem?.id).toBe("item-99");
            expect(mockDoc.title).toBe("Campus Drop \u2014 Silver Bottle");
            expect(vm.dom.detailFullLink.href).toBe("/gallery?item=item-99&photo=0");
            expect(vm.dom.detailFullLink.textContent).toBe("Open Full Photos in New Tab");
            vm.nextModalImage();
            expect(vm.dom.detailFullLink.href).toBe("/gallery?item=item-99&photo=1");
            vm.prevModalImage();

            await vm.copySelectedItemLink();
            expect(copiedTexts[0]).toContain("item=item-99");
            expect(copyClasses.has("is-copied")).toBe(true);
            expect(copyLabel.textContent).toBe("Copied");

            // 4. Admin edit (opens space between Edit & Claim + scrolls into view), photo removal, claim without track flicker
            vm.token = "valid-admin";
            vm.items = [itemState];
            vm.renderDetailModal();
            const rebuildsAfterLogin = trackRebuildCount;

            const origSyncDetailAdmin = vm.syncDetailAdminUi.bind(vm);
            vm.syncDetailAdminUi = () => {
                editModeRect = vm.isEditingItem;
                origSyncDetailAdmin();
            };

            vm.openItemEdit();
            expect(vm.isEditingItem).toBe(true);
            expect(vm.dom.detailEditSaveBtn.hidden).toBe(false);
            expect(editBtnAnims.length).toBe(0);
            expect(saveBtnAnims.length).toBe(1);
            expect(claimBtnAnims.length).toBe(1);
            expect((claimBtnAnims[0] as Array<{ transform: string }>)[0]?.transform).toContain("-130.0px");
            // Scrolls down far enough to include add-photos, open-full-photos & delete area (790 - (500 - 28) = 318, clamped by maxShift 220 - 16 = 204)
            expect(sheetScrolledTo).toBe(204);

            vm.dom.detailEditTitle.value = "Gold Bottle";
            await vm.saveItemEdit();
            expect(vm.isEditingItem).toBe(false);
            expect(vm.dom.detailEditSaveBtn.hidden).toBe(true);
            expect(vm.selectedItem.title).toBe("Gold Bottle");
            expect(mockDoc.title).toBe("Campus Drop \u2014 Gold Bottle");
            // Editing text does not rebuild/flicker carousel DOM
            expect(trackRebuildCount).toBe(rebuildsAfterLogin);

            // Removing down to 1 photo rebuilds track and keeps thumbnail strip visible for admin X button
            await vm.removePhotoFromSelected("p1.jpg");
            expect(vm.selectedItem.images).toEqual(["p2.jpg"]);
            expect(vm.dom.detailThumbs.hidden).toBe(false);
            expect(vm.dom.detailFullLink.textContent).toBe("Open Full Photo in New Tab");
            const rebuildsAfterPhotoDel = trackRebuildCount;

            // Unclaimed -> combined delete button disabled with disclaimer; Claimed within 24h -> countdown text, zero track rebuild
            expect(deleteBtn.disabled).toBe(true);
            expect(deleteBtn.textContent).toContain("Mark Claimed");
            await vm.toggleItemClaimed();
            expect(vm.selectedItem.status).toBe("Claimed");
            expect(trackRebuildCount).toBe(rebuildsAfterPhotoDel);
            expect(deleteBtn.disabled).toBe(true);
            expect(deleteBtn.textContent).toContain("Remove Unlocks in");

            // Once delay is 0 -> combined delete button unlocks and inline animated confirm toggles cleanly
            vm.claimDeleteDelayHours = 0;
            vm.syncDetailAdminUi();
            expect(deleteBtn.disabled).toBe(false);
            expect(deleteBtn.textContent).toBe("Remove Listing");
            vm.beginDeleteConfirm();
            expect(vm.confirmingDelete).toBe(true);
            expect(deleteConfirm.hidden).toBe(false);

            vm.cancelDeleteConfirm();
            expect(vm.confirmingDelete).toBe(false);
            expect(deleteBtn.hidden).toBe(false);

            vm.beginDeleteConfirm();
            await vm.removeItem("item-99");
            expect(vm.modalOpen).toBe(false);
            expect(vm.items.length).toBe(0);
            expect(replacedUrls.at(-1)).not.toContain("item=item-99");
            expect(mockDoc.title).toBe("Campus Drop");

            // 5. 401 on mutation clears token
            vm.token = "expired-tok";
            vm.selectedItem = itemState;
            nextPatchUnauthorized = true;
            await vm.toggleItemClaimed();
            expect(vm.token).toBe("");
            expect(vm.errorMsg).toContain("Session expired");
        } finally {
            (globalThis as { navigator?: unknown }).navigator = prevNav;
        }
    });

    test("gallery.js closes tab on Escape and Back button, and renders clickable dots", async () => {
        const galleryJs = readFileSync(join(PUBLIC_DIR, "scripts", "gallery.js"), "utf8");
        const apiJs = readFileSync(join(PUBLIC_DIR, "scripts", "api.js"), "utf8");
        const carouselJs = readFileSync(join(PUBLIC_DIR, "scripts", "carousel.js"), "utf8");
        const storage = createStorage();
        const listeners = new Map<string, Array<(evt: unknown) => void>>();
        let closeCalls = 0;

        const makeStub = (id = "") => {
            const node: Record<string, any> = {
                id,
                hidden: false,
                style: {},
                children: [] as unknown[],
                classList: {
                    active: false,
                    add: () => {
                    },
                    remove: () => {
                    },
                    toggle: (_c: string, f: boolean) => {
                        node.classList.active = f;
                    },
                },
                setAttribute: () => {
                },
                append: (...items: unknown[]) => {
                    for (const item of items) {
                        const obj = item as { id?: string; children?: unknown[] };
                        if (obj?.id === "frag" && Array.isArray(obj.children)) {
                            node.children.push(...obj.children);
                        } else {
                            node.children.push(item);
                        }
                    }
                },
                appendChild: (c: unknown) => {
                    node.append(c);
                    return c;
                },
                replaceChildren: () => {
                    node.children = [];
                },
                querySelectorAll: () => node.children,
                addEventListener: (type: string, fn: (evt: unknown) => void) => {
                    const list = listeners.get(`${id}:${type}`) ?? [];
                    list.push(fn);
                    listeners.set(`${id}:${type}`, list);
                },
            };
            return node;
        };

        const els = new Map<string, Record<string, any>>();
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
            els.set(id, makeStub(id));
        }

        const mockWin: Record<string, any> = {
            closed: false,
            close: () => {
                closeCalls += 1;
                mockWin.closed = true;
            },
            history: {
                length: 1, replaceState: () => {
                }, back: () => {
                }
            },
            location: {
                href: "http://localhost:3000/gallery?item=g-1&photo=1",
                search: "?item=g-1&photo=1",
                assign: () => {
                },
            },
            matchMedia: () => ({
                matches: false, addEventListener: () => {
                }
            }),
            addEventListener: (type: string, fn: (evt: unknown) => void) => {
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
            createElement: () => makeStub("el"),
            createDocumentFragment: () => makeStub("frag"),
        };

        const factory = new Function(
            "window",
            "document",
            "localStorage",
            "fetch",
            `${themeJs}; ${apiJs}; ${carouselJs}; ${galleryJs}; return galleryViewer;`,
        );
        const viewer = factory(mockWin, mockDoc, storage, async (url: string) => {
            if (url === "/api/config") {
                return Response.json({appName: "Dolphin Drop"});
            }
            return Response.json({
                id: "g-1",
                title: "Blue Umbrella",
                images: ["1.jpg", "2.jpg", "3.jpg"],
            });
        })();

        await viewer.init();
        expect(mockDoc.title).toBe("Dolphin Drop \u2014 Blue Umbrella");
        expect(viewer.index).toBe(1);
        const dotNodes = els.get("gallery-dots")!.children as Array<{ id: string }>;
        expect(dotNodes.length).toBe(3);

        // Clicking dot 3 skips to index 2
        listeners.get("el:click")?.[2]?.({});
        expect(viewer.index).toBe(2);

        // Escape triggers closeTab()
        let escPrevented = false;
        listeners.get("win:keydown")?.forEach((fn) =>
            fn({
                key: "Escape", preventDefault: () => {
                    escPrevented = true;
                }
            }),
        );
        expect(escPrevented).toBe(true);
        expect(closeCalls).toBe(1);

        // Back button also triggers closeTab()
        listeners.get("gallery-back-btn:click")?.forEach((fn) => fn({}));
        expect(closeCalls).toBe(2);
    });
});
