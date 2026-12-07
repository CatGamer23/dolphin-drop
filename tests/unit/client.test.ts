import {describe, expect, test} from "bun:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";

const PUBLIC_DIR = join(import.meta.dir, "..", "..", "public");
const html = readFileSync(join(PUBLIC_DIR, "index.html"), "utf8");
const tokensCss = readFileSync(join(PUBLIC_DIR, "styles", "tokens.css"), "utf8");
const cardsCss = readFileSync(join(PUBLIC_DIR, "styles", "cards.css"), "utf8");
const css = [
    tokensCss,
    readFileSync(join(PUBLIC_DIR, "styles", "layout.css"), "utf8"),
    cardsCss,
    readFileSync(join(PUBLIC_DIR, "styles", "modals.css"), "utf8"),
].join("\n");
const appJs = readFileSync(join(PUBLIC_DIR, "scripts", "app.js"), "utf8");
const clientScripts = [
    readFileSync(join(PUBLIC_DIR, "scripts", "api.js"), "utf8"),
    readFileSync(join(PUBLIC_DIR, "scripts", "carousel.js"), "utf8"),
    readFileSync(join(PUBLIC_DIR, "scripts", "uploader.js"), "utf8"),
    appJs,
].join("\n");

function createStorage() {
    const store = new Map<string, string>();
    return {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, String(v)),
        removeItem: (k: string) => store.delete(k),
    };
}

function loadClientApp(
    mockFetch: (url: string, init?: RequestInit) => Promise<Response>,
) {
    const localStorage = createStorage();
    const sessionStorage = createStorage();
    const dataset: Record<string, string> = {};
    const revokedUrls: string[] = [];
    let urlSeq = 0;

    const mockWindow = {
        matchMedia: () => ({
            matches: false,
        }),
        localStorage,
        sessionStorage,
    };

    const mockDoc = {
        documentElement: {dataset},
        querySelector: () => null,
    };

    const mockUrl = {
        createObjectURL: () => `blob:mock-${++urlSeq}`,
        revokeObjectURL: (u: string) => revokedUrls.push(u),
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

    return {vm, mockDoc, dataset, localStorage, sessionStorage, revokedUrls};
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
        expect(html).not.toContain("axios");
        // No inline <script> bodies
        const scriptTags = [
            ...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi),
        ];
        for (const [, , body] of scriptTags) {
            expect(body?.trim()).toBe("");
        }
        // No style="", :style="", or inline on*="" event handlers
        expect(html).not.toMatch(/\s:?style=/i);
        expect(html).not.toMatch(/\son[a-z]+=/i);
        expect(html).toMatch(/<script\b[^>]*src="\/scripts\/app\.js"[^>]*>/i);
        expect(html).toMatch(/<link\b[^>]*href="\/styles\/tokens\.css"[^>]*>/i);
        expect(html).toContain('class="progress-bar"');
    });

    test("CSS defines light/dark themes, scroll-jump prevention, and motion support", () => {
        expect(tokensCss).toContain(':root[data-theme="light"]');
        expect(tokensCss).toContain(':root[data-theme="dark"]');
        expect(tokensCss).toContain("@keyframes cardReveal");
        expect(tokensCss).toContain("@media (prefers-reduced-motion: reduce)");
        expect(css).toContain("overflow-anchor: none");
    });

    test("app.js pre-paint bootstrap resolves light, dark, and system theme preferences", () => {
        const runTheme = (pref: string | null, prefersDark: boolean) => {
            const storage = createStorage();
            if (pref) storage.setItem("dd_theme", pref);
            const dataset: Record<string, string> = {};
            const fn = new Function("localStorage", "window", "document", appJs);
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
        mockDoc.querySelector = () => sheetNode as any;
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
        await new Promise((r) => setTimeout(r, 240));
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
        expect(vm.items.map((x: any) => x.id)).toEqual(["1", "2", "3", "4"]);
        expect(vm.hasMore).toBe(false);
    });
});
