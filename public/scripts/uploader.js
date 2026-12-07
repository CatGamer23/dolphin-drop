function emptyDraft() {
  return {
    title: "",
    category: "Electronics",
    location: "",
    description: "",
  };
}

function uploaderMixin() {
  // Methods on this mixin are bound in index.html Alpine directives
  // noinspection JSUnusedGlobalSymbols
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
      this.isDragging = false;
      const files = Array.from(event.dataTransfer?.files ?? []);
      this.queuePhotoFiles(files);
    },

    queuePhotoFiles(incoming) {
      this.errorMsg = "";

      for (const file of incoming) {
        if (this.photoPreviews.length >= this.maxPhotos) {
          this.errorMsg = `Maximum ${this.maxPhotos} photos per listing reached.`;
          break;
        }
        if (file.type && !ALLOWED_IMAGE_TYPES.has(file.type)) {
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

        this.draft = emptyDraft();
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
              headers: authHeaders(this.token),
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
          headers: authHeaders(this.token),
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
