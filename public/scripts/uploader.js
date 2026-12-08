const CLIENT_MAX_IMAGE_DIM = 2400;
const CLIENT_COMPRESS_MIN_BYTES = 1.5 * 1024 * 1024;

/**
 * @param {File} file
 * @returns {Promise<File>}
 */
async function prepareUploadFile(file) {
    if (
        !file ||
        typeof file.size !== "number" ||
        file.size <= CLIENT_COMPRESS_MIN_BYTES ||
        typeof createImageBitmap !== "function"
    ) {
        return file;
    }
    let bitmap = null;
    try {
        bitmap = await createImageBitmap(file, {imageOrientation: "from-image"});
        const longest = Math.max(bitmap.width, bitmap.height);
        if (longest <= CLIENT_MAX_IMAGE_DIM) {
            return file;
        }
        const scale = CLIENT_MAX_IMAGE_DIM / longest;
        const width = Math.max(1, Math.round(bitmap.width * scale));
        const height = Math.max(1, Math.round(bitmap.height * scale));

        /** @type {Blob | null} */
        let blob = null;
        if (typeof OffscreenCanvas === "function") {
            const canvas = new OffscreenCanvas(width, height);
            const ctx = canvas.getContext("2d");
            if (ctx) {
                ctx.drawImage(bitmap, 0, 0, width, height);
                blob = await canvas.convertToBlob({type: "image/jpeg", quality: 0.86});
            }
        } else if (
            typeof document !== "undefined" &&
            typeof document.createElement === "function"
        ) {
            const canvas = document.createElement("canvas");
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext?.("2d");
            if (ctx) {
                ctx.drawImage(bitmap, 0, 0, width, height);
                blob = await new Promise((resolve) =>
                    canvas.toBlob((res) => resolve(res), "image/jpeg", 0.86),
                );
            }
        }
        if (blob && blob.size > 0 && blob.size < file.size) {
            const baseName = (file.name || "photo").replace(/\.[^.]+$/, "");
            return new File([blob], `${baseName}.jpg`, {
                type: "image/jpeg",
                lastModified: file.lastModified || Date.now(),
            });
        }
        return file;
    } catch {
        return file;
    } finally {
        bitmap?.close?.();
    }
}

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
        isRemovingPhoto: false,
        isSavingEdit: false,
        isUpdatingStatus: false,
        isDeletingItem: false,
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

        handleMutationError(scope, err, fallbackMessage) {
            if (err?.status === 401) {
                this.expireSession?.();
                this.setError?.(scope, "Session expired — please sign in again.");
                return;
            }
            this.setError?.(scope, err?.message ?? fallbackMessage);
        },

        applyUpdatedItem(data) {
            this.selectedItem = data;
            this.items = this.items.map((it) => (it.id === data.id ? data : it));
            this.replaceCardInDom?.(data);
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

                const preparedFiles = await Promise.all(
                    this.photoPreviews.map((preview) => prepareUploadFile(preview.file)),
                );
                const formData = new FormData();
                formData.append("title", this.draft.title);
                formData.append("category", this.draft.category);
                formData.append("location", this.draft.location);
                formData.append("description", this.draft.description);
                for (const prepared of preparedFiles) {
                    formData.append("photos", prepared);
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
                this.handleMutationError("create", err, "Could not create listing");
            } finally {
                this.isSubmitting = false;
                this.uploadProgress = 0;
                this.syncCreateSubmitUi?.();
            }
        },

        async saveItemEdit(payload) {
            if (!this.selectedItem || this.isSavingEdit) return;
            this.setError?.("detail", "");
            this.isSavingEdit = true;
            this.syncDetailAdminUi?.();

            try {
                const d = this.dom;
                const body = payload ?? {
                    title: d?.detailEditTitle?.value ?? this.selectedItem.title,
                    category: d?.detailEditCategory?.value ?? this.selectedItem.category,
                    location: d?.detailEditLocation?.value ?? this.selectedItem.location,
                    description:
                        d?.detailEditDescription?.value ?? this.selectedItem.description,
                };
                const data = await apiJson(`/api/items/${this.selectedItem.id}`, {
                    method: "PATCH",
                    headers: authHeaders(this.token, true),
                    body: JSON.stringify(body),
                });
                this.isSavingEdit = false;
                this.applyUpdatedItem(data);
                this.syncDocumentTitle?.();
                this.renderDetailModal?.();
                this.cancelItemEdit?.(false);
                await this.fetchStats?.();
            } catch (err) {
                this.handleMutationError("detail", err, "Could not save changes");
            } finally {
                this.isSavingEdit = false;
                this.syncDetailAdminUi?.();
            }
        },

        async toggleItemClaimed() {
            if (!this.selectedItem || this.isUpdatingStatus) return;
            this.setError?.("detail", "");
            this.isUpdatingStatus = true;
            this.syncDetailAdminUi?.();

            const nextStatus =
                this.selectedItem.status === "Claimed" ? "Unclaimed" : "Claimed";
            try {
                const data = await apiJson(`/api/items/${this.selectedItem.id}`, {
                    method: "PATCH",
                    headers: authHeaders(this.token, true),
                    body: JSON.stringify({status: nextStatus}),
                });
                this.confirmingDelete = false;
                this.isUpdatingStatus = false;
                this.applyUpdatedItem(data);
                this.renderDetailModal?.();
                await this.fetchStats?.();
            } catch (err) {
                this.handleMutationError("detail", err, "Could not update status");
            } finally {
                this.isUpdatingStatus = false;
                this.syncDetailAdminUi?.();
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
                const preparedFiles = await Promise.all(
                    files.map((file) => prepareUploadFile(file)),
                );
                const formData = new FormData();
                for (const file of preparedFiles) {
                    formData.append("photos", file);
                }

                const data = await apiJson(
                    `/api/items/${this.selectedItem.id}/photos`,
                    /** @type {RequestInit} */ ({
                        method: "POST",
                        headers: authHeaders(this.token),
                        body: formData,
                    }),
                );

                this.applyUpdatedItem(data);
                this.modalIndex = Math.max(0, data.images.length - files.length);
                this.renderDetailModal?.();
                this.scrollThumbIntoView();
                await this.fetchStats();
            } catch (err) {
                this.handleMutationError("detail", err, "Could not upload photos");
            } finally {
                this.isAppendingPhotos = false;
                this.syncDetailAppendUi?.();
            }
        },

        async removePhotoFromSelected(filename) {
            const targetName = filename || this.activeModalImage?.();
            if (!this.selectedItem || !targetName || this.isRemovingPhoto) return;

            this.setError?.("detail", "");
            this.isRemovingPhoto = true;
            this.syncDetailAppendUi?.();

            try {
                const removedIdx = this.selectedItem.images.indexOf(targetName);
                const data = await apiJson(
                    `/api/items/${this.selectedItem.id}/photos/${encodeURIComponent(targetName)}`,
                    {
                        method: "DELETE",
                        headers: authHeaders(this.token),
                    },
                );
                const nextLen = data.images.length;
                if (nextLen === 0) {
                    this.modalIndex = 0;
                } else if (removedIdx !== -1 && removedIdx < this.modalIndex) {
                    this.modalIndex = Math.max(0, this.modalIndex - 1);
                } else if (this.modalIndex >= nextLen) {
                    this.modalIndex = nextLen - 1;
                }
                this.applyUpdatedItem(data);
                this.renderDetailModal?.();
                this.scrollThumbIntoView?.();
                await this.fetchStats?.();
            } catch (err) {
                this.handleMutationError("detail", err, "Could not remove photo");
            } finally {
                this.isRemovingPhoto = false;
                this.syncDetailAppendUi?.();
            }
        },

        async removeItem(id) {
            if (this.isDeletingItem) return;
            this.setError?.("detail", "");
            this.isDeletingItem = true;
            this.syncDetailAdminUi?.();

            try {
                await apiJson(`/api/items/${id}`, {
                    method: "DELETE",
                    headers: authHeaders(this.token),
                });
                clearTimeout(this.modalCloseTimer);
                this.confirmingDelete = false;
                this.isEditingItem = false;
                this.modalOpen = false;
                this.selectedItem = null;
                this.lastCardEl = null;
                this.detailReturnFocusEl = null;
                this.syncUrlForSelectedItem?.(null);
                this.syncDocumentTitle?.();
                this.syncOverlayVisibility?.();
                this.items = this.items.filter((item) => item.id !== id);
                this.totalItems = Math.max(0, this.totalItems - 1);
                this.removeCardFromDom?.(id);
                this.syncGridAndStatsUi?.();
                this.focusElement?.(this.dom?.createOpenBtn ?? this.dom?.searchInput);
                await this.fetchStats();
            } catch (err) {
                this.confirmingDelete = false;
                this.handleMutationError("detail", err, "Could not delete listing");
            } finally {
                this.isDeletingItem = false;
                this.syncDetailAdminUi?.();
            }
        },

        setDragging(active) {
            this.isDragging = active;
            this.dom?.dropzone?.classList.toggle("is-dragover", active);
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
    };
}
