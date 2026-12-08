function emptyDraft() {
  return {
    title: "",
    category: "Electronics",
    location: "",
    description: "",
  };
}

function uploaderMixin() {
  return {
    maxPhotos: MAX_PHOTOS_PER_ITEM,
    photoPreviews: [],
    isDragging: false,
    isSubmitting: false,
    isAppendingPhotos: false,
    uploadProgress: 0,
    draft: emptyDraft(),

    handleFileSelect(event) {
      const files = Array.from(event.target.files ?? []);
      this.queuePhotoFiles(files);
      event.target.value = "";
    },

    handleDrop(event) {
      this.setDragging?.(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      this.queuePhotoFiles(files);
    },

    queuePhotoFiles(incoming) {
      this.setError?.("create", "");

      for (const file of incoming) {
        if (this.photoPreviews.length >= this.maxPhotos) {
          this.setError?.(
              "create",
              `Maximum ${this.maxPhotos} photos per listing reached.`,
          );
          break;
        }
        if (file.type && !ALLOWED_IMAGE_TYPES.has(file.type)) {
          this.setError?.(
              "create",
              "Only JPEG, PNG, and WebP photos are supported.",
          );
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
      this.syncUploaderUi?.();
    },

    moveQueuedPhoto(idx, delta) {
      const target = idx + delta;
      if (target < 0 || target >= this.photoPreviews.length) return;
      const copy = [...this.photoPreviews];
      const [item] = copy.splice(idx, 1);
      copy.splice(target, 0, item);
      this.photoPreviews = copy;
      this.syncUploaderUi?.();
    },

    removeQueuedPhoto(idx) {
      const [removed] = this.photoPreviews.splice(idx, 1);
      if (removed?.url) {
        URL.revokeObjectURL(removed.url);
      }
      this.syncUploaderUi?.();
    },

    clearQueuedPhotos() {
      for (const photo of this.photoPreviews) {
        if (photo.url) URL.revokeObjectURL(photo.url);
      }
      this.photoPreviews = [];
      const input = this.dom?.photoInput ?? this.$refs?.photoInput;
      if (input) input.value = "";
      this.syncUploaderUi?.();
    },

    async createItem() {
      if (this.isSubmitting) return;
      this.setError?.("create", "");
      this.isSubmitting = true;
      this.uploadProgress = 0;
      this.syncCreateSubmitUi?.();

      try {
        if (this.dom) {
          this.draft.title = this.dom.createTitle.value;
          this.draft.category = this.dom.createCategory.value;
          this.draft.location = this.dom.createLocation.value;
          this.draft.description = this.dom.createDescription.value;
        }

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
          this.syncCreateSubmitUi?.();
        });

        this.draft = emptyDraft();
        if (this.dom?.createForm) this.dom.createForm.reset();
        this.clearQueuedPhotos();
        if (this.closeCreateModal) {
          this.closeCreateModal(true);
        } else {
          this.showCreate = false;
          this.syncOverlayVisibility?.();
        }
        await Promise.all([this.fetchItems(true), this.fetchStats()]);
      } catch (err) {
        this.setError?.("create", err?.message ?? "Could not create listing");
      } finally {
        this.isSubmitting = false;
        this.uploadProgress = 0;
        this.syncCreateSubmitUi?.();
      }
    },

    async appendPhotosToSelected(event) {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      if (!files.length || !this.selectedItem || this.isAppendingPhotos) return;

      this.setError?.("detail", "");
      this.isAppendingPhotos = true;
      this.syncDetailAppendUi?.();

      try {
        const formData = new FormData();
        for (const file of files) {
          formData.append("photos", file);
        }

        const data = await apiJson(
            `/api/items/${this.selectedItem.id}/photos`,
            {
              method: "POST",
              headers: authHeaders(this.token),
              body: formData,
            },
        );

        this.selectedItem = data;
        this.items = this.items.map((it) => (it.id === data.id ? data : it));
        this.replaceCardInDom?.(data);
        this.modalIndex = Math.max(0, data.images.length - files.length);
        this.setCardImage(data.id, this.modalIndex);
        this.renderDetailModal?.();
        this.scrollThumbIntoView();
        await this.fetchStats();
      } catch (err) {
        this.setError?.("detail", err?.message ?? "Could not upload photos");
      } finally {
        this.isAppendingPhotos = false;
        this.syncDetailAppendUi?.();
      }
    },

    async removeItem(id) {
      this.setError?.("detail", "");
      try {
        await apiJson(`/api/items/${id}`, {
          method: "DELETE",
          headers: authHeaders(this.token),
        });
        clearTimeout(this.modalCloseTimer);
        this.modalOpen = false;
        this.selectedItem = null;
        this.lastCardEl = null;
        this.detailReturnFocusEl = null;
        this.syncOverlayVisibility?.();
        this.items = this.items.filter((item) => item.id !== id);
        this.totalItems = Math.max(0, this.totalItems - 1);
        this.removeCardFromDom?.(id);
        this.syncGridAndStatsUi?.();
        this.focusElement?.(this.dom?.createOpenBtn ?? this.dom?.searchInput);
        await this.fetchStats();
      } catch (err) {
        this.setError?.("detail", err?.message ?? "Could not delete listing");
      }
    },
  };
}
