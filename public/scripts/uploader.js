/** Default maximum pixel dimension along either axis for client-side upload pre-scaling. */
const CLIENT_MAX_IMAGE_DIM = 2400;
/** Minimum file byte size before client-side pre-scaling is attempted (`1.5` MB). */
const CLIENT_COMPRESS_MIN_BYTES = 1.5 * 1024 * 1024;

/**
 * Downscales large image files client-side before upload when browser canvas APIs are available.
 *
 * @param {File} file - Selected upload file.
 * @param {number} [maxDim=CLIENT_MAX_IMAGE_DIM] - Maximum pixel dimension along either axis.
 * @returns {Promise<File>} Resized JPEG `File` if smaller than the original, otherwise the original `file`.
 */
async function prepareUploadFile(file, maxDim = CLIENT_MAX_IMAGE_DIM) {
    const limitDim =
        typeof maxDim === "number" && maxDim > 0 ? maxDim : CLIENT_MAX_IMAGE_DIM;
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
        if (longest <= limitDim) {
            return file;
        }
        const scale = limitDim / longest;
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

/**
 * Returns a fresh default listing draft object for the create-item form.
 *
 * @param {string} [defaultCategory="Other"] - Initial category selected for new drafts.
 * @returns {{ title: string, category: string, location: string, description: string }} Empty form draft.
 */
function emptyDraft(defaultCategory = "Other") {
    return {
        title: "",
        category: defaultCategory,
        location: "",
        description: "",
    };
}

/**
 * Creates the photo-upload queue and admin listing mutation mixin.
 *
 * @returns {Record<string, any>} Mixin object merged into {@link dolphinDrop}.
 */
function uploaderMixin() {
    return {
        /** Maximum number of photos allowed per listing. */
        maxPhotos: MAX_PHOTOS_PER_ITEM,
        /** Maximum pixel dimension along either axis for client-side upload pre-scaling. */
        maxImageDim: MAX_IMAGE_DIM,
        /** @type {PhotoPreview[]} Queued photo previews awaiting upload. */
        photoPreviews: [],
        /** Whether a file drag is currently hovering over the upload dropzone. */
        isDragging: false,
        /** Whether a create-listing upload request is currently in flight. */
        isSubmitting: false,
        /** Whether additional photos are currently being appended to an existing listing. */
        isAppendingPhotos: false,
        /** Upload progress percentage (`0..100`) when appending photos to an existing listing. */
        appendUploadProgress: 0,
        /** Whether a photo deletion request is currently in flight. */
        isRemovingPhoto: false,
        /** Whether a photo reorder request is currently in flight. */
        isReorderingPhotos: false,
        /** Whether an item edit save request is currently in flight. */
        isSavingEdit: false,
        /** Whether a claim-status toggle request is currently in flight. */
        isUpdatingStatus: false,
        /** Whether a listing deletion request is currently in flight. */
        isDeletingItem: false,
        /** Current upload progress percentage (`0..100`). */
        uploadProgress: 0,
        /** Current form field draft for new listings. */
        draft: emptyDraft(CATEGORIES[0] ?? "Other"),

        /**
         * Handles `<input type="file">` selection events and queues chosen photos.
         *
         * @param {Event & { target: HTMLInputElement }} event - File input change event.
         * @returns {void}
         */
        handleFileSelect(event) {
            const files = Array.from(event.target.files ?? []);
            this.queuePhotoFiles(files);
            event.target.value = "";
        },

        /**
         * Handles drag-and-drop file drops onto the uploader dropzone.
         *
         * @param {DragEvent} event - Drop event carrying dropped files.
         * @returns {void}
         */
        handleDrop(event) {
            this.setDragging?.(false);
            const files = Array.from(event.dataTransfer?.files ?? []);
            this.queuePhotoFiles(files);
        },

        /**
         * Validates, deduplicates, and appends incoming `File` objects to the upload queue.
         *
         * @param {File[]} incoming - Candidate files from input or drag-and-drop.
         * @returns {void}
         */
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

        /**
         * Reorders a queued photo preview by shifting it `delta` positions.
         *
         * @param {number} idx - Current zero-based index in `photoPreviews`.
         * @param {number} delta - Relative offset (`-1` or `1`).
         * @returns {void}
         */
        moveQueuedPhoto(idx, delta) {
            const target = idx + delta;
            if (target < 0 || target >= this.photoPreviews.length) return;
            const copy = [...this.photoPreviews];
            const [item] = copy.splice(idx, 1);
            copy.splice(target, 0, item);
            this.photoPreviews = copy;
            this.syncUploaderUi?.();
        },

        /**
         * Removes a queued photo by index and revokes its preview object URL.
         *
         * @param {number} idx - Zero-based index in `photoPreviews`.
         * @returns {void}
         */
        removeQueuedPhoto(idx) {
            const [removed] = this.photoPreviews.splice(idx, 1);
            if (removed?.url) {
                URL.revokeObjectURL(removed.url);
            }
            this.syncUploaderUi?.();
        },

        /**
         * Clears all queued photo previews, revokes object URLs, and resets the file input.
         *
         * @returns {void}
         */
        clearQueuedPhotos() {
            for (const photo of this.photoPreviews) {
                if (photo.url) URL.revokeObjectURL(photo.url);
            }
            this.photoPreviews = [];
            const input = this.dom?.photoInput ?? this.$refs?.photoInput;
            if (input) input.value = "";
            this.syncUploaderUi?.();
        },

        /**
         * Handles API mutation errors, expiring the admin session on HTTP `401`.
         *
         * @param {"detail" | "login" | "create"} scope - Error banner target scope.
         * @param {any} err - Caught error or {@link ApiError}.
         * @param {string} fallbackMessage - Default message when `err.message` is absent.
         * @returns {void}
         */
        handleMutationError(scope, err, fallbackMessage) {
            if (err?.status === 401) {
                this.expireSession?.();
                this.setError?.(scope, "Session expired — please sign in again.");
                return;
            }
            this.setError?.(scope, err?.message ?? fallbackMessage);
        },

        /**
         * Replaces the selected item and matching grid entry with updated server data.
         *
         * @param {ItemRecord} data - Updated listing record returned by the server.
         * @returns {void}
         */
        applyUpdatedItem(data) {
            this.selectedItem = data;
            this.items = this.items.map((it) => (it.id === data.id ? data : it));
            this.replaceCardInDom?.(data);
        },

        /**
         * Submits the create-listing form with prepared photos, progress tracking, and grid refresh.
         *
         * @returns {Promise<void>}
         */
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
                    this.photoPreviews.map((preview) =>
                        prepareUploadFile(preview.file, this.maxImageDim),
                    ),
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

                this.draft = emptyDraft(this.categories?.[0] ?? "Other");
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

        /**
         * Persists edited metadata fields for the currently selected listing via `PATCH /api/items/:id`.
         *
         * @param {Record<string, unknown>} [payload] - Optional explicit field overrides used in tests.
         * @returns {Promise<void>}
         */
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

        /**
         * Toggles the claim status (`Claimed` / `Unclaimed`) of the currently selected listing.
         *
         * @returns {Promise<void>}
         */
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

        /**
         * Uploads and appends newly selected photos to the currently open listing with progress reporting.
         *
         * @param {Event & { target: HTMLInputElement }} event - Append file input change event.
         * @returns {Promise<void>}
         */
        async appendPhotosToSelected(event) {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            if (!files.length || !this.selectedItem || this.isAppendingPhotos) return;

            const currentCount = this.selectedItem.images?.length ?? 0;
            const remaining = Math.max(0, (this.maxPhotos ?? MAX_PHOTOS_PER_ITEM) - currentCount);
            if (remaining <= 0) {
                this.setError?.("detail", `Listing already has ${this.maxPhotos ?? MAX_PHOTOS_PER_ITEM} photos.`);
                return;
            }
            if (files.length > remaining) {
                this.setError?.(
                    "detail",
                    `You can add up to ${remaining} more photo${remaining === 1 ? "" : "s"} to this listing.`,
                );
                return;
            }
            for (const file of files) {
                if (file.type && !ALLOWED_IMAGE_TYPES.has(file.type)) {
                    this.setError?.("detail", "Only JPEG, PNG, and WebP photos are supported.");
                    return;
                }
            }

            this.setError?.("detail", "");
            this.isAppendingPhotos = true;
            this.appendUploadProgress = 0;
            this.syncDetailAppendUi?.();

            try {
                const preparedFiles = await Promise.all(
                    files.map((file) => prepareUploadFile(file, this.maxImageDim)),
                );
                const formData = new FormData();
                for (const file of preparedFiles) {
                    formData.append("photos", file);
                }

                const endpoint = `/api/items/${this.selectedItem.id}/photos`;
                const data = /** @type {ItemRecord} */ (
                    typeof XMLHttpRequest === "function"
                        ? await uploadFormData(endpoint, formData, this.token, (pct) => {
                            this.appendUploadProgress = pct;
                            this.syncDetailAppendUi?.();
                        })
                        : await apiJson(
                            endpoint,
                            /** @type {RequestInit} */ ({
                                method: "POST",
                                headers: authHeaders(this.token),
                                body: formData,
                            }),
                        )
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
                this.appendUploadProgress = 0;
                this.syncDetailAppendUi?.();
            }
        },

        /**
         * Moves a photo left or right within the selected listing and persists the order via `PATCH /api/items/:id`.
         *
         * @param {number} idx - Zero-based current photo index.
         * @param {-1 | 1} delta - Relative move direction (`-1` earlier, `1` later).
         * @returns {Promise<void>}
         */
        async moveSelectedPhoto(idx, delta) {
            if (!this.selectedItem || !this.token || this.isReorderingPhotos) return;
            const imgs = this.selectedItem.images ?? [];
            const target = idx + delta;
            if (idx < 0 || idx >= imgs.length || target < 0 || target >= imgs.length) return;

            const nextImages = [...imgs];
            const [moved] = nextImages.splice(idx, 1);
            nextImages.splice(target, 0, moved);

            const activeName = this.activeModalImage?.() ?? "";
            this.setError?.("detail", "");
            this.isReorderingPhotos = true;
            this.syncDetailAppendUi?.();

            try {
                const data = await apiJson(`/api/items/${this.selectedItem.id}`, {
                    method: "PATCH",
                    headers: authHeaders(this.token, true),
                    body: JSON.stringify({images: nextImages}),
                });
                const nextActiveIdx = activeName ? data.images.indexOf(activeName) : -1;
                if (nextActiveIdx !== -1) {
                    this.modalIndex = nextActiveIdx;
                }
                this.isReorderingPhotos = false;
                this.applyUpdatedItem(data);
                this.renderDetailModal?.();
                this.scrollThumbIntoView?.();
            } catch (err) {
                this.handleMutationError("detail", err, "Could not reorder photos");
            } finally {
                this.isReorderingPhotos = false;
                this.syncDetailAppendUi?.();
            }
        },

        /**
         * Deletes a photo from the selected listing and adjusts `modalIndex` to remain in bounds.
         *
         * @param {string} [filename] - Optional filename to remove (defaults to active modal photo).
         * @returns {Promise<void>}
         */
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

        /**
         * Permanently deletes a listing via `DELETE /api/items/:id` and updates local grid state.
         *
         * @param {string} id - Listing identifier to remove.
         * @returns {Promise<void>}
         */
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

        /**
         * Updates the upload dropzone drag-over visual state.
         *
         * @param {boolean} active - Whether files are actively dragged over the dropzone.
         * @returns {void}
         */
        setDragging(active) {
            this.isDragging = active;
            this.dom?.dropzone?.classList.toggle("is-dragover", active);
        },

        /**
         * Re-renders the create-modal preview grid, photo counter, and reorder/remove controls.
         *
         * @returns {void}
         */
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

        /**
         * Syncs the create-listing upload progress bar and submit/cancel button disabled states.
         *
         * @returns {void}
         */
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
