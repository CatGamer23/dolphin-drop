function dolphinDrop() {
    return {
        ...carouselMixin(),
        ...uploaderMixin(),
        ...gridMixin(),
        ...detailMixin(),

        categories: CATEGORIES,
        maxUploadMb: MAX_UPLOAD_MB,
        pageSize: PAGE_SIZE,
        claimDeleteDelayHours: CLAIM_DELETE_DELAY_HOURS,
        items: [],
        totalItems: 0,
        page: 1,
        hasMore: false,
        loading: true,
        loadingMore: false,
        hasLoadedOnce: false,
        queryMs: null,
        stats: {
            totalItems: 0,
            totalPhotos: 0,
            categories: {},
        },

        search: "",
        category: "",
        status: "",
        sort: "newest",
        searchTimer: null,
        searchingUiTimer: null,
        fetchController: null,
        observer: null,

        themePref: localStorage.getItem("dd_theme") ?? "system",
        themeTransitionTimer: null,

        selectedItem: null,
        modalOpen: false,
        modalCloseTimer: null,
        lastCardEl: null,
        detailReturnFocusEl: null,
        baseTitle: "Dolphin Drop",
        renderedModalImagesKey: "",
        isEditingItem: false,
        confirmingDelete: false,
        copyLinkTimer: null,
        deleteUnlockTimer: null,
        showLogin: false,
        loginCloseTimer: null,
        loginReturnFocusEl: null,
        showCreate: false,
        createCloseTimer: null,
        createReturnFocusEl: null,
        password: "",
        errorMsg: "",
        fetchError: "",
        token: sessionStorage.getItem("dd_token") ?? "",

        /** @type {Record<string, any> | null} */
        dom: null,
        cardEls: new Map(),
        cardSignatures: new Map(),
        $refs: {},

        $nextTick(fn) {
            if (typeof queueMicrotask === "function") {
                queueMicrotask(() => fn?.());
            } else {
                Promise.resolve().then(() => fn?.());
            }
        },

        async init() {
            this.bindDom();
            this.bindEvents();
            this.syncThemeUi(false);
            this.syncAuthUi(false);
            this.syncOverlayVisibility();
            document.fonts?.ready?.then(() => this.syncThemeUi(false));

            const media = window.matchMedia("(prefers-color-scheme: dark)");
            media.addEventListener("change", () => {
                if (this.themePref === "system") {
                    const prevResolved = document.documentElement.dataset.theme;
                    const nextResolved = resolveTheme("system");
                    this.triggerThemeTransition(prevResolved, nextResolved);
                    applyTheme("system");
                }
            });

            this.setupInfiniteScroll();
            await Promise.all([
                this.fetchConfig(),
                this.validateSession(),
                this.fetchItems(true),
                this.fetchStats(),
                this.openDeepLinkedItem(),
            ]);
        },

        async fetchConfig() {
            try {
                const cfg = await apiJson("/api/config");
                if (cfg && typeof cfg === "object") {
                    this.applyPublicConfig(cfg);
                }
            } catch {
                // Fallback defaults from api.js remain active
            }
        },

        /** @param {PublicConfig} cfg */
        applyPublicConfig(cfg) {
            if (Array.isArray(cfg.categories) && cfg.categories.length > 0) {
                this.categories = cfg.categories;
                this.draft.category = cfg.categories[0] ?? "Other";
                if (this.dom) {
                    populateCategorySelect(this.dom.categoryFilter, this.categories, true);
                    populateCategorySelect(this.dom.createCategory, this.categories);
                    populateCategorySelect(this.dom.detailEditCategory, this.categories);
                }
            }
            if (typeof cfg.maxFilesPerItem === "number" && cfg.maxFilesPerItem > 0) {
                this.maxPhotos = cfg.maxFilesPerItem;
                if (this.dom?.maxPhotosLabel) {
                    this.dom.maxPhotosLabel.textContent = String(this.maxPhotos);
                }
            }
            if (typeof cfg.maxUploadMb === "number" && cfg.maxUploadMb > 0) {
                this.maxUploadMb = cfg.maxUploadMb;
                if (this.dom?.maxUploadMbLabel) {
                    this.dom.maxUploadMbLabel.textContent = String(this.maxUploadMb);
                }
            }
            const prevPageSize = this.pageSize;
            if (typeof cfg.pageSize === "number" && cfg.pageSize > 0) {
                this.pageSize = cfg.pageSize;
            }
            if (
                typeof cfg.claimDeleteDelayHours === "number" &&
                cfg.claimDeleteDelayHours >= 0
            ) {
                this.claimDeleteDelayHours = cfg.claimDeleteDelayHours;
            }
            const appName = cfg.appName || "Dolphin Drop";
            const appSubtitle = cfg.appSubtitle || "Campus Safety — Lost & Found";
            this.baseTitle = appName;
            if (this.dom?.brandTitle) this.dom.brandTitle.textContent = appName;
            if (this.dom?.brandSubtitle) {
                this.dom.brandSubtitle.textContent = appSubtitle;
            }
            if (this.dom?.brandSubtitleCompact) {
                const dashIdx = appSubtitle.indexOf("\u2014");
                this.dom.brandSubtitleCompact.textContent =
                    dashIdx !== -1 ? appSubtitle.slice(dashIdx + 1).trim() : appSubtitle;
            }
            if (this.dom?.brandLogo && cfg.campusName) {
                this.dom.brandLogo.alt = cfg.campusName;
            }
            this.syncDocumentTitle();
            this.syncUploaderUi?.();
            if (this.modalOpen && this.selectedItem) {
                this.syncDetailAppendUi();
                this.syncDetailAdminUi();
            }
            if (this.hasLoadedOnce && prevPageSize !== this.pageSize) {
                void this.fetchItems(true);
            }
        },

        async validateSession() {
            if (!this.token) return;
            try {
                const res = await apiJson("/api/session", {
                    headers: authHeaders(this.token),
                });
                if (!res?.authenticated) {
                    this.expireSession(false);
                }
            } catch {
                // Keep token on transient network error; server enforces auth on writes
            }
        },

        syncDocumentTitle() {
            if (typeof document === "undefined") return;
            const base = this.baseTitle || "Dolphin Drop";
            if (this.modalOpen && this.selectedItem?.title) {
                document.title = `${base} \u2014 ${this.selectedItem.title}`;
            } else {
                document.title = base;
            }
        },

        expireSession(animate = true) {
            this.token = "";
            sessionStorage.removeItem("dd_token");
            this.isEditingItem = false;
            this.confirmingDelete = false;
            this.syncAuthUi(animate);
        },

        bindDom() {
            const byId = (id) => document.getElementById(id);
            this.dom = {
                toolbar: byId("toolbar"),
                brandLogo: byId("brand-logo"),
                brandTitle: byId("brand-title"),
                brandSubtitle: byId("brand-subtitle"),
                brandSubtitleCompact: byId("brand-subtitle-compact"),
                themeSwitcher: byId("theme-switcher"),
                themeSlider: byId("theme-slider"),
                themeButtons: Array.from(document.querySelectorAll("[data-theme-btn]")),
                themeSelect: byId("theme-select"),
                loginOpenBtn: byId("login-open-btn"),
                adminActions: byId("admin-actions"),
                createOpenBtn: byId("create-open-btn"),
                logoutBtn: byId("logout-btn"),

                searchInput: byId("search-input"),
                searchClearBtn: byId("search-clear-btn"),
                categoryFilter: byId("category-filter"),
                statusFilter: byId("status-filter"),
                sortSelect: byId("sort-select"),
                statsCounts: byId("stats-counts"),
                shownCount: byId("shown-count"),
                totalCount: byId("total-count"),
                loadingLabel: byId("loading-label"),
                queryMsPill: byId("query-ms-pill"),
                totalPhotosPill: byId("total-photos-pill"),
                resetFiltersBtn: byId("reset-filters-btn"),

                skeletonGrid: byId("skeleton-grid"),
                gridStage: byId("grid-stage"),
                emptyState: byId("empty-state"),
                emptySearchIcon: byId("empty-search-icon"),
                emptyBoxIcon: byId("empty-box-icon"),
                emptyTitle: byId("empty-title"),
                emptyBody: byId("empty-body"),
                emptyClearBtn: byId("empty-clear-btn"),
                itemsGrid: byId("items-grid"),
                loadMoreWrap: byId("load-more-wrap"),
                scrollSentinel: byId("scroll-sentinel"),
                loadMoreBtn: byId("load-more-btn"),

                detailOverlay: byId("detail-overlay"),
                detailSheet: byId("detail-sheet"),
                detailCategory: byId("detail-category"),
                detailStatusBadge: byId("detail-status-badge"),
                detailDate: byId("detail-date"),
                detailCopyLinkBtn: byId("detail-copy-link-btn"),
                detailCopyLinkLabel: byId("detail-copy-link-label"),
                detailCloseBtn: byId("detail-close-btn"),
                detailCarousel: byId("detail-carousel"),
                detailStage: byId("detail-stage"),
                detailTrack: byId("detail-track"),
                detailPrevBtn: byId("detail-prev-btn"),
                detailNextBtn: byId("detail-next-btn"),
                detailCounter: byId("detail-counter"),
                detailThumbs: byId("detail-thumbs"),
                detailContent: byId("detail-content"),
                detailTitle: byId("detail-title"),
                detailLocation: byId("detail-location"),
                detailDescription: byId("detail-description"),
                detailEditForm: byId("detail-edit-form"),
                detailEditTitle: byId("detail-edit-title"),
                detailEditCategory: byId("detail-edit-category"),
                detailEditLocation: byId("detail-edit-location"),
                detailEditDescription: byId("detail-edit-description"),
                detailEditSaveBtn: byId("detail-edit-save-btn"),
                detailAdminBar: byId("detail-admin-bar"),
                detailEditBtn: byId("detail-edit-btn"),
                detailClaimBtn: byId("detail-claim-btn"),
                detailAppendWrap: byId("detail-append-wrap"),
                detailAppendLabel: byId("detail-append-label"),
                detailSlotsLeft: byId("detail-slots-left"),
                detailAppendInput: byId("detail-append-input"),
                detailAppendStatus: byId("detail-append-status"),
                detailError: byId("detail-error"),
                detailFullLink: byId("detail-full-link"),
                detailDeleteArea: byId("detail-delete-area"),
                detailDeleteBtn: byId("detail-delete-btn"),
                detailDeleteConfirm: byId("detail-delete-confirm"),
                detailDeleteCancelBtn: byId("detail-delete-cancel-btn"),
                detailDeleteConfirmBtn: byId("detail-delete-confirm-btn"),

                loginOverlay: byId("login-overlay"),
                loginSheet: byId("login-sheet"),
                loginCloseBtn: byId("login-close-btn"),
                loginCancelBtn: byId("login-cancel-btn"),
                loginForm: byId("login-form"),
                loginPass: byId("pass"),
                loginError: byId("login-error"),

                createOverlay: byId("create-overlay"),
                createSheet: byId("create-sheet"),
                createCloseBtn: byId("create-close-btn"),
                createCancelBtn: byId("create-cancel-btn"),
                createForm: byId("create-form"),
                createTitle: byId("title"),
                createCategory: byId("cat"),
                createLocation: byId("loc"),
                createDescription: byId("desc"),
                maxPhotosLabel: byId("max-photos-label"),
                maxUploadMbLabel: byId("max-upload-mb-label"),
                clearPhotosBtn: byId("clear-photos-btn"),
                dropzone: byId("dropzone"),
                photoInput: byId("photos"),
                dropzoneSub: byId("dropzone-sub"),
                previewGrid: byId("preview-grid"),
                uploadProgressWrap: byId("upload-progress-wrap"),
                uploadProgressBar: byId("upload-progress-bar"),
                uploadProgressLabel: byId("upload-progress-label"),
                createError: byId("create-error"),
                createSubmitBtn: byId("create-submit-btn"),
            };

            populateCategorySelect(this.dom.categoryFilter, this.categories, true);
            populateCategorySelect(this.dom.createCategory, this.categories);
            populateCategorySelect(this.dom.detailEditCategory, this.categories);
            if (this.dom.maxPhotosLabel) {
                this.dom.maxPhotosLabel.textContent = String(this.maxPhotos);
            }
            if (this.dom.maxUploadMbLabel) {
                this.dom.maxUploadMbLabel.textContent = String(this.maxUploadMb);
            }
            this.$refs = {
                scrollSentinel: this.dom.scrollSentinel,
                detailSheet: this.dom.detailSheet,
                modalThumbs: this.dom.detailThumbs,
                photoInput: this.dom.photoInput,
            };
        },

        bindEvents() {
            const d = this.dom;
            for (const btn of d.themeButtons) {
                btn.addEventListener("click", () => {
                    this.setTheme(btn.dataset.themeBtn || "system");
                });
            }
            d.themeSelect?.addEventListener("change", () => {
                this.setTheme(d.themeSelect.value || "system");
            });

            d.loginOpenBtn.addEventListener("click", () => this.openAdminLogin());
            d.createOpenBtn.addEventListener("click", () => this.openCreateModal());
            d.logoutBtn.addEventListener("click", () => void this.logout());

            d.searchInput.addEventListener("input", () => {
                this.search = d.searchInput.value;
                d.searchClearBtn.hidden = this.search.length === 0;
                this.onFilterChange();
            });
            d.searchInput.addEventListener("keydown", (evt) => {
                if (evt.key === "Escape") {
                    evt.preventDefault();
                    if (this.search.length > 0) {
                        this.clearSearch(true);
                    } else {
                        d.searchInput.blur();
                    }
                }
            });
            d.searchClearBtn.addEventListener("click", () => {
                this.clearSearch(true);
            });
            d.categoryFilter.addEventListener("change", () => {
                this.category = d.categoryFilter.value;
                this.onFilterChange();
            });
            d.statusFilter?.addEventListener("change", () => {
                this.status = d.statusFilter.value;
                this.onFilterChange();
            });
            d.sortSelect.addEventListener("change", () => {
                this.sort = d.sortSelect.value;
                this.onFilterChange();
            });
            d.resetFiltersBtn.addEventListener("click", () => this.resetFilters());
            d.emptyClearBtn.addEventListener("click", () => this.resetFilters());
            d.loadMoreBtn.addEventListener("click", () => void this.loadMore());

            d.detailOverlay.addEventListener("click", (evt) => {
                if (evt.target === d.detailOverlay) this.closeItem();
            });
            d.detailCopyLinkBtn?.addEventListener("click", () => {
                void this.copySelectedItemLink();
            });
            d.detailCloseBtn.addEventListener("click", () => this.closeItem());
            d.detailPrevBtn.addEventListener("click", () => this.prevModalImage());
            d.detailNextBtn.addEventListener("click", () => this.nextModalImage());
            d.detailStage.addEventListener(
                "touchstart",
                (evt) => this.onModalTouchStart(evt),
                {passive: true},
            );
            d.detailStage.addEventListener(
                "touchmove",
                (evt) => this.onModalTouchMove(evt),
                {passive: true},
            );
            d.detailStage.addEventListener(
                "touchend",
                (evt) => this.onModalTouchEnd(evt),
                {passive: true},
            );
            d.detailStage.addEventListener(
                "touchcancel",
                () => this.onModalTouchCancel(),
                {passive: true},
            );
            d.detailEditBtn?.addEventListener("click", () => this.toggleItemEdit());
            d.detailEditForm?.addEventListener("submit", (evt) => {
                evt.preventDefault();
                void this.saveItemEdit();
            });
            d.detailClaimBtn?.addEventListener("click", () => {
                void this.toggleItemClaimed();
            });
            d.detailAppendInput.addEventListener("change", (evt) => {
                void this.appendPhotosToSelected(evt);
            });
            d.detailDeleteBtn?.addEventListener("click", () => {
                this.beginDeleteConfirm();
            });
            d.detailDeleteCancelBtn?.addEventListener("click", () => {
                this.cancelDeleteConfirm();
            });
            d.detailDeleteConfirmBtn?.addEventListener("click", () => {
                if (this.selectedItem) void this.removeItem(this.selectedItem.id);
            });

            d.loginOverlay.addEventListener("click", (evt) => {
                if (evt.target === d.loginOverlay) this.closeLoginModal();
            });
            d.loginCloseBtn.addEventListener("click", () => this.closeLoginModal());
            d.loginCancelBtn.addEventListener("click", () => this.closeLoginModal());
            d.loginForm.addEventListener("submit", (evt) => {
                evt.preventDefault();
                this.password = d.loginPass.value;
                void this.login();
            });

            d.createOverlay.addEventListener("click", (evt) => {
                if (evt.target === d.createOverlay) this.closeCreateModal();
            });
            d.createCloseBtn.addEventListener("click", () => this.closeCreateModal());
            d.createCancelBtn.addEventListener("click", () => this.closeCreateModal());
            d.createForm.addEventListener("submit", (evt) => {
                evt.preventDefault();
                void this.createItem();
            });

            d.dropzone.addEventListener("click", () => d.photoInput.click());
            d.dropzone.addEventListener("dragover", (evt) => {
                evt.preventDefault();
                this.setDragging(true);
            });
            d.dropzone.addEventListener("dragleave", (evt) => {
                evt.preventDefault();
                if (evt.relatedTarget && d.dropzone.contains(evt.relatedTarget)) return;
                this.setDragging(false);
            });
            d.dropzone.addEventListener("drop", (evt) => {
                evt.preventDefault();
                this.handleDrop(evt);
            });
            d.photoInput.addEventListener("change", (evt) => this.handleFileSelect(evt));
            d.clearPhotosBtn.addEventListener("click", () => this.clearQueuedPhotos());

            window.addEventListener("keydown", (evt) => this.handleKeydown(evt));
            window.addEventListener("resize", () => this.syncThemeUi(false));
        },

        triggerThemeTransition(prevResolved, nextResolved) {
            if (prevResolved === nextResolved || prefersReducedMotion()) return;
            const classList = /** @type {DOMTokenList | undefined} */ (
                document.documentElement?.classList
            );
            if (!classList) return;
            clearTimeout(this.themeTransitionTimer);
            classList.add("is-theme-transitioning");
            this.themeTransitionTimer = setTimeout(() => {
                classList.remove("is-theme-transitioning");
            }, 320);
        },

        setTheme(pref) {
            const prevResolved = document.documentElement.dataset.theme;
            const nextResolved = resolveTheme(pref);
            this.triggerThemeTransition(prevResolved, nextResolved);
            this.themePref = pref;
            localStorage.setItem("dd_theme", pref);
            applyTheme(pref);
            this.syncThemeUi(true);
        },

        syncThemeUi(animate = false) {
            if (!this.dom) return;
            if (this.dom.themeSelect) {
                this.dom.themeSelect.value = this.themePref;
            }
            let activeBtn = null;
            for (const btn of this.dom.themeButtons) {
                const active = btn.dataset.themeBtn === this.themePref;
                btn.classList.toggle("is-active", active);
                btn.setAttribute("aria-pressed", String(active));
                if (active) activeBtn = btn;
            }

            const slider = this.dom.themeSlider;
            const switcher = this.dom.themeSwitcher;
            if (!slider || !activeBtn) return;

            const x = activeBtn.offsetLeft ?? 0;
            const w = activeBtn.offsetWidth ?? 0;
            if (w <= 0) {
                switcher?.classList?.remove("has-slider");
                return;
            }

            switcher?.classList?.add("has-slider");
            const instant = !animate || prefersReducedMotion();
            if (instant) {
                slider.classList.add("is-instant");
            }
            slider.style.width = `${w}px`;
            slider.style.transform = `translate3d(${x}px, 0, 0)`;
            if (instant) {
                void slider.offsetWidth;
                slider.classList.remove("is-instant");
            }
        },

        syncAuthUi(animate = false) {
            if (!this.dom) return;
            const d = this.dom;
            const loggedIn = Boolean(this.token);
            const wasLoggedIn = !d.adminActions.hidden;
            const shouldAnimate =
                animate && wasLoggedIn !== loggedIn && !prefersReducedMotion();

            let themeFirst = null;
            let loginFirst = null;
            let createFirst = null;
            let logoutFirst = null;
            const themeEl =
                (d.themeSwitcher?.getBoundingClientRect?.().width ?? 0) > 0
                    ? d.themeSwitcher
                    : d.themeSelect;

            if (shouldAnimate) {
                themeFirst = themeEl?.getBoundingClientRect?.() ?? null;
                loginFirst = !wasLoggedIn
                    ? d.loginOpenBtn?.getBoundingClientRect?.() ?? null
                    : null;
                createFirst = wasLoggedIn
                    ? d.createOpenBtn?.getBoundingClientRect?.() ?? null
                    : null;
                logoutFirst = wasLoggedIn
                    ? d.logoutBtn?.getBoundingClientRect?.() ?? null
                    : null;

                clearGhostElements(d.toolbar, ".toolbar-ghost");
                for (const el of [
                    d.themeSwitcher,
                    d.themeSelect,
                    d.loginOpenBtn,
                    d.createOpenBtn,
                    d.logoutBtn,
                ]) {
                    el?.getAnimations?.().forEach((anim) => anim.cancel());
                }
            }

            d.loginOpenBtn.hidden = loggedIn;
            d.adminActions.hidden = !loggedIn;
            if (this.modalOpen && this.selectedItem) {
                this.renderDetailModal();
            }

            if (!shouldAnimate) return;

            const toolbarRect = d.toolbar?.getBoundingClientRect?.() ?? null;
            const themeLast = themeEl?.getBoundingClientRect?.() ?? null;
            if (themeFirst && themeLast && themeEl?.animate) {
                const dx = themeFirst.left - themeLast.left;
                const dy = themeFirst.top - themeLast.top;
                if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
                    themeEl.animate(
                        [
                            {
                                transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`,
                            },
                            {transform: "translate3d(0, 0, 0)"},
                        ],
                        {
                            duration: 340,
                            easing: "cubic-bezier(0.22, 1, 0.36, 1)",
                        },
                    );
                }
            }

            const ghostOpts = {
                className: "toolbar-ghost",
                duration: 200,
                easing: "cubic-bezier(0.4, 0, 1, 1)",
            };

            if (loggedIn) {
                const logoutLast = d.logoutBtn?.getBoundingClientRect?.() ?? null;
                const gdx =
                    loginFirst && logoutLast ? logoutLast.left - loginFirst.left : 0;
                const gdy =
                    loginFirst && logoutLast ? logoutLast.top - loginFirst.top : 0;
                spawnFadeGhost(d.toolbar, d.loginOpenBtn, loginFirst, toolbarRect, {
                    ...ghostOpts,
                    toTransform: `translate3d(${gdx.toFixed(1)}px, ${gdy.toFixed(1)}px, 0) scale(0.92)`,
                });

                const ldx =
                    loginFirst && logoutLast ? loginFirst.left - logoutLast.left : 12;
                const ldy =
                    loginFirst && logoutLast ? loginFirst.top - logoutLast.top : 0;
                d.logoutBtn?.animate?.(
                    [
                        {
                            opacity: 0,
                            transform: `translate3d(${ldx.toFixed(1)}px, ${ldy.toFixed(1)}px, 0) scale(0.94)`,
                        },
                        {opacity: 1, transform: "translate3d(0, 0, 0) scale(1)"},
                    ],
                    {
                        duration: 300,
                        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
                        fill: "backwards",
                    },
                );

                d.createOpenBtn?.animate?.(
                    [
                        {opacity: 0, transform: "translate3d(24px, 0, 0) scale(0.92)"},
                        {opacity: 1, transform: "translate3d(0, 0, 0) scale(1)"},
                    ],
                    {
                        duration: 340,
                        delay: 30,
                        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
                        fill: "backwards",
                    },
                );
            } else {
                const loginLast = d.loginOpenBtn?.getBoundingClientRect?.() ?? null;
                spawnFadeGhost(d.toolbar, d.createOpenBtn, createFirst, toolbarRect, {
                    ...ghostOpts,
                    duration: 220,
                    toTransform: "translate3d(22px, 0, 0) scale(0.9)",
                });

                const gdx =
                    logoutFirst && loginLast ? loginLast.left - logoutFirst.left : 0;
                const gdy =
                    logoutFirst && loginLast ? loginLast.top - logoutFirst.top : 0;
                spawnFadeGhost(d.toolbar, d.logoutBtn, logoutFirst, toolbarRect, {
                    ...ghostOpts,
                    toTransform: `translate3d(${gdx.toFixed(1)}px, ${gdy.toFixed(1)}px, 0) scale(0.92)`,
                });

                const adx =
                    logoutFirst && loginLast ? logoutFirst.left - loginLast.left : -12;
                const ady =
                    logoutFirst && loginLast ? logoutFirst.top - loginLast.top : 0;
                d.loginOpenBtn?.animate?.(
                    [
                        {
                            opacity: 0,
                            transform: `translate3d(${adx.toFixed(1)}px, ${ady.toFixed(1)}px, 0) scale(0.94)`,
                        },
                        {opacity: 1, transform: "translate3d(0, 0, 0) scale(1)"},
                    ],
                    {
                        duration: 300,
                        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
                        fill: "backwards",
                    },
                );
            }
        },

        syncOverlayVisibility() {
            if (!this.dom) return;
            if (this.dom.detailOverlay) this.dom.detailOverlay.hidden = !this.modalOpen;
            if (this.dom.loginOverlay) this.dom.loginOverlay.hidden = !this.showLogin;
            if (this.dom.createOverlay) this.dom.createOverlay.hidden = !this.showCreate;
            const bodyClassList = /** @type {DOMTokenList | undefined} */ (
                document.body?.classList
            );
            bodyClassList?.toggle?.(
                "modal-open",
                Boolean(this.modalOpen || this.showLogin || this.showCreate),
            );
        },

        focusElement(el, select = false) {
            if (!el || typeof el.focus !== "function") return;
            if ("isConnected" in el && el.isConnected === false) return;
            if (el.hidden || el.disabled) return;
            el.focus({preventScroll: true});
            if (select && typeof el.select === "function") {
                el.select();
            }
        },

        trapFocus(event, container) {
            if (!container?.querySelectorAll) return;
            const focusables = Array.from(
                container.querySelectorAll(
                    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
                ),
            ).filter((el) => !el.hidden && !el.closest?.("[hidden]"));
            if (focusables.length === 0) {
                event.preventDefault?.();
                this.focusElement(container);
                return;
            }
            const first = focusables[0];
            const last = focusables[focusables.length - 1];
            const active = document.activeElement;
            if (event.shiftKey) {
                if (active === first || active === container || !container.contains?.(active)) {
                    event.preventDefault?.();
                    this.focusElement(last);
                }
            } else if (active === last || !container.contains?.(active)) {
                event.preventDefault?.();
                this.focusElement(first);
            }
        },

        setError(scope, message) {
            this.errorMsg = message;
            if (!this.dom) return;
            const targets = {
                detail: this.dom.detailError,
                login: this.dom.loginError,
                create: this.dom.createError,
            };
            const el = targets[scope];
            if (el) {
                el.textContent = message;
                el.hidden = !message;
            }
        },

        closeDialogAnimated(overlay, sheet, timerProp, returnTarget) {
            clearTimeout(this[timerProp]);
            if (!overlay?.animate || prefersReducedMotion()) {
                this.syncOverlayVisibility();
                this.focusElement(returnTarget);
                return;
            }
            animateOverlayFade(overlay, false, 170);
            sheet?.getAnimations?.().forEach((anim) => anim.cancel());
            sheet?.animate?.(
                [
                    {opacity: 1, transform: "scale(1)"},
                    {opacity: 0, transform: "scale(0.95)"},
                ],
                {
                    duration: 170,
                    easing: "cubic-bezier(0.4, 0, 1, 1)",
                    fill: "forwards",
                },
            );
            this[timerProp] = setTimeout(() => {
                this.syncOverlayVisibility();
                this.focusElement(returnTarget);
            }, 170);
        },

        handleKeydown(event) {
            const target = event.target;
            const tag = target?.tagName?.toUpperCase?.() ?? "";
            const isEditable =
                tag === "INPUT" ||
                tag === "TEXTAREA" ||
                tag === "SELECT" ||
                Boolean(target?.isContentEditable);

            if (this.selectedItem && this.modalOpen) {
                const sheet =
                    this.dom?.detailSheet ??
                    this.$refs.detailSheet ??
                    document.querySelector(".sheet-lg");
                if (event.key === "Tab") {
                    this.trapFocus(event, sheet);
                    return;
                }
                if (event.key === "Escape") {
                    event.preventDefault?.();
                    if (this.isEditingItem) {
                        this.cancelItemEdit();
                    } else if (this.confirmingDelete) {
                        this.cancelDeleteConfirm();
                    } else {
                        this.closeItem();
                    }
                    return;
                }
                if (isEditable) return;
                if (
                    event.key === "ArrowLeft" &&
                    !event.altKey &&
                    !event.ctrlKey &&
                    !event.metaKey
                ) {
                    this.prevModalImage();
                } else if (
                    event.key === "ArrowRight" &&
                    !event.altKey &&
                    !event.ctrlKey &&
                    !event.metaKey
                ) {
                    this.nextModalImage();
                } else if (
                    event.key === "Home" &&
                    (this.selectedItem.images?.length ?? 0) > 1
                ) {
                    event.preventDefault?.();
                    this.setModalImage(0);
                } else if (
                    event.key === "End" &&
                    (this.selectedItem.images?.length ?? 0) > 1
                ) {
                    event.preventDefault?.();
                    this.setModalImage(this.selectedItem.images.length - 1);
                }
                return;
            }

            if (this.showCreate) {
                if (event.key === "Tab") {
                    const sheet =
                        this.dom?.createSheet ?? document.getElementById?.("create-sheet");
                    this.trapFocus(event, sheet);
                } else if (event.key === "Escape" && !this.isSubmitting) {
                    event.preventDefault?.();
                    this.closeCreateModal();
                }
                return;
            }

            if (this.showLogin) {
                if (event.key === "Tab") {
                    const sheet =
                        this.dom?.loginSheet ?? document.getElementById?.("login-sheet");
                    this.trapFocus(event, sheet);
                } else if (event.key === "Escape") {
                    event.preventDefault?.();
                    this.closeLoginModal();
                }
                return;
            }

            const keyLower = event.key?.toLowerCase?.() ?? "";
            if ((event.metaKey || event.ctrlKey) && keyLower === "k") {
                event.preventDefault?.();
                this.focusElement(this.dom?.searchInput, true);
                return;
            }

            if (
                event.key === "/" &&
                !event.metaKey &&
                !event.ctrlKey &&
                !event.altKey &&
                !isEditable
            ) {
                event.preventDefault?.();
                this.focusElement(this.dom?.searchInput, true);
            }
        },

        async login() {
            this.setError("login", "");
            try {
                const data = await apiJson("/api/login", {
                    method: "POST",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({password: this.password}),
                });
                this.token = data.token;
                sessionStorage.setItem("dd_token", data.token);
                this.syncAuthUi(true);
                this.closeLoginModal(this.dom?.createOpenBtn);
            } catch (err) {
                this.setError("login", err?.message ?? "Login failed");
                this.$nextTick(() => {
                    const input =
                        this.dom?.loginPass ?? document.getElementById?.("pass");
                    this.focusElement(input, true);
                });
            }
        },

        openAdminLogin() {
            clearTimeout(this.loginCloseTimer);
            this.dom?.loginOverlay?.getAnimations?.().forEach((anim) => anim.cancel());
            this.dom?.loginSheet?.getAnimations?.().forEach((anim) => anim.cancel());
            this.loginReturnFocusEl =
                document.activeElement ?? this.dom?.loginOpenBtn ?? null;
            this.setError("login", "");
            this.showLogin = true;
            this.syncOverlayVisibility();
            this.$nextTick(() => {
                const input =
                    this.dom?.loginPass ?? document.getElementById?.("pass");
                this.focusElement(input, true);
            });
        },

        closeLoginModal(restoreTarget = null) {
            if (!this.showLogin) return;
            this.showLogin = false;
            this.password = "";
            if (this.dom?.loginPass) this.dom.loginPass.value = "";
            this.setError("login", "");
            const target =
                restoreTarget ?? this.loginReturnFocusEl ?? this.dom?.loginOpenBtn;
            this.loginReturnFocusEl = null;
            this.closeDialogAnimated(
                this.dom?.loginOverlay,
                this.dom?.loginSheet,
                "loginCloseTimer",
                target,
            );
        },

        async logout() {
            const activeToken = this.token;
            this.token = "";
            sessionStorage.removeItem("dd_token");
            this.syncAuthUi(true);
            if (activeToken) {
                await apiJson("/api/logout", {
                    method: "POST",
                    headers: authHeaders(activeToken),
                }).catch(() => {
                });
            }
        },

        openCreateModal() {
            clearTimeout(this.createCloseTimer);
            this.dom?.createOverlay?.getAnimations?.().forEach((anim) => anim.cancel());
            this.dom?.createSheet?.getAnimations?.().forEach((anim) => anim.cancel());
            this.createReturnFocusEl =
                document.activeElement ?? this.dom?.createOpenBtn ?? null;
            this.setError("create", "");
            this.showCreate = true;
            this.syncOverlayVisibility();
            this.syncUploaderUi();
            this.syncCreateSubmitUi();
            this.$nextTick(() => {
                const input =
                    this.dom?.createTitle ?? document.getElementById?.("title");
                this.focusElement(input);
            });
        },

        closeCreateModal(force = false) {
            if ((this.isSubmitting && !force) || !this.showCreate) return;
            this.showCreate = false;
            this.setDragging(false);
            const target = this.createReturnFocusEl ?? this.dom?.createOpenBtn;
            this.createReturnFocusEl = null;
            this.closeDialogAnimated(
                this.dom?.createOverlay,
                this.dom?.createSheet,
                "createCloseTimer",
                target,
            );
        },
    };
}

if (
    typeof document !== "undefined" &&
    typeof document.addEventListener === "function"
) {
    document.addEventListener("DOMContentLoaded", () => {
        void dolphinDrop().init();
    });
}
