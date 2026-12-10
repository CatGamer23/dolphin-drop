/**
 * Computes a deterministic signature string for a listing card to detect DOM reconciliation changes.
 *
 * @param {ItemRecord} item - Listing record.
 * @returns {string} Null-delimited signature capturing all rendered card fields.
 */
function cardSignature(item) {
    return [
        item.id,
        item.title,
        item.category,
        item.location,
        item.description,
        item.status ?? "Unclaimed",
        item.claimed_at ?? "",
        item.created_at ?? "",
        (item.images ?? []).join(","),
    ].join("\0");
}

/**
 * Creates the listing grid rendering, FLIP reconciliation, infinite scroll, and search/filter mixin.
 *
 * @returns {Record<string, any>} Mixin object merged into {@link dolphinDrop}.
 */
function gridMixin() {
    return {
        /**
         * Registers an `IntersectionObserver` on the bottom sentinel to trigger infinite-scroll loading.
         *
         * @returns {void}
         */
        setupInfiniteScroll() {
            const sentinel = this.dom?.scrollSentinel ?? this.$refs.scrollSentinel;
            if (!sentinel || !("IntersectionObserver" in window)) return;
            this.observer?.disconnect();
            this.observer = new IntersectionObserver(
                (entries) => {
                    if (
                        entries[0]?.isIntersecting &&
                        this.hasMore &&
                        !this.loading &&
                        !this.loadingMore
                    ) {
                        void this.loadMore();
                    }
                },
                {rootMargin: "420px"},
            );
            this.observer.observe(sentinel);
        },

        /**
         * Fetches aggregate listing and photo statistics from `/api/stats`.
         *
         * @returns {Promise<void>}
         */
        async fetchStats() {
            try {
                this.stats = await apiJson("/api/stats");
                this.syncStatsUi();
            } catch {
                // Non-critical summary stats
            }
        },

        /**
         * Updates the total indexed photos pill in the toolbar stats bar.
         *
         * @returns {void}
         */
        syncStatsUi() {
            if (!this.dom) return;
            const count = this.stats.totalPhotos ?? 0;
            this.dom.totalPhotosPill.hidden = count <= 0;
            if (count > 0) {
                this.dom.totalPhotosPill.textContent = `${count.toLocaleString()} indexed photos`;
            }
        },

        /**
         * Synchronizes skeleton loading, empty states, result counters, reset button, and load-more UI.
         *
         * @returns {void}
         */
        syncGridAndStatsUi() {
            if (!this.dom) return;
            const d = this.dom;
            const isInitialLoad =
                !this.hasLoadedOnce && this.loading && this.items.length === 0;
            const isEmpty =
                (!this.loading || this.hasLoadedOnce) && this.items.length === 0;

            const hasActiveFilters = Boolean(
                this.search?.trim() || this.category || this.status,
            );
            d.skeletonGrid.hidden = !isInitialLoad;
            d.emptyState.hidden = !isEmpty;
            const emptyTitle = d.emptyTitle ?? d.emptyState.querySelector?.("h2");
            const emptyBody = d.emptyBody ?? d.emptyState.querySelector?.("p");
            if (this.fetchError) {
                if (emptyTitle) emptyTitle.textContent = "Could not load listings";
                if (emptyBody) emptyBody.textContent = this.fetchError;
                if (d.emptySearchIcon) d.emptySearchIcon.hidden = true;
                if (d.emptyBoxIcon) d.emptyBoxIcon.hidden = false;
            } else if (hasActiveFilters) {
                if (emptyTitle) emptyTitle.textContent = "No matching listings";
                if (emptyBody) {
                    emptyBody.textContent =
                        "Try a different keyword, clear the category filter, or check back later.";
                }
                if (d.emptySearchIcon) d.emptySearchIcon.hidden = false;
                if (d.emptyBoxIcon) d.emptyBoxIcon.hidden = true;
            } else {
                if (emptyTitle) emptyTitle.textContent = "No listings currently";
                if (emptyBody) {
                    emptyBody.textContent =
                        "No lost & found items are currently listed. Check back later.";
                }
                if (d.emptySearchIcon) d.emptySearchIcon.hidden = true;
                if (d.emptyBoxIcon) d.emptyBoxIcon.hidden = false;
            }
            d.emptyClearBtn.hidden = Boolean(this.fetchError) || !hasActiveFilters;
            d.itemsGrid.hidden = this.items.length === 0;

            d.loadingLabel.hidden = !isInitialLoad;
            d.statsCounts.hidden = isInitialLoad;
            d.shownCount.textContent = this.items.length.toLocaleString();
            d.totalCount.textContent = this.totalItems.toLocaleString();

            d.queryMsPill.hidden = this.queryMs === null;
            if (this.queryMs !== null) {
                d.queryMsPill.textContent = `${this.queryMs} ms`;
            }

            d.resetFiltersBtn.hidden = !(
                this.search ||
                this.category ||
                this.status ||
                this.sort !== "newest"
            );

            d.loadMoreWrap.hidden = !this.hasMore;
            d.loadMoreBtn.disabled = this.loadingMore;
            d.loadMoreBtn.textContent = this.loadingMore
                ? "Loading more items..."
                : `Load More (${(this.totalItems - this.items.length).toLocaleString()} remaining)`;
        },

        /**
         * Builds a complete interactive listing card `<article>` element with carousel and keyboard handlers.
         *
         * @param {ItemRecord} item - Listing record to render.
         * @returns {HTMLElement} Rendered listing card element.
         */
        buildCardElement(item) {
            const hasImages = item.images.length > 0;
            const activeIdx = this.cardIndex(item);

            const carouselChildren = [];
            if (hasImages) {
                const slides = item.images.map((img, idx) => {
                    const thumbUrl = `/thumbs/${img}`;
                    const nearby = Math.abs(idx - activeIdx) <= 1;
                    return createEl(
                        "div",
                        {className: "carousel-slide"},
                        createEl("img", {
                            alt: `${item.title} — photo ${idx + 1} of ${item.images.length}`,
                            decoding: "async",
                            loading: idx === activeIdx ? "eager" : "lazy",
                            ...(nearby ? {src: thumbUrl} : {"data-src": thumbUrl}),
                        }),
                    );
                });
                const track = createEl(
                    "div",
                    {className: "carousel-track"},
                    ...slides,
                );
                track.style.transform = `translate3d(-${activeIdx * 100}%, 0, 0)`;
                carouselChildren.push(track);
            } else {
                carouselChildren.push(
                    createEl(
                        "div",
                        {className: "carousel-empty"},
                        createSvg("0 0 24 24", 1.5, [
                            ["rect", {height: 14, rx: 2, width: 18, x: 3, y: 5}],
                            ["circle", {cx: 8.5, cy: 10.5, r: 1.5}],
                            ["path", {d: "m21 15-5-5L5 19"}],
                        ]),
                        createEl("span", {text: "No photo"}),
                    ),
                );
            }

            if (item.images.length > 1) {
                carouselChildren.push(
                    createEl("span", {
                        className: "photo-count-pill",
                        text: `${activeIdx + 1} / ${item.images.length}`,
                    }),
                );

                const prevBtn = createEl(
                    "button",
                    {
                        "aria-label": "Previous image",
                        className: "carousel-btn",
                        type: "button",
                    },
                    createSvg("0 0 24 24", 2.4, [["polyline", {points: "15 18 9 12 15 6"}]]),
                );
                prevBtn.addEventListener("click", () => this.prevCardImage(item));

                const dots = createEl(
                    "div",
                    {className: "dots"},
                    ...item.images.map((_, idx) => {
                        const dot = createEl("button", {
                            "aria-label": `View photo ${idx + 1}`,
                            className: idx === activeIdx ? "dot is-active" : "dot",
                            type: "button",
                        });
                        dot.addEventListener("click", () => this.setCardImage(item.id, idx));
                        return dot;
                    }),
                );

                const nextBtn = createEl(
                    "button",
                    {
                        "aria-label": "Next image",
                        className: "carousel-btn",
                        type: "button",
                    },
                    createSvg("0 0 24 24", 2.4, [["polyline", {points: "9 18 15 12 9 6"}]]),
                );
                nextBtn.addEventListener("click", () => this.nextCardImage(item));

                const controls = createEl(
                    "div",
                    {className: "carousel-controls"},
                    prevBtn,
                    dots,
                    nextBtn,
                );
                controls.addEventListener("click", (evt) => evt.stopPropagation());
                carouselChildren.push(controls);
            }

            const carousel = createEl(
                "div",
                {className: "carousel"},
                ...carouselChildren,
            );
            carousel.addEventListener(
                "touchstart",
                (evt) => this.onCardTouchStart(item.id, evt),
                {passive: true},
            );
            carousel.addEventListener(
                "touchmove",
                (evt) => this.onCardTouchMove(item, evt),
                {passive: true},
            );
            carousel.addEventListener(
                "touchend",
                (evt) => this.onCardTouchEnd(item, evt),
                {passive: true},
            );
            carousel.addEventListener(
                "touchcancel",
                () => this.onCardTouchCancel(item),
                {passive: true},
            );

            const isClaimed = item.status === "Claimed";
            const badges = [createEl("span", {className: "badge", text: item.category})];
            if (isClaimed) {
                badges.push(
                    createEl("span", {
                        className: "badge badge-status is-claimed",
                        text: "Claimed",
                    }),
                );
            }

            const body = createEl(
                "div",
                {className: "card-body"},
                createEl(
                    "div",
                    {className: "card-top-row"},
                    createEl("div", {className: "card-badges"}, ...badges),
                    createEl("span", {
                        className: "card-date",
                        text: formatDate(item.created_at),
                    }),
                ),
                createEl("h2", {className: "card-title", text: item.title}),
                createEl("p", {className: "card-desc", text: item.description}),
                createEl(
                    "div",
                    {className: "card-meta"},
                    createSvg("0 0 24 24", 2, [
                        ["path", {d: "M12 21s-6-5.33-6-10a6 6 0 1 1 12 0c0 4.67-6 10-6 10z"}],
                        ["circle", {cx: 12, cy: 11, r: 2.2}],
                    ]),
                    createEl("span", {text: item.location}),
                ),
            );

            const card = createEl(
                "article",
                {
                    "aria-label": `${item.title} — ${item.category}${isClaimed ? ", Claimed" : ""}, found near ${item.location}`,
                    className: isClaimed ? "card is-claimed" : "card",
                    role: "button",
                    tabindex: "0",
                },
                carousel,
                body,
            );
            card.addEventListener("click", (evt) => {
                if (Date.now() < this.suppressCardClickUntil) return;
                this.openItem(item, evt);
            });
            card.addEventListener("keydown", (evt) => {
                const target = /** @type {Element | null} */ (evt.target);
                if (target?.closest?.("button")) return;
                if (evt.key === "Enter" || evt.key === " ") {
                    evt.preventDefault();
                    this.openItem(item, evt);
                } else if (evt.key === "ArrowLeft" && item.images.length > 1) {
                    evt.preventDefault();
                    this.prevCardImage(item);
                } else if (evt.key === "ArrowRight" && item.images.length > 1) {
                    evt.preventDefault();
                    this.nextCardImage(item);
                }
            });
            return card;
        },

        /**
         * Syncs an existing listing card's carousel transform, deferred image sources, counter, and dots.
         *
         * @param {string} itemId - Listing identifier.
         * @returns {void}
         */
        syncCardCarousel(itemId) {
            const card = this.cardEls.get(itemId);
            const item = this.items.find((it) => it.id === itemId);
            if (!card || !item || item.images.length === 0) return;

            const idx = this.cardIndex(item);
            const track = /** @type {HTMLElement | null} */ (card.querySelector(".carousel-track"));
            if (track) {
                track.style.transform = `translate3d(-${idx * 100}%, 0, 0)`;
                const imgs = track.querySelectorAll("img");
                imgs.forEach((img, i) => {
                    if (Math.abs(i - idx) <= 1) {
                        const deferredSrc = img.getAttribute?.("data-src");
                        if (deferredSrc && !img.src) {
                            img.setAttribute("src", deferredSrc);
                            img.removeAttribute?.("data-src");
                        }
                        img.loading = "eager";
                    }
                });
            }
            const pill = card.querySelector(".photo-count-pill");
            if (pill) {
                pill.textContent = `${idx + 1} / ${item.images.length}`;
            }
            const dots = card.querySelectorAll(".dot");
            dots.forEach((dot, i) => dot.classList.toggle("is-active", i === idx));
        },

        /**
         * Replaces a rendered listing card element in place when its underlying record changes.
         *
         * @param {ItemRecord} item - Updated listing record.
         * @returns {void}
         */
        replaceCardInDom(item) {
            const existing = this.cardEls.get(item.id);
            if (!existing || !this.dom) return;
            const next = this.buildCardElement(item);
            this.cardEls.set(item.id, next);
            this.cardSignatures.set(item.id, cardSignature(item));
            existing.replaceWith(next);
        },

        /**
         * Removes a listing card element and its cached metadata from the DOM and internal maps.
         *
         * @param {string} id - Listing identifier to remove.
         * @returns {void}
         */
        removeCardFromDom(id) {
            const card = this.cardEls.get(id);
            if (card) {
                card.remove();
                this.cardEls.delete(id);
            }
            this.cardSignatures.delete(id);
        },

        /**
         * Checks whether a bounding rect lies within or near the visible viewport for animation culling.
         *
         * @param {DOMRect | null | undefined} rect - Element bounding rect.
         * @returns {boolean} `true` when visible or within the vertical animation margin.
         */
        isRectNearViewport(rect) {
            if (!rect || rect.width <= 0 || rect.height <= 0) return false;
            const vh = window.innerHeight || 900;
            return rect.bottom >= -120 && rect.top <= vh + 240;
        },

        /**
         * Staggers an entrance fade-and-scale animation across newly appended listing cards.
         *
         * @param {HTMLElement[]} cards - Newly inserted card elements.
         * @param {number} [stepMs=18] - Delay increment per card in milliseconds.
         * @param {number} [maxStagger=10] - Maximum card index offset used for stagger delay.
         * @returns {void}
         */
        animateCardsEnter(cards, stepMs = 18, maxStagger = 10) {
            if (prefersReducedMotion()) return;
            cards.forEach((card, idx) => {
                card.animate?.(
                    [
                        {opacity: 0, transform: "translate3d(0, 14px, 0) scale(0.96)"},
                        {opacity: 1, transform: "translate3d(0, 0, 0) scale(1)"},
                    ],
                    {
                        duration: 280,
                        delay: Math.min(idx, maxStagger) * stepMs,
                        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
                        fill: "backwards",
                    },
                );
            });
        },

        /**
         * Reconciles the listing grid DOM, performing FLIP position transitions on reset or appending on pagination.
         *
         * @param {ItemRecord[]} itemsToRender - Full item list when `reset=true`, or newly appended slice when `reset=false`.
         * @param {boolean} reset - Whether this render replaces the active filtered grid.
         * @returns {void}
         */
        renderGridItems(itemsToRender, reset) {
            if (!this.dom) return;
            const grid = this.dom.itemsGrid;
            const stage = this.dom.gridStage;

            if (!reset) {
                if (itemsToRender.length === 0) return;
                const addedCards = [];
                const frag = document.createDocumentFragment();
                for (const item of itemsToRender) {
                    const card = this.buildCardElement(item);
                    this.cardEls.set(item.id, card);
                    this.cardSignatures.set(item.id, cardSignature(item));
                    addedCards.push(card);
                    frag.appendChild(card);
                }
                grid.appendChild(frag);
                this.animateCardsEnter(addedCards, 18, 8);
                return;
            }

            const reduceMotion = prefersReducedMotion();
            const stageRect = stage?.getBoundingClientRect?.() ?? null;
            const prevStageHeight = stageRect?.height ?? 0;

            // Capture visual positions BEFORE canceling running animations
            const firstRects = new Map();
            if (!reduceMotion && !grid.hidden && this.cardEls.size > 0) {
                for (const [id, card] of this.cardEls) {
                    const rect = card.getBoundingClientRect?.();
                    if (rect && rect.width > 0 && rect.height > 0) {
                        firstRects.set(id, rect);
                    }
                }
            }

            clearGhostElements(stage, ".card-exiting");
            stage?.getAnimations?.().forEach((anim) => anim.cancel());
            for (const card of this.cardEls.values()) {
                card.getAnimations?.().forEach((anim) => anim.cancel());
            }

            const nextIds = new Set(itemsToRender.map((it) => it.id));
            const exitingCards = [];

            for (const [id, oldCard] of [...this.cardEls.entries()]) {
                if (nextIds.has(id)) continue;
                const rect = firstRects.get(id);
                if (
                    !reduceMotion &&
                    stage &&
                    stageRect &&
                    exitingCards.length < 24 &&
                    this.isRectNearViewport(rect)
                ) {
                    oldCard.classList.add("card-exiting");
                    oldCard.setAttribute?.("aria-hidden", "true");
                    if (oldCard.style) {
                        oldCard.style.left = `${(rect.left - stageRect.left).toFixed(1)}px`;
                        oldCard.style.top = `${(rect.top - stageRect.top).toFixed(1)}px`;
                        oldCard.style.width = `${rect.width.toFixed(1)}px`;
                        oldCard.style.height = `${rect.height.toFixed(1)}px`;
                    }
                    exitingCards.push(oldCard);
                } else {
                    oldCard.remove();
                }
                this.cardEls.delete(id);
                this.cardSignatures.delete(id);
            }

            grid.hidden = itemsToRender.length === 0;
            const reusedCards = [];
            const enteringCards = [];

            for (let i = 0; i < itemsToRender.length; i++) {
                const item = itemsToRender[i];
                const sig = cardSignature(item);
                const existing = this.cardEls.get(item.id);

                if (existing && this.cardSignatures.get(item.id) === sig) {
                    const slot = grid.children?.[i] ?? null;
                    if (slot !== existing) {
                        grid.insertBefore(existing, slot);
                    }
                    reusedCards.push({id: item.id, card: existing});
                } else {
                    if (existing) {
                        existing.remove();
                    }
                    const nextCard = this.buildCardElement(item);
                    const slot = grid.children?.[i] ?? null;
                    grid.insertBefore(nextCard, slot);
                    this.cardEls.set(item.id, nextCard);
                    this.cardSignatures.set(item.id, sig);
                    enteringCards.push(nextCard);
                }
            }

            this.syncGridAndStatsUi();

            if (reduceMotion) {
                for (const ghost of exitingCards) ghost.remove();
                return;
            }

            const nextStageHeight = stage?.getBoundingClientRect?.()?.height ?? 0;

            // Measure all Last rects before mutating/animating to avoid layout thrash
            const flipMoves = [];
            for (const {id, card} of reusedCards) {
                const first = firstRects.get(id);
                if (!first) continue;
                const last = card.getBoundingClientRect?.();
                if (!last || last.width <= 0 || last.height <= 0) continue;
                if (!this.isRectNearViewport(first) && !this.isRectNearViewport(last)) {
                    continue;
                }
                const dx = first.left - last.left;
                const dy = first.top - last.top;
                if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
                    flipMoves.push({card, dx, dy});
                }
            }

            for (const ghost of exitingCards) {
                stage.appendChild(ghost);
                const anim = ghost.animate?.(
                    [
                        {opacity: 1, transform: "scale(1)"},
                        {opacity: 0, transform: "scale(0.92)"},
                    ],
                    {
                        duration: 180,
                        easing: "cubic-bezier(0.4, 0, 1, 1)",
                        fill: "forwards",
                    },
                );
                if (anim) {
                    anim.onfinish = () => ghost.remove();
                    anim.oncancel = () => ghost.remove();
                } else {
                    ghost.remove();
                }
            }

            if (prevStageHeight > nextStageHeight + 4 && stage?.animate) {
                stage.animate(
                    [
                        {minHeight: `${prevStageHeight.toFixed(1)}px`},
                        {minHeight: `${nextStageHeight.toFixed(1)}px`},
                    ],
                    {
                        duration: 280,
                        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
                    },
                );
            }

            for (const {card, dx, dy} of flipMoves) {
                card.animate?.(
                    [
                        {transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`},
                        {transform: "translate3d(0, 0, 0)"},
                    ],
                    {
                        duration: 320,
                        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
                    },
                );
            }

            this.animateCardsEnter(enteringCards, 18, 10);
        },

        /**
         * Reads initial `q`, `category`, `status`, and `sort` filter values from `window.location.search`.
         *
         * @returns {boolean} `true` if any filter value differed from the current in-memory state.
         */
        readFiltersFromUrl() {
            const loc = /** @type {Location | undefined} */ (window?.location);
            const searchStr = loc?.search;
            if (!searchStr) return false;
            try {
                const params = new URLSearchParams(searchStr);
                const nextQ = (params.get("q") ?? "").slice(0, 120);
                const nextCat = params.get("category") ?? "";
                const rawStatus = params.get("status") ?? "";
                const nextStatus =
                    rawStatus === "Unclaimed" || rawStatus === "Claimed" ? rawStatus : "";
                const rawSort = params.get("sort") ?? "";
                const nextSort =
                    rawSort === "oldest" ||
                    rawSort === "most_photos" ||
                    rawSort === "relevance"
                        ? rawSort
                        : "newest";

                const changed =
                    this.search !== nextQ ||
                    this.category !== nextCat ||
                    this.status !== nextStatus ||
                    this.sort !== nextSort;

                this.search = nextQ;
                this.category = nextCat;
                this.status = nextStatus;
                this.sort = nextSort;

                if (this.dom) {
                    if (this.dom.searchInput) this.dom.searchInput.value = nextQ;
                    if (this.dom.searchClearBtn) this.dom.searchClearBtn.hidden = nextQ.length === 0;
                    if (this.dom.categoryFilter) this.dom.categoryFilter.value = nextCat;
                    if (this.dom.statusFilter) this.dom.statusFilter.value = nextStatus;
                    if (this.dom.sortSelect) this.dom.sortSelect.value = nextSort;
                }
                return changed;
            } catch {
                return false;
            }
        },

        /**
         * Synchronizes active filter/sort state (`q`, `category`, `status`, `sort`) to the URL query string.
         *
         * @returns {void}
         */
        syncUrlForFilters() {
            const loc = /** @type {Location | undefined} */ (window?.location);
            const href = loc?.href;
            const replaceState = window?.history?.replaceState;
            if (!href || typeof replaceState !== "function") return;
            try {
                const url = new URL(href);
                const before = url.search;
                const qTrim = this.search.trim();
                if (qTrim) url.searchParams.set("q", qTrim);
                else url.searchParams.delete("q");
                if (this.category) url.searchParams.set("category", this.category);
                else url.searchParams.delete("category");
                if (this.status) url.searchParams.set("status", this.status);
                else url.searchParams.delete("status");
                if (this.sort && this.sort !== "newest") url.searchParams.set("sort", this.sort);
                else url.searchParams.delete("sort");

                if (url.search !== before) {
                    replaceState.call(window.history, null, "", url.toString());
                }
            } catch {
                // Ignore URL sync errors in restricted environments
            }
        },

        /**
         * Fetches a page of listings matching the current search, filter, and sort state.
         *
         * @param {boolean} [reset=true] - When `true`, aborts prior requests and resets to page `1`; otherwise appends the next page/cursor.
         * @returns {Promise<void>}
         */
        async fetchItems(reset = true) {
            if (reset) {
                this.fetchController?.abort();
                this.fetchController = new AbortController();
                this.loading = true;
                this.page = 1;
                this.nextCursor = null;
                this.fetchError = "";
                this.syncUrlForFilters();
                clearTimeout(this.searchingUiTimer);
                if (this.hasLoadedOnce) {
                    this.searchingUiTimer = setTimeout(() => {
                        this.dom?.itemsGrid?.classList?.add("is-filtering");
                    }, 120);
                }
            } else {
                this.loadingMore = true;
            }
            this.syncGridAndStatsUi();

            const params = new URLSearchParams({
                q: this.search.trim(),
                category: this.category,
                status: this.status,
                sort: this.sort,
                page: String(this.page),
                limit: String(this.pageSize || PAGE_SIZE),
            });
            if (!reset && this.nextCursor) {
                params.set("cursor", this.nextCursor);
            }

            let aborted = false;
            try {
                const data = await apiJson(`/api/items?${params}`, {
                    signal: this.fetchController?.signal,
                });

                let appended = [];
                if (reset) {
                    this.items = data.items;
                    appended = data.items;
                } else {
                    const seen = new Set(this.items.map((x) => x.id));
                    appended = data.items.filter((x) => !seen.has(x.id));
                    this.items.push(...appended);
                }

                this.totalItems = data.total;
                this.hasMore = data.hasMore;
                this.nextCursor = data.nextCursor ?? null;
                this.queryMs = data.queryMs;
                this.fetchError = "";
                this.loading = false;
                this.loadingMore = false;
                this.hasLoadedOnce = true;
                this.renderGridItems(appended, reset);
            } catch (err) {
                if (err?.name === "AbortError") {
                    aborted = true;
                } else {
                    this.fetchError = err?.message ?? "Failed to load listings";
                    this.errorMsg = this.fetchError;
                }
            } finally {
                if (!aborted) {
                    clearTimeout(this.searchingUiTimer);
                    this.dom?.itemsGrid?.classList?.remove("is-filtering");
                    this.loading = false;
                    this.loadingMore = false;
                    this.hasLoadedOnce = true;
                    this.syncGridAndStatsUi();
                }
            }
        },

        /**
         * Advances to the next page and fetches additional listings if available.
         *
         * @returns {Promise<void>}
         */
        async loadMore() {
            if (!this.hasMore || this.loadingMore) return;
            this.page += 1;
            await this.fetchItems(false);
        },

        /**
         * Debounces search and filter changes before triggering a fresh grid fetch.
         *
         * @returns {void}
         */
        onFilterChange() {
            clearTimeout(this.searchTimer);
            this.searchTimer = setTimeout(() => {
                void this.fetchItems(true);
            }, 180);
        },

        /**
         * Clears the search query and optionally keeps keyboard focus in the search input.
         *
         * @param {boolean} [keepFocus=false] - Whether to re-focus the search input after clearing.
         * @returns {void}
         */
        clearSearch(keepFocus = false) {
            this.search = "";
            if (this.dom?.searchInput) this.dom.searchInput.value = "";
            if (this.dom?.searchClearBtn) this.dom.searchClearBtn.hidden = true;
            this.onFilterChange();
            if (keepFocus) {
                this.focusElement(this.dom?.searchInput);
            }
        },

        /**
         * Resets search, category, status, and sort controls to their defaults and reloads listings.
         *
         * @returns {void}
         */
        resetFilters() {
            clearTimeout(this.searchTimer);
            this.search = "";
            this.category = "";
            this.status = "";
            this.sort = "newest";
            if (this.dom) {
                this.dom.searchInput.value = "";
                this.dom.searchClearBtn.hidden = true;
                this.dom.categoryFilter.value = "";
                if (this.dom.statusFilter) this.dom.statusFilter.value = "";
                this.dom.sortSelect.value = "newest";
            }
            void this.fetchItems(true);
        },
    };
}
