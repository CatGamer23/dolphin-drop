const MAX_PHOTOS_PER_ITEM = 10;
const PAGE_SIZE = 36;

async function apiJson(url, options = {}) {
  const res = await fetch(url, options);
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error ?? `Request failed (${res.status})`);
  }
  return data;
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
        parsed = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(parsed);
      } else {
        reject(new Error(parsed?.error ?? `Upload failed (${xhr.status})`));
      }
    });

    xhr.addEventListener("error", () => reject(new Error("Network error")));
    xhr.addEventListener("abort", () => reject(new Error("Upload aborted")));
    xhr.send(formData);
  });
}

function dolphinDrop() {
  return {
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

    cardIndices: {},
    touchStarts: {},
    modalTouchX: null,

    selectedItem: null,
    modalOpen: false,
    modalCloseTimer: null,
    lastCardEl: null,
    modalIndex: 0,
    showLogin: false,
    showCreate: false,
    password: "",
    errorMsg: "",
    token: sessionStorage.getItem("dd_token") ?? "",

    maxPhotos: MAX_PHOTOS_PER_ITEM,
    photoPreviews: [],
    isDragging: false,
    isSubmitting: false,
    isAppendingPhotos: false,
    uploadProgress: 0,
    draft: {
      title: "",
      category: "Electronics",
      location: "",
      description: "",
    },

    async init() {
      this.applyTheme(this.themePref);
      const media = window.matchMedia("(prefers-color-scheme: dark)");
      media.addEventListener("change", () => {
        if (this.themePref === "system") {
          this.applyTheme("system");
        }
      });

      await Promise.all([this.fetchItems(true), this.fetchStats()]);
      this.setupInfiniteScroll();
    },

    setTheme(pref) {
      this.themePref = pref;
      localStorage.setItem("dd_theme", pref);
      this.applyTheme(pref);
    },

    applyTheme(pref) {
      const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      const resolved = pref === "system" ? (dark ? "dark" : "light") : pref;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.dataset.themePref = pref;
    },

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
              this.loadMore();
            }
          },
          { rootMargin: "420px" },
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
          const fresh = data.items.filter((x) => !seen.has(x.id));
          this.items.push(...fresh);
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
        this.fetchItems(true);
      }, 180);
    },

    resetFilters() {
      this.search = "";
      this.category = "";
      this.sort = "newest";
      this.fetchItems(true);
    },

    formatDate(iso) {
      if (!iso) return "";
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return "";
      return date.toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
      });
    },

    formatBytes(bytes) {
      if (bytes < 1024 * 1024) {
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
      }
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    },

    cardIndex(item) {
      const idx = this.cardIndices[item.id] ?? 0;
      return idx >= item.images.length ? 0 : idx;
    },

    setCardImage(itemId, idx) {
      this.cardIndices[itemId] = idx;
    },

    prevCardImage(item) {
      if (!item.images.length) return;
      const cur = this.cardIndex(item);
      this.cardIndices[item.id] =
        (cur - 1 + item.images.length) % item.images.length;
    },

    nextCardImage(item) {
      if (!item.images.length) return;
      const cur = this.cardIndex(item);
      this.cardIndices[item.id] = (cur + 1) % item.images.length;
    },

    onCardTouchStart(itemId, event) {
      const touch = event.changedTouches?.[0];
      if (touch) {
        this.touchStarts[itemId] = touch.clientX;
      }
    },

    onCardTouchEnd(item, event) {
      const startX = this.touchStarts[item.id];
      delete this.touchStarts[item.id];
      const touch = event.changedTouches?.[0];
      if (startX == null || !touch || item.images.length <= 1) return;
      const dx = touch.clientX - startX;
      if (Math.abs(dx) < 35) return;
      if (dx < 0) this.nextCardImage(item);
      else this.prevCardImage(item);
    },

    getCardTransform(sheet, cardRect) {
      if (!cardRect || cardRect.width <= 0 || cardRect.height <= 0) {
        return "translate3d(0, 22px, 0) scale(0.92)";
      }
      const sheetRect = sheet.getBoundingClientRect();
      const cardCx = cardRect.left + cardRect.width / 2;
      const cardCy = cardRect.top + cardRect.height / 2;
      const sheetCx = sheetRect.left + sheetRect.width / 2;
      const sheetCy = sheetRect.top + sheetRect.height / 2;
      const dx = Math.max(-480, Math.min(480, cardCx - sheetCx));
      const dy = Math.max(-360, Math.min(360, cardCy - sheetCy));
      const scale = Math.max(
        0.35,
        Math.min(0.85, cardRect.width / Math.max(1, sheetRect.width)),
      );
      return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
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
        const reduceMotion = window.matchMedia?.(
          "(prefers-reduced-motion: reduce)",
        )?.matches;
        if (!sheet?.animate || reduceMotion) return;

        sheet.getAnimations?.().forEach((anim) => anim.cancel());
        const fromTransform = this.getCardTransform(sheet, cardRect);

        sheet.animate(
          [
            { opacity: 0, transform: fromTransform },
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
          ],
          {
            duration: 280,
            easing: "cubic-bezier(0.16, 1, 0.3, 1)",
            fill: "none",
          },
        );
      });
    },

    closeItem() {
      if (!this.modalOpen) return;
      clearTimeout(this.modalCloseTimer);
      this.errorMsg = "";

      const sheet =
        this.$refs.detailSheet ?? document.querySelector(".sheet-lg");
      const reduceMotion = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      )?.matches;

      if (sheet?.animate && !reduceMotion) {
        sheet.getAnimations?.().forEach((anim) => anim.cancel());
        const cardRect = this.lastCardEl?.getBoundingClientRect?.() ?? null;
        const toTransform = cardRect
          ? this.getCardTransform(sheet, cardRect)
          : "translate3d(0, 14px, 0) scale(0.95)";

        sheet.animate(
          [
            { opacity: 1, transform: "translate3d(0, 0, 0) scale(1)" },
            { opacity: 0, transform: toTransform },
          ],
          {
            duration: 200,
            easing: "cubic-bezier(0.4, 0, 1, 1)",
            fill: "forwards",
          },
        );
      }

      this.modalOpen = false;
      this.modalCloseTimer = setTimeout(() => {
        if (!this.modalOpen) {
          this.selectedItem = null;
          this.lastCardEl = null;
        }
      }, 220);
    },

    activeModalImage() {
      const imgs = this.selectedItem?.images;
      if (!imgs?.length) return "";
      const safeIdx = Math.min(this.modalIndex, imgs.length - 1);
      return imgs[safeIdx] ?? "";
    },

    setModalImage(idx) {
      const imgs = this.selectedItem?.images;
      if (!imgs?.length) return;
      this.modalIndex = idx;
      this.cardIndices[this.selectedItem.id] = idx;
      this.scrollThumbIntoView();
    },

    prevModalImage() {
      const len = this.selectedItem?.images?.length ?? 0;
      if (!len) return;
      this.setModalImage((this.modalIndex - 1 + len) % len);
    },

    nextModalImage() {
      const len = this.selectedItem?.images?.length ?? 0;
      if (!len) return;
      this.setModalImage((this.modalIndex + 1) % len);
    },

    scrollThumbIntoView() {
      this.$nextTick(() => {
        const container = this.$refs.modalThumbs;
        const activeBtn = container?.querySelector(
          ".modal-thumb-btn.is-active",
        );
        activeBtn?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
          inline: "center",
        });
      });
    },

    onModalTouchStart(event) {
      this.modalTouchX = event.changedTouches?.[0]?.clientX ?? null;
    },

    onModalTouchEnd(event) {
      const startX = this.modalTouchX;
      this.modalTouchX = null;
      const endX = event.changedTouches?.[0]?.clientX;
      if (startX == null || endX == null) return;
      const dx = endX - startX;
      if (Math.abs(dx) < 40) return;
      if (dx < 0) this.nextModalImage();
      else this.prevModalImage();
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
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password: this.password }),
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
        const input = document.getElementById("pass");
        input?.focus();
        input?.select();
      });
    },

    async logout() {
      const activeToken = this.token;
      this.token = "";
      sessionStorage.removeItem("dd_token");
      if (activeToken) {
        await fetch("/api/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${activeToken}` },
        }).catch(() => {});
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

    handleFileSelect(event) {
      const files = Array.from(event.target.files ?? []);
      this.queuePhotoFiles(files);
      event.target.value = "";
    },

    handleDrop(event) {
      this.isDragging = false;
      const files = Array.from(event.dataTransfer?.files ?? []);
      this.queuePhotoFiles(files);
    },

    queuePhotoFiles(incoming) {
      this.errorMsg = "";
      const allowedTypes = new Set(["image/jpeg", "image/png", "image/webp"]);

      for (const file of incoming) {
        if (this.photoPreviews.length >= this.maxPhotos) {
          this.errorMsg = `Maximum ${this.maxPhotos} photos per listing reached.`;
          break;
        }
        if (file.type && !allowedTypes.has(file.type)) {
          this.errorMsg = "Only JPEG, PNG, and WebP photos are supported.";
          continue;
        }
        const alreadyQueued = this.photoPreviews.some(
          (p) =>
            p.name === file.name &&
            p.size === file.size &&
            p.file.lastModified === file.lastModified,
        );
        if (alreadyQueued) continue;

        this.photoPreviews.push({
          uid: crypto.randomUUID(),
          file,
          url: URL.createObjectURL(file),
          name: file.name,
          size: file.size,
        });
      }
    },

    moveQueuedPhoto(idx, delta) {
      const target = idx + delta;
      if (target < 0 || target >= this.photoPreviews.length) return;
      const copy = [...this.photoPreviews];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      this.photoPreviews = copy;
    },

    removeQueuedPhoto(idx) {
      const [removed] = this.photoPreviews.splice(idx, 1);
      if (removed?.url) {
        URL.revokeObjectURL(removed.url);
      }
    },

    clearQueuedPhotos() {
      for (const photo of this.photoPreviews) {
        if (photo.url) URL.revokeObjectURL(photo.url);
      }
      this.photoPreviews = [];
      if (this.$refs.photoInput) {
        this.$refs.photoInput.value = "";
      }
    },

    async createItem() {
      if (this.isSubmitting) return;
      this.errorMsg = "";
      this.isSubmitting = true;
      this.uploadProgress = 0;

      try {
        const formData = new FormData();
        formData.append("title", this.draft.title);
        formData.append("category", this.draft.category);
        formData.append("location", this.draft.location);
        formData.append("description", this.draft.description);
        for (const preview of this.photoPreviews) {
          formData.append("photos", preview.file);
        }

        await uploadFormData("/api/items", formData, this.token, (pct) => {
          this.uploadProgress = pct;
        });

        this.draft = {
          title: "",
          category: "Electronics",
          location: "",
          description: "",
        };
        this.clearQueuedPhotos();
        this.showCreate = false;
        await Promise.all([this.fetchItems(true), this.fetchStats()]);
      } catch (err) {
        this.errorMsg = err?.message ?? "Could not create listing";
      } finally {
        this.isSubmitting = false;
        this.uploadProgress = 0;
      }
    },

    async appendPhotosToSelected(event) {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      if (!files.length || !this.selectedItem || this.isAppendingPhotos) return;

      this.errorMsg = "";
      this.isAppendingPhotos = true;

      try {
        const formData = new FormData();
        for (const file of files) {
          formData.append("photos", file);
        }

        const data = await apiJson(
          `/api/items/${this.selectedItem.id}/photos`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${this.token}` },
            body: formData,
          },
        );

        this.selectedItem = data;
        this.items = this.items.map((it) => (it.id === data.id ? data : it));
        this.setModalImage(Math.max(0, data.images.length - files.length));
        await this.fetchStats();
      } catch (err) {
        this.errorMsg = err?.message ?? "Could not upload photos";
      } finally {
        this.isAppendingPhotos = false;
      }
    },

    async removeItem(id) {
      this.errorMsg = "";
      try {
        await apiJson(`/api/items/${id}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${this.token}` },
        });
        this.modalOpen = false;
        this.selectedItem = null;
        this.items = this.items.filter((item) => item.id !== id);
        this.totalItems = Math.max(0, this.totalItems - 1);
        await this.fetchStats();
      } catch (err) {
        this.errorMsg = err?.message ?? "Could not delete listing";
      }
    },
  };
}
