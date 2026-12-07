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


// Alpine.js invokes dolphinDrop() and its returned methods from index.html
// noinspection JSUnusedGlobalSymbols
function dolphinDrop() {
  // noinspection JSUnusedGlobalSymbols
  return {
    ...carouselMixin(),
    ...uploaderMixin(),

    categories: CATEGORIES,
    items: [],
    totalItems: 0,
    page: 1,
    hasMore: false,
    loading: true,
    loadingMore: false,
    queryMs: null,
    stats: {
      totalItems: 0,
      totalPhotos: 0,
      categories: {},
    },

    search: "",
    category: "",
    sort: "newest",
    searchTimer: null,
    fetchController: null,
    observer: null,

    themePref: localStorage.getItem("dd_theme") ?? "system",

    selectedItem: null,
    modalOpen: false,
    modalCloseTimer: null,
    lastCardEl: null,
    showLogin: false,
    showCreate: false,
    password: "",
    errorMsg: "",
    token: sessionStorage.getItem("dd_token") ?? "",

    async init() {
      applyTheme(this.themePref);
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      media.addEventListener("change", () => {
        if (this.themePref === "system") {
          applyTheme("system");
        }
      });

      await Promise.all([this.fetchItems(true), this.fetchStats()]);
      this.setupInfiniteScroll();
    },

    setTheme(pref) {
      this.themePref = pref;
      localStorage.setItem("dd_theme", pref);
      applyTheme(pref);
    },

    formatDate,
    formatBytes,

    setupInfiniteScroll() {
      this.$nextTick(() => {
        const sentinel = this.$refs.scrollSentinel;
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
      });
    },

    async fetchStats() {
      try {
        this.stats = await apiJson("/api/stats");
      } catch {
        // Non-critical summary stats
      }
    },

    async fetchItems(reset = true) {
      if (reset) {
        this.fetchController?.abort();
        this.fetchController = new AbortController();
        this.loading = true;
        this.page = 1;
      } else {
        this.loadingMore = true;
      }

      const params = new URLSearchParams({
        q: this.search.trim(),
        category: this.category,
        sort: this.sort,
        page: String(this.page),
        limit: String(PAGE_SIZE),
      });

      try {
        const data = await apiJson(`/api/items?${params}`, {
          signal: this.fetchController?.signal,
        });

        if (reset) {
          this.items = data.items;
        } else {
          const seen = new Set(this.items.map((x) => x.id));
          this.items.push(...data.items.filter((x) => !seen.has(x.id)));
        }

        this.totalItems = data.total;
        this.hasMore = data.hasMore;
        this.queryMs = data.queryMs;
      } catch (err) {
        if (err?.name !== "AbortError") {
          this.errorMsg = err?.message ?? "Failed to load listings";
        }
      } finally {
        this.loading = false;
        this.loadingMore = false;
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

    resetFilters() {
      this.search = "";
      this.category = "";
      this.sort = "newest";
      void this.fetchItems(true);
    },

    openItem(item, event) {
      clearTimeout(this.modalCloseTimer);
      this.errorMsg = "";
      this.lastCardEl = event?.currentTarget ?? null;
      const cardRect = this.lastCardEl?.getBoundingClientRect?.() ?? null;
      this.selectedItem = item;
      this.modalIndex = this.cardIndex(item);
      this.modalOpen = true;
      this.scrollThumbIntoView();

      this.$nextTick(() => {
        const sheet =
            this.$refs.detailSheet ?? document.querySelector(".sheet-lg");
        animateDetailSheet(sheet, cardRect, true);
      });
    },

    closeItem() {
      if (!this.modalOpen) return;
      clearTimeout(this.modalCloseTimer);
      this.errorMsg = "";

      const sheet =
          this.$refs.detailSheet ?? document.querySelector(".sheet-lg");
      const cardRect = this.lastCardEl?.getBoundingClientRect?.() ?? null;
      animateDetailSheet(sheet, cardRect, false);

      this.modalOpen = false;
      this.modalCloseTimer = setTimeout(() => {
        if (!this.modalOpen) {
          this.selectedItem = null;
          this.lastCardEl = null;
        }
      }, 220);
    },

    handleKeydown(event) {
      if (this.selectedItem && this.modalOpen) {
        if (event.key === "Escape") {
          event.preventDefault?.();
          this.closeItem();
        } else if (event.key === "ArrowLeft") {
          this.prevModalImage();
        } else if (event.key === "ArrowRight") {
          this.nextModalImage();
        }
        return;
      }
      if (event.key === "Escape") {
        if (this.showCreate && !this.isSubmitting) {
          event.preventDefault?.();
          this.closeCreateModal();
        }
        if (this.showLogin) {
          event.preventDefault?.();
          this.showLogin = false;
        }
      }
    },

    async login() {
      this.errorMsg = "";
      try {
        const data = await apiJson("/api/login", {
          method: "POST",
          headers: {"Content-Type": "application/json"},
          body: JSON.stringify({password: this.password}),
        });
        this.token = data.token;
        sessionStorage.setItem("dd_token", data.token);
        this.password = "";
        this.showLogin = false;
      } catch (err) {
        this.errorMsg = err?.message ?? "Login failed";
      }
    },

    openAdminLogin() {
      this.errorMsg = "";
      this.showLogin = true;
      this.$nextTick(() => {
        const input = /** @type {HTMLInputElement | null} */ (
            document.getElementById("pass")
        );
        input?.focus();
        input?.select();
      });
    },

    async logout() {
      const activeToken = this.token;
      this.token = "";
      sessionStorage.removeItem("dd_token");
      if (activeToken) {
        await apiJson("/api/logout", {
          method: "POST",
          headers: authHeaders(activeToken),
        }).catch(() => {
        });
      }
    },

    openCreateModal() {
      this.errorMsg = "";
      this.showCreate = true;
    },

    closeCreateModal() {
      if (this.isSubmitting) return;
      this.showCreate = false;
      this.isDragging = false;
    },
  };
}
