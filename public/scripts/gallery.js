/**
 * Creates the fullscreen photo gallery viewer controller used on `/gallery`.
 *
 * @returns {Record<string, any>} Gallery viewer state and lifecycle methods.
 */
function galleryViewer() {
    return {
        /** Fallback page title prefix before `/api/config` loads. */
        baseTitle: "Dolphin Drop",
        /**
         * Loaded listing record whose photos are displayed.
         * @type {ItemRecord | null}
         */
        item: null,
        /** Zero-based index of the currently displayed photo. */
        index: 0,
        /**
         * Active touch swipe tracking state (or `null` when no touch gesture is active).
         */
        touch: null,
        /**
         * Cached DOM element references.
         * @type {Record<string, any> | null}
         */
        dom: null,

        /**
         * Initializes DOM bindings, system theme listener, event handlers, and loads the target item.
         *
         * @returns {Promise<void>}
         */
        async init() {
            const byId = (id) => document.getElementById(id);
            this.dom = {
                error: byId("gallery-error"),
                errorMsg: byId("gallery-error-msg"),
                viewer: byId("gallery-viewer"),
                stage: byId("gallery-stage"),
                backBtn: byId("gallery-back-btn"),
                track: byId("gallery-track"),
                prevBtn: byId("gallery-prev-btn"),
                nextBtn: byId("gallery-next-btn"),
                dots: byId("gallery-dots"),
            };

            const media = window.matchMedia("(prefers-color-scheme: dark)");
            media.addEventListener("change", () => {
                const pref = localStorage.getItem("dd_theme") ?? "system";
                if (pref === "system") applyTheme("system");
            });

            this.bindEvents();

            const params = new URLSearchParams(window.location.search);
            const itemId = params.get("item")?.trim() ?? "";
            const rawPhoto = Number(params.get("photo") ?? 0);

            try {
                const [cfg, rawItem] = await Promise.all([
                    apiJson("/api/config").catch(() => null),
                    itemId ? apiJson(`/api/items/${encodeURIComponent(itemId)}`) : null,
                ]);
                const item = /** @type {ItemRecord | null} */ (rawItem);
                if (cfg?.appName) {
                    this.baseTitle = cfg.appName;
                }
                if (!item || !Array.isArray(item.images) || item.images.length === 0) {
                    this.showError(
                        item
                            ? "This listing does not have any photos."
                            : "This listing could not be found.",
                    );
                    return;
                }

                this.item = item;
                const maxIdx = item.images.length - 1;
                this.index = Number.isFinite(rawPhoto)
                    ? Math.max(0, Math.min(maxIdx, Math.floor(rawPhoto)))
                    : 0;
                this.render();
            } catch {
                this.showError("This listing could not be found.");
            }
        },

        /**
         * Attaches click, touch swipe, and keyboard navigation listeners for the gallery viewer.
         *
         * @returns {void}
         */
        bindEvents() {
            const d = this.dom;
            d.backBtn?.addEventListener("click", () => this.closeTab());
            d.prevBtn.addEventListener("click", () => this.step(-1));
            d.nextBtn.addEventListener("click", () => this.step(1));

            d.stage.addEventListener(
                "touchstart",
                (evt) => {
                    const touch = evt.changedTouches?.[0];
                    this.touch = touch
                        ? {x: touch.clientX, y: touch.clientY ?? 0, dragging: false}
                        : null;
                },
                {passive: true},
            );
            d.stage.addEventListener(
                "touchmove",
                (evt) => {
                    const imgs = this.item?.images;
                    if (!imgs || imgs.length <= 1 || !this.touch) return;
                    const touch = evt.changedTouches?.[0];
                    if (!touch) return;
                    updateTrackSwipeDrag(
                        d.track,
                        this.touch,
                        touch,
                        this.index,
                        imgs.length,
                    );
                },
                {passive: true},
            );
            d.stage.addEventListener(
                "touchend",
                (evt) => {
                    const start = this.touch;
                    this.touch = null;
                    d.track.classList.remove("is-dragging");
                    const dir = detectSwipeDirection(
                        start?.x ?? null,
                        evt.changedTouches?.[0]?.clientX,
                        40,
                    );
                    if (dir !== 0) {
                        this.step(dir);
                    } else {
                        resetTrackPosition(d.track, this.index);
                    }
                },
                {passive: true},
            );
            d.stage.addEventListener(
                "touchcancel",
                () => {
                    this.touch = null;
                    resetTrackPosition(d.track, this.index);
                },
                {passive: true},
            );

            window.addEventListener("keydown", (evt) => {
                if (evt.key === "Escape") {
                    evt.preventDefault();
                    this.closeTab();
                    return;
                }
                if (!this.item?.images?.length) return;
                if (
                    evt.key === "ArrowLeft" &&
                    !evt.altKey &&
                    !evt.ctrlKey &&
                    !evt.metaKey
                ) {
                    this.step(-1);
                } else if (
                    evt.key === "ArrowRight" &&
                    !evt.altKey &&
                    !evt.ctrlKey &&
                    !evt.metaKey
                ) {
                    this.step(1);
                } else if (evt.key === "Home" && this.item.images.length > 1) {
                    evt.preventDefault();
                    this.setIndex(0);
                } else if (evt.key === "End" && this.item.images.length > 1) {
                    evt.preventDefault();
                    this.setIndex(this.item.images.length - 1);
                }
            });
        },

        /**
         * Attempts to close the gallery tab, falling back to browser history or navigating back to the listing.
         *
         * @returns {void}
         */
        closeTab() {
            window.close();
            const backHref = this.item?.id
                ? `/?item=${encodeURIComponent(this.item.id)}`
                : "/";
            setTimeout(() => {
                if (!window.closed) {
                    if (window.history.length > 1) {
                        window.history.back();
                    } else {
                        window.location.assign(backHref);
                    }
                }
            }, 80);
        },

        /**
         * Displays the gallery error state with a message and hides the viewer stage.
         *
         * @param {string} message - User-facing error text.
         * @returns {void}
         */
        showError(message) {
            const d = this.dom;
            document.title = this.baseTitle;
            d.errorMsg.textContent = message;
            d.error.hidden = false;
            d.viewer.hidden = true;
        },

        /**
         * Renders full-size image slides and navigation dots for the loaded listing.
         *
         * @returns {void}
         */
        render() {
            const d = this.dom;
            const item = this.item;
            const imgs = item.images;
            const multi = imgs.length > 1;

            document.title = `${this.baseTitle} \u2014 ${item.title}`;
            d.viewer.hidden = false;
            d.error.hidden = true;
            d.prevBtn.hidden = !multi;
            d.nextBtn.hidden = !multi;
            d.dots.hidden = !multi;

            d.track.replaceChildren();
            const trackFrag = document.createDocumentFragment();
            imgs.forEach((img, idx) => {
                trackFrag.appendChild(
                    createEl(
                        "div",
                        {className: "modal-slide"},
                        createEl("img", {
                            alt: `${item.title} — photo ${idx + 1} of ${imgs.length}`,
                            className: "detail-img",
                            decoding: "async",
                            loading: Math.abs(idx - this.index) <= 1 ? "eager" : "lazy",
                            src: `/uploads/${img}`,
                        }),
                    ),
                );
            });
            d.track.appendChild(trackFrag);

            d.dots.replaceChildren();
            if (multi) {
                const dotsFrag = document.createDocumentFragment();
                imgs.forEach((_, idx) => {
                    const dot = createEl("button", {
                        "aria-label": `View photo ${idx + 1}`,
                        className: idx === this.index ? "dot is-active" : "dot",
                        type: "button",
                    });
                    dot.addEventListener("click", () => this.setIndex(idx));
                    dotsFrag.appendChild(dot);
                });
                d.dots.appendChild(dotsFrag);
            }

            this.syncActive(false);
        },

        /**
         * Clamps and activates a specific slide index with transition animation.
         *
         * @param {number} idx - Target zero-based slide index.
         * @returns {void}
         */
        setIndex(idx) {
            const len = this.item?.images?.length ?? 0;
            if (!len) return;
            this.index = Math.max(0, Math.min(len - 1, idx));
            this.syncActive(true);
        },

        /**
         * Steps the active slide by `delta` with wrap-around.
         *
         * @param {number} delta - Step offset (`-1` or `1`).
         * @returns {void}
         */
        step(delta) {
            const len = this.item?.images?.length ?? 0;
            if (!len) return;
            this.setIndex(stepIndex(this.index, len, delta));
        },

        /**
         * Updates the carousel track transform, active dot indicator, and URL `photo` parameter.
         *
         * @param {boolean} animate - Whether to animate the slide transition.
         * @returns {void}
         */
        syncActive(animate) {
            const d = this.dom;
            applyCarouselTrackIndex(d.track, this.index, animate);

            const dotBtns = d.dots.querySelectorAll(".dot");
            dotBtns.forEach((btn, i) => {
                btn.classList.toggle("is-active", i === this.index);
            });

            if (typeof window.history?.replaceState === "function") {
                const url = new URL(window.location.href);
                url.searchParams.set("photo", String(this.index));
                window.history.replaceState(null, "", url.toString());
            }
        },
    };
}

if (
    typeof document !== "undefined" &&
    typeof document.addEventListener === "function"
) {
    document.addEventListener("DOMContentLoaded", () => {
        void galleryViewer().init();
    });
}
