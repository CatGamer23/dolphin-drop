function resolveTheme(pref) {
  const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  return pref === "system" ? (dark ? "dark" : "light") : pref;
}

function applyTheme(pref) {
  document.documentElement.dataset.theme = resolveTheme(pref);
  document.documentElement.dataset.themePref = pref;
}

// Apply stored theme before CSS paints to prevent light/dark flash
applyTheme(localStorage.getItem("dd_theme") ?? "system");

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

function dolphinDrop() {
  return {
    ...carouselMixin(),
    ...uploaderMixin(),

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

      await Promise.all([this.fetchConfig(), this.validateSession()]);
      await Promise.all([this.fetchItems(true), this.fetchStats()]);
      this.setupInfiniteScroll();
      await this.openDeepLinkedItem();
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

    clearToolbarGhosts(toolbar) {
      if (!toolbar?.querySelectorAll) return;
      for (const ghost of toolbar.querySelectorAll(".toolbar-ghost")) {
        ghost.getAnimations?.().forEach((anim) => anim.cancel());
        ghost.remove();
      }
    },

    animateToolbarGhost(toolbar, el, rect, toolbarRect, toTransform, duration = 200) {
      if (!toolbar || !el || !rect || !toolbarRect || rect.width <= 0) return;
      const ghost = el.cloneNode?.(true);
      if (!ghost) return;
      ghost.removeAttribute?.("id");
      ghost.setAttribute?.("aria-hidden", "true");
      ghost.disabled = true;
      ghost.classList?.add("toolbar-ghost");
      if (ghost.style) {
        ghost.style.left = `${(rect.left - toolbarRect.left).toFixed(1)}px`;
        ghost.style.top = `${(rect.top - toolbarRect.top).toFixed(1)}px`;
        ghost.style.width = `${rect.width.toFixed(1)}px`;
        ghost.style.height = `${rect.height.toFixed(1)}px`;
      }
      toolbar.appendChild(ghost);
      const anim = ghost.animate?.(
          [
            {opacity: 1, transform: "translate3d(0, 0, 0) scale(1)"},
            {opacity: 0, transform: toTransform},
          ],
          {
            duration,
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

        this.clearToolbarGhosts(d.toolbar);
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

      if (loggedIn) {
        const logoutLast = d.logoutBtn?.getBoundingClientRect?.() ?? null;
        const gdx =
            loginFirst && logoutLast ? logoutLast.left - loginFirst.left : 0;
        const gdy =
            loginFirst && logoutLast ? logoutLast.top - loginFirst.top : 0;
        this.animateToolbarGhost(
            d.toolbar,
            d.loginOpenBtn,
            loginFirst,
            toolbarRect,
            `translate3d(${gdx.toFixed(1)}px, ${gdy.toFixed(1)}px, 0) scale(0.92)`,
            200,
        );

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
        this.animateToolbarGhost(
            d.toolbar,
            d.createOpenBtn,
            createFirst,
            toolbarRect,
            "translate3d(22px, 0, 0) scale(0.9)",
            220,
        );

        const gdx =
            logoutFirst && loginLast ? loginLast.left - logoutFirst.left : 0;
        const gdy =
            logoutFirst && loginLast ? loginLast.top - logoutFirst.top : 0;
        this.animateToolbarGhost(
            d.toolbar,
            d.logoutBtn,
            logoutFirst,
            toolbarRect,
            `translate3d(${gdx.toFixed(1)}px, ${gdy.toFixed(1)}px, 0) scale(0.92)`,
            200,
        );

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
      document.body?.classList?.toggle?.(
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

    async fetchStats() {
      try {
        this.stats = await apiJson("/api/stats");
        this.syncStatsUi();
      } catch {
        // Non-critical summary stats
      }
    },

    syncStatsUi() {
      if (!this.dom) return;
      const count = this.stats.totalPhotos ?? 0;
      this.dom.totalPhotosPill.hidden = count <= 0;
      if (count > 0) {
        this.dom.totalPhotosPill.textContent = `${count.toLocaleString()} indexed photos`;
      }
    },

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

    buildCardElement(item) {
      const hasImages = item.images.length > 0;
      const activeIdx = this.cardIndex(item);

      const carouselChildren = [];
      if (hasImages) {
        const slides = item.images.map((img, idx) =>
            createEl(
                "div",
                {className: "carousel-slide"},
                createEl("img", {
                  alt: `${item.title} — photo ${idx + 1} of ${item.images.length}`,
                  decoding: "async",
                  loading: idx === activeIdx ? "eager" : "lazy",
                  src: `/thumbs/${img}`,
                }),
            ),
        );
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
        if (evt.target?.closest?.("button")) return;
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

    syncCardCarousel(itemId) {
      const card = this.cardEls.get(itemId);
      const item = this.items.find((it) => it.id === itemId);
      if (!card || !item || item.images.length === 0) return;

      const idx = this.cardIndex(item);
      const track = card.querySelector(".carousel-track");
      if (track) {
        track.style.transform = `translate3d(-${idx * 100}%, 0, 0)`;
        const imgs = track.querySelectorAll("img");
        imgs.forEach((img, i) => {
          if (Math.abs(i - idx) <= 1) {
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

    replaceCardInDom(item) {
      const existing = this.cardEls.get(item.id);
      if (!existing || !this.dom) return;
      const next = this.buildCardElement(item);
      this.cardEls.set(item.id, next);
      this.cardSignatures.set(item.id, cardSignature(item));
      existing.replaceWith(next);
    },

    removeCardFromDom(id) {
      const card = this.cardEls.get(id);
      if (card) {
        card.remove();
        this.cardEls.delete(id);
      }
      this.cardSignatures.delete(id);
    },

    isRectNearViewport(rect) {
      if (!rect || rect.width <= 0 || rect.height <= 0) return false;
      const vh = window.innerHeight || 900;
      return rect.bottom >= -120 && rect.top <= vh + 240;
    },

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

    clearExitingCards(stage) {
      if (!stage?.querySelectorAll) return;
      for (const ghost of stage.querySelectorAll(".card-exiting")) {
        ghost.getAnimations?.().forEach((anim) => anim.cancel());
        ghost.remove();
      }
    },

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

      this.clearExitingCards(stage);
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

    async fetchItems(reset = true) {
      if (reset) {
        this.fetchController?.abort();
        this.fetchController = new AbortController();
        this.loading = true;
        this.page = 1;
        this.fetchError = "";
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

    async loadMore() {
      if (!this.hasMore || this.loadingMore) return;
      this.page += 1;
      await this.fetchItems(false);
    },

    onFilterChange() {
      clearTimeout(this.searchTimer);
      this.searchTimer = setTimeout(() => {
        void this.fetchItems(true);
      }, 180);
    },

    clearSearch(keepFocus = false) {
      this.search = "";
      if (this.dom?.searchInput) this.dom.searchInput.value = "";
      if (this.dom?.searchClearBtn) this.dom.searchClearBtn.hidden = true;
      this.onFilterChange();
      if (keepFocus) {
        this.focusElement(this.dom?.searchInput);
      }
    },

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

    renderDetailModal() {
      if (!this.dom || !this.selectedItem) return;
      const d = this.dom;
      const item = this.selectedItem;
      const imgs = item.images ?? [];
      const hasImages = imgs.length > 0;
      const multi = imgs.length > 1;
      const showThumbs = hasImages && (multi || Boolean(this.token));
      const isClaimed = item.status === "Claimed";

      d.detailCategory.textContent = item.category;
      if (d.detailStatusBadge) {
        d.detailStatusBadge.textContent = isClaimed ? "Claimed" : "Unclaimed";
        d.detailStatusBadge.className = isClaimed
            ? "badge badge-status is-claimed"
            : "badge badge-status is-unclaimed";
      }
      d.detailDate.textContent = `Logged ${formatDate(item.created_at)}`;
      d.detailTitle.textContent = item.title;
      d.detailLocation.textContent = item.location;
      d.detailDescription.textContent = item.description;

      d.detailCarousel.hidden = !hasImages;
      d.detailPrevBtn.hidden = !multi;
      d.detailNextBtn.hidden = !multi;
      d.detailCounter.hidden = !multi;
      d.detailThumbs.hidden = !showThumbs;

      const imagesKey = `${item.id}\0${imgs.join(",")}\0${Boolean(this.token)}`;
      if (imagesKey !== this.renderedModalImagesKey) {
        this.renderedModalImagesKey = imagesKey;
        d.detailTrack.replaceChildren();
        if (hasImages) {
          const trackFrag = document.createDocumentFragment();
          imgs.forEach((img, idx) => {
            const slide = createEl(
                "div",
                {className: "modal-slide"},
                createEl("img", {
                  alt: `${item.title} — photo ${idx + 1} of ${imgs.length}`,
                  className: "detail-img",
                  decoding: "async",
                  loading: Math.abs(idx - this.modalIndex) <= 1 ? "eager" : "lazy",
                  src: `/uploads/${img}`,
                }),
            );
            trackFrag.appendChild(slide);
          });
          d.detailTrack.appendChild(trackFrag);
        }

        d.detailThumbs.replaceChildren();
        if (showThumbs) {
          const frag = document.createDocumentFragment();
          imgs.forEach((img, idx) => {
            const btn = createEl(
                "button",
                {
                  "aria-label": `Select photo ${idx + 1}`,
                  className:
                      idx === this.modalIndex
                          ? "modal-thumb-btn is-active"
                          : "modal-thumb-btn",
                  type: "button",
                },
                createEl("img", {
                  alt: `${item.title} thumbnail ${idx + 1}`,
                  loading: "lazy",
                  src: `/thumbs/${img}`,
                }),
            );
            btn.addEventListener("click", () => this.setModalImage(idx));

            if (this.token) {
              const removeBtn = createEl("button", {
                "aria-label": `Remove photo ${idx + 1}`,
                className: "modal-thumb-remove",
                title: "Remove this photo",
                type: "button",
                text: "\u00d7",
              });
              removeBtn.addEventListener("click", (evt) => {
                evt.stopPropagation();
                void this.removePhotoFromSelected(img);
              });
              frag.appendChild(
                  createEl("div", {className: "modal-thumb-wrap"}, btn, removeBtn),
              );
            } else {
              frag.appendChild(btn);
            }
          });
          d.detailThumbs.appendChild(frag);
        }

        this.syncModalPhoto(false);
      }
      this.syncDetailAppendUi();
      this.syncDetailAdminUi();
    },

    syncModalPhoto(animate = true) {
      if (!this.dom || !this.selectedItem) return;
      const d = this.dom;
      const imgs = this.selectedItem.images ?? [];
      const active = this.activeModalImage();

      if (d.detailTrack) {
        if (!animate) {
          d.detailTrack.classList.add("is-instant");
        }
        d.detailTrack.style.transform = `translate3d(-${this.modalIndex * 100}%, 0, 0)`;
        if (!animate) {
          void d.detailTrack.offsetWidth;
          d.detailTrack.classList.remove("is-instant");
        }
        const slideImgs = d.detailTrack.querySelectorAll("img");
        slideImgs.forEach((img, i) => {
          if (Math.abs(i - this.modalIndex) <= 1) {
            img.loading = "eager";
          }
        });
      }

      d.detailCounter.hidden = imgs.length <= 1;
      d.detailCounter.textContent = `Photo ${this.modalIndex + 1} of ${imgs.length}`;

      d.detailFullLink.hidden = !active;
      d.detailFullLink.href = active
          ? `/gallery?item=${encodeURIComponent(this.selectedItem.id)}&photo=${this.modalIndex}`
          : "#";
      d.detailFullLink.textContent =
          imgs.length > 1
              ? "Open Full Photos in New Tab"
              : "Open Full Photo in New Tab";

      const thumbBtns = d.detailThumbs.querySelectorAll(".modal-thumb-btn");
      thumbBtns.forEach((btn, i) => {
        btn.classList.toggle("is-active", i === this.modalIndex);
      });
    },

    syncDetailAppendUi() {
      if (!this.dom || !this.selectedItem) return;
      const d = this.dom;
      const count = this.selectedItem.images?.length ?? 0;
      const slots = Math.max(0, this.maxPhotos - count);
      const loggedIn = Boolean(this.token);
      d.detailAppendWrap.hidden = !loggedIn || slots === 0;
      if (d.detailAppendLabel) d.detailAppendLabel.hidden = slots === 0;
      d.detailSlotsLeft.textContent = String(slots);
      d.detailAppendInput.disabled = this.isAppendingPhotos || this.isRemovingPhoto;
      d.detailAppendStatus.hidden = !this.isAppendingPhotos;
      if (this.isAppendingPhotos) {
        d.detailAppendStatus.textContent = "Uploading & compressing...";
      }
    },

    getDeleteAvailability(item) {
      if (!item || item.status !== "Claimed" || !item.claimed_at) {
        return {
          canDelete: false,
          buttonText: "Mark Claimed to Remove",
          remainingMs: 0,
        };
      }
      const delayMs = Math.max(0, (this.claimDeleteDelayHours ?? 24) * 3600 * 1000);
      const claimedMs = Date.parse(item.claimed_at);
      if (!Number.isFinite(claimedMs) || delayMs === 0) {
        return {canDelete: true, buttonText: "Remove Listing", remainingMs: 0};
      }
      const remainingMs = claimedMs + delayMs - Date.now();
      if (remainingMs <= 0) {
        return {canDelete: true, buttonText: "Remove Listing", remainingMs: 0};
      }
      return {
        canDelete: false,
        buttonText: `Remove Unlocks in ${formatDurationShort(remainingMs)}`,
        remainingMs,
      };
    },

    clearInlineGhosts(container) {
      if (!container?.querySelectorAll) return;
      for (const ghost of container.querySelectorAll(".inline-ghost")) {
        ghost.getAnimations?.().forEach((anim) => anim.cancel());
        ghost.remove();
      }
    },

    spawnInlineGhost(container, el, rect, containerRect, toTransform, duration = 170) {
      if (!container || !el || !rect || !containerRect || rect.width <= 0) return;
      const ghost = el.cloneNode?.(true);
      if (!ghost) return;
      ghost.removeAttribute?.("id");
      ghost.setAttribute?.("aria-hidden", "true");
      ghost.disabled = true;
      ghost.classList?.add("inline-ghost");
      if (ghost.style) {
        ghost.style.left = `${(rect.left - containerRect.left).toFixed(1)}px`;
        ghost.style.top = `${(rect.top - containerRect.top).toFixed(1)}px`;
        ghost.style.width = `${rect.width.toFixed(1)}px`;
        ghost.style.height = `${rect.height.toFixed(1)}px`;
      }
      container.appendChild(ghost);
      const anim = ghost.animate?.(
          [
            {opacity: 1, transform: "translate3d(0, 0, 0) scale(1)"},
            {opacity: 0, transform: toTransform},
          ],
          {duration, easing: "ease-out", fill: "forwards"},
      );
      if (anim) {
        anim.onfinish = () => ghost.remove();
        anim.oncancel = () => ghost.remove();
      } else {
        ghost.remove();
      }
    },

    flipShift(el, firstRect) {
      if (!el?.animate || !firstRect || prefersReducedMotion()) return;
      const lastRect = el.getBoundingClientRect?.();
      if (!lastRect || lastRect.width <= 0) return;
      const dx = firstRect.left - lastRect.left;
      const dy = firstRect.top - lastRect.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.animate(
            [
              {transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`},
              {transform: "translate3d(0, 0, 0)"},
            ],
            {duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)"},
        );
      }
    },

    syncDetailAdminUi() {
      if (!this.dom || !this.selectedItem) return;
      const d = this.dom;
      const loggedIn = Boolean(this.token);
      const item = this.selectedItem;
      const isClaimed = item.status === "Claimed";
      const editing = loggedIn && this.isEditingItem;

      clearTimeout(this.deleteUnlockTimer);

      if (d.detailContent) d.detailContent.hidden = editing;
      if (d.detailEditForm) d.detailEditForm.hidden = !editing;
      if (d.detailAdminBar) d.detailAdminBar.hidden = !loggedIn;

      if (d.detailEditBtn) {
        d.detailEditBtn.textContent = editing ? "Cancel Edit" : "Edit Details";
        d.detailEditBtn.disabled = this.isSavingEdit;
      }
      if (d.detailEditSaveBtn) {
        d.detailEditSaveBtn.hidden = !editing;
        d.detailEditSaveBtn.disabled = this.isSavingEdit;
        d.detailEditSaveBtn.textContent = this.isSavingEdit
            ? "Saving..."
            : "Save Changes";
      }

      if (d.detailClaimBtn) {
        d.detailClaimBtn.disabled = this.isUpdatingStatus;
        d.detailClaimBtn.classList.toggle("is-active-claim", isClaimed);
        d.detailClaimBtn.textContent = isClaimed
            ? "Mark Unclaimed"
            : "Mark as Claimed";
      }

      const availability = this.getDeleteAvailability(item);
      if (!availability.canDelete) {
        this.confirmingDelete = false;
      }

      if (d.detailDeleteArea) d.detailDeleteArea.hidden = !loggedIn;

      if (d.detailDeleteBtn) {
        const nextText = this.isDeletingItem
            ? "Removing..."
            : availability.buttonText;
        const nextDisabled = !availability.canDelete || this.isDeletingItem;
        d.detailDeleteBtn.hidden = !loggedIn || this.confirmingDelete;
        d.detailDeleteBtn.disabled = nextDisabled;
        d.detailDeleteBtn.textContent = nextText;
      }
      if (d.detailDeleteConfirm) {
        d.detailDeleteConfirm.hidden = !(loggedIn && this.confirmingDelete);
      }
      if (d.detailDeleteConfirmBtn) {
        d.detailDeleteConfirmBtn.disabled = this.isDeletingItem;
        d.detailDeleteConfirmBtn.textContent = this.isDeletingItem
            ? "Removing..."
            : "Yes, Remove";
      }
      if (d.detailDeleteCancelBtn) {
        d.detailDeleteCancelBtn.disabled = this.isDeletingItem;
      }

      if (
          loggedIn &&
          this.modalOpen &&
          availability.remainingMs > 0 &&
          availability.remainingMs <= 3_600_000
      ) {
        this.deleteUnlockTimer = setTimeout(() => {
          this.syncDetailAdminUi();
        }, Math.min(availability.remainingMs + 50, 30_000));
      }
    },

    toggleItemEdit() {
      if (!this.token || !this.selectedItem) return;
      if (this.isEditingItem) {
        this.cancelItemEdit(true);
      } else {
        this.openItemEdit();
      }
    },

    resetEditFormInlineStyles() {
      if (this.editExpandRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this.editExpandRaf);
        this.editExpandRaf = null;
      }
      if (this.editScrollRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this.editScrollRaf);
        this.editScrollRaf = null;
      }
      const form = this.dom?.detailEditForm;
      if (form?.style) {
        form.style.height = "";
        form.style.overflow = "";
        form.style.opacity = "";
      }
    },

    openItemEdit() {
      if (!this.dom || !this.selectedItem) return;
      const d = this.dom;
      const item = this.selectedItem;
      const reduceMotion = prefersReducedMotion();
      this.setError("detail", "");
      this.resetEditFormInlineStyles();

      const contentHeight = d.detailContent?.getBoundingClientRect?.().height ?? 0;
      const editFirst = !reduceMotion ? d.detailEditBtn?.getBoundingClientRect?.() : null;
      const claimFirst = !reduceMotion ? d.detailClaimBtn?.getBoundingClientRect?.() : null;
      this.clearInlineGhosts(d.detailAdminBar);
      d.detailEditBtn?.getAnimations?.().forEach((a) => a.cancel());
      d.detailEditSaveBtn?.getAnimations?.().forEach((a) => a.cancel());
      d.detailClaimBtn?.getAnimations?.().forEach((a) => a.cancel());

      this.isEditingItem = true;
      if (d.detailEditTitle) d.detailEditTitle.value = item.title;
      if (d.detailEditCategory) d.detailEditCategory.value = item.category;
      if (d.detailEditLocation) d.detailEditLocation.value = item.location;
      if (d.detailEditDescription) d.detailEditDescription.value = item.description;
      this.syncDetailAdminUi();

      const formTargetHeight =
          d.detailEditForm?.scrollHeight ??
          d.detailEditForm?.getBoundingClientRect?.().height ??
          0;
      const targetTop = this.computeEditTargetScrollTop();
      const sheet = d.detailSheet;
      const startScrollTop = sheet?.scrollTop ?? 0;

      if (!reduceMotion) {
        this.flipShift(d.detailEditBtn, editFirst);
        this.flipShift(d.detailClaimBtn, claimFirst);
        d.detailEditSaveBtn?.animate?.(
            [
              {opacity: 0, transform: "scale(0.86)"},
              {opacity: 1, transform: "scale(1)"},
            ],
            {duration: 240, delay: 20, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards"},
        );
      }

      if (
          !reduceMotion &&
          typeof requestAnimationFrame === "function" &&
          typeof performance !== "undefined" &&
          contentHeight > 0 &&
          formTargetHeight > contentHeight &&
          d.detailEditForm?.style
      ) {
        d.detailEditForm.style.height = `${contentHeight.toFixed(1)}px`;
        d.detailEditForm.style.overflow = "hidden";
        d.detailEditForm.style.opacity = "0.4";
        const duration = 360;
        const startTime = performance.now();
        const step = (now) => {
          const t = Math.min(1, (now - startTime) / duration);
          const eased =
              t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
          d.detailEditForm.style.height = `${(contentHeight + (formTargetHeight - contentHeight) * eased).toFixed(1)}px`;
          d.detailEditForm.style.opacity = String(0.4 + 0.6 * eased);
          if (sheet && targetTop !== null) {
            sheet.scrollTop = startScrollTop + (targetTop - startScrollTop) * eased;
          }
          if (t < 1) {
            this.editExpandRaf = requestAnimationFrame(step);
          } else {
            this.editExpandRaf = null;
            d.detailEditForm.style.height = "";
            d.detailEditForm.style.overflow = "";
            d.detailEditForm.style.opacity = "";
            if (sheet && targetTop !== null) {
              sheet.scrollTop = targetTop;
            }
          }
        };
        this.editExpandRaf = requestAnimationFrame(step);
        this.$nextTick(() => this.focusElement(d.detailEditTitle));
        return;
      }

      if (!reduceMotion) {
        d.detailEditForm?.animate?.(
            [
              {opacity: 0, transform: "translate3d(0, 4px, 0)"},
              {opacity: 1, transform: "translate3d(0, 0, 0)"},
            ],
            {duration: 220, easing: "cubic-bezier(0.22, 1, 0.36, 1)"},
        );
      }
      this.$nextTick(() => {
        this.focusElement(d.detailEditTitle);
        this.scrollEditIntoView(reduceMotion);
      });
    },

    computeEditTargetScrollTop() {
      const d = this.dom;
      if (
          !d?.detailEditForm ||
          !d.detailSheet ||
          !d.detailEditForm.getBoundingClientRect ||
          !d.detailSheet.getBoundingClientRect
      ) {
        return null;
      }
      const sheetRect = d.detailSheet.getBoundingClientRect();
      const formRect = d.detailEditForm.getBoundingClientRect();
      const footerRect =
          d.detailDeleteArea?.closest?.(".sheet-footer")?.getBoundingClientRect?.() ??
          null;
      const bottomRects = [
        d.detailAdminBar?.getBoundingClientRect?.(),
        !d.detailAppendWrap?.hidden ? d.detailAppendWrap?.getBoundingClientRect?.() : null,
        !d.detailFullLink?.hidden ? d.detailFullLink?.getBoundingClientRect?.() : null,
        !d.detailDeleteArea?.hidden ? d.detailDeleteArea?.getBoundingClientRect?.() : null,
        footerRect,
      ].filter((r) => r && (r.height ?? 0) > 0);
      const targetBottom = bottomRects.reduce(
          (max, r) => Math.max(max, r.bottom),
          formRect.bottom,
      );
      const pad = 28;
      if (targetBottom > sheetRect.bottom - pad) {
        const needed = targetBottom - (sheetRect.bottom - pad);
        const maxShift = Math.max(0, formRect.top - (sheetRect.top + 16));
        return (d.detailSheet.scrollTop ?? 0) + Math.min(needed, maxShift);
      }
      if (formRect.top < sheetRect.top + 16) {
        const delta = formRect.top - (sheetRect.top + 16);
        return Math.max(0, (d.detailSheet.scrollTop ?? 0) + delta);
      }
      return null;
    },

    smoothScrollSheet(sheet, targetTop, duration = 420) {
      if (!sheet) return;
      const startTop = sheet.scrollTop ?? 0;
      const distance = targetTop - startTop;
      if (Math.abs(distance) < 1) return;

      if (
          prefersReducedMotion() ||
          typeof requestAnimationFrame !== "function" ||
          typeof performance === "undefined"
      ) {
        if (typeof sheet.scrollTo === "function") {
          sheet.scrollTo({top: targetTop, behavior: "auto"});
        } else {
          sheet.scrollTop = targetTop;
        }
        return;
      }

      if (this.editScrollRaf && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(this.editScrollRaf);
      }
      const startTime = performance.now();
      const step = (now) => {
        const elapsed = now - startTime;
        const t = Math.min(1, elapsed / duration);
        const eased =
            t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        sheet.scrollTop = startTop + distance * eased;
        if (t < 1) {
          this.editScrollRaf = requestAnimationFrame(step);
        } else {
          this.editScrollRaf = null;
        }
      };
      this.editScrollRaf = requestAnimationFrame(step);
    },

    scrollEditIntoView(reduceMotion = prefersReducedMotion()) {
      const d = this.dom;
      if (!d?.detailEditForm) return;
      const targetTop = this.computeEditTargetScrollTop();
      if (targetTop !== null && d.detailSheet) {
        if (reduceMotion) {
          if (typeof d.detailSheet.scrollTo === "function") {
            d.detailSheet.scrollTo({top: targetTop, behavior: "auto"});
          } else {
            d.detailSheet.scrollTop = targetTop;
          }
        } else {
          this.smoothScrollSheet(d.detailSheet, targetTop, 420);
        }
        return;
      }
      d.detailEditForm.scrollIntoView?.({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "nearest",
      });
    },

    cancelItemEdit(restoreFocus = true) {
      if (!this.isEditingItem) return;
      const d = this.dom;
      const reduceMotion = prefersReducedMotion();
      this.resetEditFormInlineStyles();

      const barRect = !reduceMotion ? d?.detailAdminBar?.getBoundingClientRect?.() : null;
      const saveFirst = !reduceMotion ? d?.detailEditSaveBtn?.getBoundingClientRect?.() : null;
      const editFirst = !reduceMotion ? d?.detailEditBtn?.getBoundingClientRect?.() : null;
      const claimFirst = !reduceMotion ? d?.detailClaimBtn?.getBoundingClientRect?.() : null;
      this.clearInlineGhosts(d?.detailAdminBar);
      d?.detailEditBtn?.getAnimations?.().forEach((a) => a.cancel());
      d?.detailEditSaveBtn?.getAnimations?.().forEach((a) => a.cancel());
      d?.detailClaimBtn?.getAnimations?.().forEach((a) => a.cancel());

      this.isEditingItem = false;
      this.setError("detail", "");
      this.syncDetailAdminUi();

      if (!reduceMotion && d) {
        this.spawnInlineGhost(
            d.detailAdminBar,
            d.detailEditSaveBtn,
            saveFirst,
            barRect,
            "translate3d(-6px, 0, 0) scale(0.86)",
            170,
        );
        this.flipShift(d.detailEditBtn, editFirst);
        this.flipShift(d.detailClaimBtn, claimFirst);
        d.detailContent?.animate?.(
            [
              {opacity: 0, transform: "translate3d(0, 6px, 0)"},
              {opacity: 1, transform: "translate3d(0, 0, 0)"},
            ],
            {duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)"},
        );
      }
      if (restoreFocus) {
        this.$nextTick(() => this.focusElement(d?.detailEditBtn));
      }
    },

    beginDeleteConfirm() {
      if (!this.selectedItem || !this.token) return;
      const availability = this.getDeleteAvailability(this.selectedItem);
      if (!availability.canDelete) return;

      const d = this.dom;
      const btn = d?.detailDeleteBtn;
      const box = d?.detailDeleteConfirm;
      const area = d?.detailDeleteArea;
      const reduceMotion = prefersReducedMotion();

      const areaRect = !reduceMotion ? area?.getBoundingClientRect?.() : null;
      const btnFirst = !reduceMotion ? btn?.getBoundingClientRect?.() : null;
      this.clearInlineGhosts(area);
      btn?.getAnimations?.().forEach((a) => a.cancel());
      box?.getAnimations?.().forEach((a) => a.cancel());

      this.confirmingDelete = true;
      this.syncDetailAdminUi();

      if (!reduceMotion && box?.animate) {
        this.spawnInlineGhost(
            area,
            btn,
            btnFirst,
            areaRect,
            "translate3d(0, 0, 0) scale(0.92)",
            160,
        );
        box.animate(
            [
              {opacity: 0, transform: "scale(0.95)"},
              {opacity: 1, transform: "scale(1)"},
            ],
            {duration: 200, easing: "cubic-bezier(0.22, 1, 0.36, 1)"},
        );
      }
      this.$nextTick(() => this.focusElement(d?.detailDeleteCancelBtn));
    },

    cancelDeleteConfirm() {
      if (!this.confirmingDelete) return;
      const d = this.dom;
      const box = d?.detailDeleteConfirm;
      const btn = d?.detailDeleteBtn;
      const area = d?.detailDeleteArea;
      const reduceMotion = prefersReducedMotion();

      const areaRect = !reduceMotion ? area?.getBoundingClientRect?.() : null;
      const boxFirst = !reduceMotion ? box?.getBoundingClientRect?.() : null;
      this.clearInlineGhosts(area);
      box?.getAnimations?.().forEach((a) => a.cancel());
      btn?.getAnimations?.().forEach((a) => a.cancel());

      this.confirmingDelete = false;
      this.syncDetailAdminUi();

      if (!reduceMotion && btn?.animate) {
        this.spawnInlineGhost(
            area,
            box,
            boxFirst,
            areaRect,
            "translate3d(0, 0, 0) scale(0.95)",
            150,
        );
        btn.animate(
            [
              {opacity: 0, transform: "scale(0.94)"},
              {opacity: 1, transform: "scale(1)"},
            ],
            {duration: 200, delay: 20, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards"},
        );
      }
      this.$nextTick(() => this.focusElement(btn));
    },

    syncUrlForSelectedItem(itemId) {
      const href = window?.location?.href;
      const replaceState = window?.history?.replaceState;
      if (!href || typeof replaceState !== "function") return;
      try {
        const url = new URL(href);
        if (itemId) {
          url.searchParams.set("item", itemId);
        } else {
          url.searchParams.delete("item");
        }
        replaceState.call(window.history, null, "", url.toString());
      } catch {
        // Ignore URL sync errors in restricted environments
      }
    },

    async openDeepLinkedItem() {
      const search = window?.location?.search;
      if (!search) return;
      const itemId = new URLSearchParams(search).get("item")?.trim();
      if (!itemId) return;

      const existing = this.items.find((it) => it.id === itemId);
      if (existing) {
        const cardEl = this.cardEls.get(itemId) ?? null;
        this.openItem(existing, cardEl ? {currentTarget: cardEl} : undefined);
        return;
      }
      try {
        const item = await apiJson(`/api/items/${encodeURIComponent(itemId)}`);
        if (item?.id) {
          this.openItem(item);
        }
      } catch {
        this.syncUrlForSelectedItem(null);
      }
    },

    resetCopyLinkUi() {
      clearTimeout(this.copyLinkTimer);
      if (this.dom?.detailCopyLinkBtn) {
        this.dom.detailCopyLinkBtn.classList?.remove?.("is-copied");
      }
      if (this.dom?.detailCopyLinkLabel) {
        this.dom.detailCopyLinkLabel.textContent = "Copy Link";
      }
    },

    async copySelectedItemLink() {
      if (!this.selectedItem) return;
      const baseHref = window?.location?.href ?? "http://localhost/";
      const url = new URL(baseHref);
      url.searchParams.set("item", this.selectedItem.id);
      const link = url.toString();

      try {
        if (navigator?.clipboard?.writeText) {
          await navigator.clipboard.writeText(link);
        } else if (document?.createElement && document?.body) {
          const ta = document.createElement("textarea");
          ta.value = link;
          ta.setAttribute("readonly", "");
          ta.className = "sr-only";
          document.body.appendChild(ta);
          ta.select();
          document.execCommand?.("copy");
          ta.remove();
        }
      } catch {
        // Proceed with visual feedback even if clipboard is mocked/restricted
      }

      clearTimeout(this.copyLinkTimer);
      if (this.dom?.detailCopyLinkBtn) {
        this.dom.detailCopyLinkBtn.classList?.remove?.("is-copied");
        void this.dom.detailCopyLinkBtn.offsetWidth;
        this.dom.detailCopyLinkBtn.classList?.add?.("is-copied");
      }
      if (this.dom?.detailCopyLinkLabel) {
        this.dom.detailCopyLinkLabel.textContent = "Copied";
      }
      this.copyLinkTimer = setTimeout(() => {
        this.resetCopyLinkUi();
      }, 1800);
    },

    syncUploaderUi() {
      if (!this.dom) return;
      const d = this.dom;
      const count = this.photoPreviews.length;
      d.clearPhotosBtn.hidden = count === 0;
      d.dropzoneSub.textContent = `${count} / ${this.maxPhotos} selected · JPEG, PNG, or WebP`;
      d.previewGrid.hidden = count === 0;

      d.previewGrid.replaceChildren();
      if (count === 0) return;

      const frag = document.createDocumentFragment();
      this.photoPreviews.forEach((photo, idx) => {
        const leftBtn = createEl("button", {
          "aria-label": "Move photo left",
          className: "preview-act-btn",
          disabled: idx === 0,
          type: "button",
          text: "\u2039",
        });
        leftBtn.addEventListener("click", (evt) => {
          evt.stopPropagation();
          this.moveQueuedPhoto(idx, -1);
        });

        const rightBtn = createEl("button", {
          "aria-label": "Move photo right",
          className: "preview-act-btn",
          disabled: idx === count - 1,
          type: "button",
          text: "\u203a",
        });
        rightBtn.addEventListener("click", (evt) => {
          evt.stopPropagation();
          this.moveQueuedPhoto(idx, 1);
        });

        const removeBtn = createEl("button", {
          "aria-label": "Remove photo",
          className: "preview-act-btn is-remove",
          type: "button",
          text: "\u00d7",
        });
        removeBtn.addEventListener("click", (evt) => {
          evt.stopPropagation();
          this.removeQueuedPhoto(idx);
        });

        const card = createEl(
            "div",
            {className: "preview-card"},
            createEl("img", {alt: photo.name, src: photo.url}),
            createEl("span", {
              className: "preview-badge",
              text: idx === 0 ? "Cover" : `#${idx + 1}`,
            }),
            createEl("div", {className: "preview-actions"}, leftBtn, rightBtn, removeBtn),
            createEl("div", {
              className: "preview-meta",
              text: formatBytes(photo.size),
            }),
        );
        frag.appendChild(card);
      });
      d.previewGrid.appendChild(frag);
    },

    syncCreateSubmitUi() {
      if (!this.dom) return;
      const d = this.dom;
      d.uploadProgressWrap.hidden = !this.isSubmitting;
      d.uploadProgressBar.value = this.uploadProgress;
      d.uploadProgressLabel.textContent =
          this.uploadProgress < 100
              ? `Uploading (${this.uploadProgress}%)...`
              : "Processing & compressing images...";
      d.createCancelBtn.disabled = this.isSubmitting;
      d.createSubmitBtn.disabled = this.isSubmitting;
      d.createSubmitBtn.textContent = this.isSubmitting
          ? "Posting..."
          : "Post Listing";
    },

    openItem(item, event) {
      clearTimeout(this.modalCloseTimer);
      clearTimeout(this.deleteUnlockTimer);
      this.setError("detail", "");
      this.resetEditFormInlineStyles();
      this.isEditingItem = false;
      this.confirmingDelete = false;
      this.resetCopyLinkUi();
      const cardEl = event?.currentTarget ?? this.cardEls.get(item.id) ?? null;
      this.lastCardEl = cardEl;
      this.detailReturnFocusEl = cardEl ?? document.activeElement ?? null;
      const cardRect = cardEl?.getBoundingClientRect?.() ?? null;
      this.dom?.detailOverlay?.getAnimations?.().forEach((anim) => anim.cancel());
      this.selectedItem = item;
      this.renderedModalImagesKey = "";
      this.modalIndex = 0;
      this.modalOpen = true;
      this.syncUrlForSelectedItem(item.id);
      this.syncDocumentTitle();
      this.renderDetailModal();
      this.syncOverlayVisibility();
      this.scrollThumbIntoView();

      this.$nextTick(() => {
        const sheet =
            this.dom?.detailSheet ??
            this.$refs.detailSheet ??
            document.querySelector(".sheet-lg");
        if (sheet && "scrollTop" in sheet) {
          sheet.scrollTop = 0;
        }
        this.focusElement(sheet);
        animateDetailSheet(sheet, cardRect, true);
      });
    },

    closeItem() {
      if (!this.modalOpen) return;
      clearTimeout(this.modalCloseTimer);
      clearTimeout(this.deleteUnlockTimer);
      this.setError("detail", "");
      this.resetEditFormInlineStyles();
      this.isEditingItem = false;
      this.confirmingDelete = false;
      this.resetCopyLinkUi();
      this.syncUrlForSelectedItem(null);

      const sheet =
          this.dom?.detailSheet ??
          this.$refs.detailSheet ??
          document.querySelector(".sheet-lg");
      const liveCard =
          (this.lastCardEl?.isConnected ? this.lastCardEl : null) ??
          this.cardEls.get(this.selectedItem?.id) ??
          this.lastCardEl;
      const cardRect = liveCard?.getBoundingClientRect?.() ?? null;
      const returnTarget = liveCard ?? this.detailReturnFocusEl;
      animateDetailSheet(sheet, cardRect, false);
      animateOverlayFade(this.dom?.detailOverlay, false, 265, true);

      this.modalOpen = false;
      this.renderedModalImagesKey = "";
      this.syncDocumentTitle();
      this.modalCloseTimer = setTimeout(() => {
        if (!this.modalOpen) {
          this.syncOverlayVisibility();
          this.selectedItem = null;
          this.lastCardEl = null;
          this.detailReturnFocusEl = null;
          this.focusElement(returnTarget);
        }
      }, 280);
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

    setDragging(active) {
      this.isDragging = active;
      this.dom?.dropzone?.classList.toggle("is-dragover", active);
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
