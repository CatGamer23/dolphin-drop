/**
 * Immediately scrolls a modal sheet container to `targetTop` without smooth scrolling.
 *
 * @param {any} sheet - Scrollable modal sheet element.
 * @param {number} targetTop - Target `scrollTop` offset in pixels.
 * @returns {void}
 */
function scrollSheetToImmediate(sheet, targetTop) {
    if (!sheet) return;
    if (typeof sheet.scrollTo === "function") {
        sheet.scrollTo(/** @type {ScrollToOptions} */ ({top: targetTop, behavior: "auto"}));
    } else {
        sheet.scrollTop = targetTop;
    }
}

/**
 * Creates the detail inspection modal, inline edit form, delete confirmation, and deep-link mixin.
 *
 * @returns {Record<string, any>} Mixin object merged into {@link dolphinDrop}.
 */
function detailMixin() {
    return {
        /**
         * Populates the detail inspection modal with the active `selectedItem` details, slides, and thumbnails.
         *
         * @returns {void}
         */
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
                            const wrapChildren = [btn, removeBtn];
                            if (imgs.length > 1) {
                                const moveLeftBtn = createEl("button", {
                                    "aria-label": `Move photo ${idx + 1} left`,
                                    className: "modal-thumb-move",
                                    disabled: idx === 0,
                                    title: idx === 0 ? "Already cover photo" : "Move left",
                                    type: "button",
                                    text: "\u2039",
                                });
                                moveLeftBtn.addEventListener("click", (evt) => {
                                    evt.stopPropagation();
                                    void this.moveSelectedPhoto(idx, -1);
                                });
                                const moveRightBtn = createEl("button", {
                                    "aria-label": `Move photo ${idx + 1} right`,
                                    className: "modal-thumb-move",
                                    disabled: idx === imgs.length - 1,
                                    title: "Move right",
                                    type: "button",
                                    text: "\u203a",
                                });
                                moveRightBtn.addEventListener("click", (evt) => {
                                    evt.stopPropagation();
                                    void this.moveSelectedPhoto(idx, 1);
                                });
                                wrapChildren.push(
                                    createEl(
                                        "div",
                                        {className: "modal-thumb-move-bar"},
                                        moveLeftBtn,
                                        moveRightBtn,
                                    ),
                                );
                            }
                            frag.appendChild(
                                createEl("div", {className: "modal-thumb-wrap"}, ...wrapChildren),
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

        /**
         * Updates the detail modal carousel position, photo counter, gallery link, and active thumbnail.
         *
         * @param {boolean} [animate=true] - Whether to animate the slide track transition.
         * @returns {void}
         */
        syncModalPhoto(animate = true) {
            if (!this.dom || !this.selectedItem) return;
            const d = this.dom;
            const imgs = this.selectedItem.images ?? [];
            const active = this.activeModalImage();

            applyCarouselTrackIndex(d.detailTrack, this.modalIndex, animate);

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

        /**
         * Updates the admin append-photos UI counter and disabled state inside the detail modal.
         *
         * @returns {void}
         */
        syncDetailAppendUi() {
            if (!this.dom || !this.selectedItem) return;
            const d = this.dom;
            const count = this.selectedItem.images?.length ?? 0;
            const slots = Math.max(0, this.maxPhotos - count);
            const loggedIn = Boolean(this.token);
            d.detailAppendWrap.hidden = !loggedIn || (slots === 0 && !this.isAppendingPhotos);
            if (d.detailAppendLabel) d.detailAppendLabel.hidden = slots === 0;
            d.detailSlotsLeft.textContent = String(slots);
            d.detailAppendInput.disabled =
                this.isAppendingPhotos || this.isRemovingPhoto || this.isReorderingPhotos;
            if (d.detailAppendProgressWrap) {
                d.detailAppendProgressWrap.hidden = !this.isAppendingPhotos;
            }
            if (d.detailAppendProgressBar) {
                d.detailAppendProgressBar.value = this.appendUploadProgress ?? 0;
            }
            if (d.detailAppendStatus) {
                d.detailAppendStatus.hidden = !this.isAppendingPhotos;
                if (this.isAppendingPhotos) {
                    const pct = this.appendUploadProgress ?? 0;
                    d.detailAppendStatus.textContent =
                        pct > 0 && pct < 100
                            ? `Uploading (${pct}%)...`
                            : "Uploading & compressing...";
                }
            }
        },

        /**
         * Computes whether a listing is eligible for permanent deletion based on claim status and delay timer.
         *
         * @param {ItemRecord | null | undefined} item - Listing record to inspect.
         * @returns {{ canDelete: boolean, buttonText: string, remainingMs: number }} Deletion availability state.
         */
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

        /**
         * Applies a horizontal/vertical FLIP translation animation from `firstRect` to `el`'s current position.
         *
         * @param {Element | null | undefined} el - Target element to animate.
         * @param {DOMRect | null | undefined} firstRect - Element bounding rect captured before layout change.
         * @returns {void}
         */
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

        /**
         * Synchronizes admin edit, claim toggle, and delete confirmation controls in the detail modal.
         *
         * @returns {void}
         */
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

        /**
         * Toggles between detail view mode and inline edit mode for the selected listing.
         *
         * @returns {void}
         */
        toggleItemEdit() {
            if (!this.token || !this.selectedItem) return;
            if (this.isEditingItem) {
                this.cancelItemEdit(true);
            } else {
                this.openItemEdit();
            }
        },

        /**
         * Cancels pending edit animation frames and clears temporary inline styles on the edit form.
         *
         * @returns {void}
         */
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

        /**
         * Transitions the detail modal into inline edit mode, populating inputs and expanding smoothly.
         *
         * @returns {void}
         */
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
            clearGhostElements(d.detailAdminBar, ".inline-ghost");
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
                    const eased = easeInOutCubic(t);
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

        /**
         * Calculates the ideal `scrollTop` offset for `detailSheet` to keep the edit form and footer visible.
         *
         * @returns {number | null} Target `scrollTop` offset in pixels, or `null` if no scroll is needed.
         */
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

        /**
         * Smoothly animates `sheet.scrollTop` to `targetTop` using `requestAnimationFrame`.
         *
         * @param {any} sheet - Scrollable detail modal sheet.
         * @param {number} targetTop - Target `scrollTop` offset in pixels.
         * @param {number} [duration=420] - Scroll animation duration in milliseconds.
         * @returns {void}
         */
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
                scrollSheetToImmediate(sheet, targetTop);
                return;
            }

            if (this.editScrollRaf && typeof cancelAnimationFrame === "function") {
                cancelAnimationFrame(this.editScrollRaf);
            }
            const startTime = performance.now();
            const step = (now) => {
                const elapsed = now - startTime;
                const t = Math.min(1, elapsed / duration);
                sheet.scrollTop = startTop + distance * easeInOutCubic(t);
                if (t < 1) {
                    this.editScrollRaf = requestAnimationFrame(step);
                } else {
                    this.editScrollRaf = null;
                }
            };
            this.editScrollRaf = requestAnimationFrame(step);
        },

        /**
         * Scrolls the detail modal sheet so the inline edit form and actions are comfortably in view.
         *
         * @param {boolean} [reduceMotion=prefersReducedMotion()] - Whether to jump immediately without animation.
         * @returns {void}
         */
        scrollEditIntoView(reduceMotion = prefersReducedMotion()) {
            const d = this.dom;
            if (!d?.detailEditForm) return;
            const targetTop = this.computeEditTargetScrollTop();
            if (targetTop !== null && d.detailSheet) {
                if (reduceMotion) {
                    scrollSheetToImmediate(d.detailSheet, targetTop);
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

        /**
         * Exits inline edit mode and optionally restores keyboard focus to the edit button.
         *
         * @param {boolean} [restoreFocus=true] - Whether to focus the edit toggle button after canceling.
         * @returns {void}
         */
        cancelItemEdit(restoreFocus = true) {
            if (!this.isEditingItem) return;
            const d = this.dom;
            const reduceMotion = prefersReducedMotion();
            this.resetEditFormInlineStyles();

            const barRect = !reduceMotion ? d?.detailAdminBar?.getBoundingClientRect?.() : null;
            const saveFirst = !reduceMotion ? d?.detailEditSaveBtn?.getBoundingClientRect?.() : null;
            const editFirst = !reduceMotion ? d?.detailEditBtn?.getBoundingClientRect?.() : null;
            const claimFirst = !reduceMotion ? d?.detailClaimBtn?.getBoundingClientRect?.() : null;
            clearGhostElements(d?.detailAdminBar, ".inline-ghost");
            d?.detailEditBtn?.getAnimations?.().forEach((a) => a.cancel());
            d?.detailEditSaveBtn?.getAnimations?.().forEach((a) => a.cancel());
            d?.detailClaimBtn?.getAnimations?.().forEach((a) => a.cancel());

            this.isEditingItem = false;
            this.setError("detail", "");
            this.syncDetailAdminUi();

            if (!reduceMotion && d) {
                spawnFadeGhost(d.detailAdminBar, d.detailEditSaveBtn, saveFirst, barRect, {
                    className: "inline-ghost",
                    toTransform: "translate3d(-6px, 0, 0) scale(0.86)",
                    duration: 170,
                    easing: "ease-out",
                });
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

        /**
         * Reveals the inline two-step delete confirmation prompt with optional transition animation.
         *
         * @returns {void}
         */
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
            clearGhostElements(area, ".inline-ghost");
            btn?.getAnimations?.().forEach((a) => a.cancel());
            box?.getAnimations?.().forEach((a) => a.cancel());

            this.confirmingDelete = true;
            this.syncDetailAdminUi();

            if (!reduceMotion && box?.animate) {
                spawnFadeGhost(area, btn, btnFirst, areaRect, {
                    className: "inline-ghost",
                    toTransform: "translate3d(0, 0, 0) scale(0.92)",
                    duration: 160,
                    easing: "ease-out",
                });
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

        /**
         * Hides the inline delete confirmation prompt and restores focus to the delete button.
         *
         * @returns {void}
         */
        cancelDeleteConfirm() {
            if (!this.confirmingDelete) return;
            const d = this.dom;
            const box = d?.detailDeleteConfirm;
            const btn = d?.detailDeleteBtn;
            const area = d?.detailDeleteArea;
            const reduceMotion = prefersReducedMotion();

            const areaRect = !reduceMotion ? area?.getBoundingClientRect?.() : null;
            const boxFirst = !reduceMotion ? box?.getBoundingClientRect?.() : null;
            clearGhostElements(area, ".inline-ghost");
            box?.getAnimations?.().forEach((a) => a.cancel());
            btn?.getAnimations?.().forEach((a) => a.cancel());

            this.confirmingDelete = false;
            this.syncDetailAdminUi();

            if (!reduceMotion && btn?.animate) {
                spawnFadeGhost(area, box, boxFirst, areaRect, {
                    className: "inline-ghost",
                    toTransform: "translate3d(0, 0, 0) scale(0.95)",
                    duration: 150,
                    easing: "ease-out",
                });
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

        /**
         * Synchronizes the browser URL `?item=` query parameter with the currently open listing ID.
         *
         * @param {string | null} itemId - Open listing ID, or `null` to clear the query parameter.
         * @param {"replace" | "push"} [historyMode="replace"] - History method used when updating the URL.
         * @returns {void}
         */
        syncUrlForSelectedItem(itemId, historyMode = "replace") {
            const loc = /** @type {Location | undefined} */ (window?.location);
            const href = loc?.href;
            const hist = window?.history;
            const updateFn =
                historyMode === "push" && typeof hist?.pushState === "function"
                    ? hist.pushState
                    : hist?.replaceState;
            if (!href || typeof updateFn !== "function") return;
            try {
                const url = new URL(href);
                const prevItem = url.searchParams.get("item");
                if (itemId) {
                    if (prevItem === itemId) return;
                    url.searchParams.set("item", itemId);
                } else {
                    if (!prevItem) return;
                    url.searchParams.delete("item");
                }
                updateFn.call(hist, null, "", url.toString());
            } catch {
                // Ignore URL sync errors in restricted environments
            }
        },

        /**
         * Checks the initial or navigated URL for an `?item=` parameter and opens the deep-linked listing modal.
         *
         * @param {boolean} [fromHistory=true] - When `true`, avoids pushing a duplicate browser history entry.
         * @returns {Promise<void>}
         */
        async openDeepLinkedItem(fromHistory = true) {
            const loc = /** @type {Location | undefined} */ (window?.location);
            const search = loc?.search;
            if (!search) {
                if (fromHistory && this.modalOpen) this.closeItem(true);
                return;
            }
            const itemId = new URLSearchParams(search).get("item")?.trim();
            if (!itemId) {
                if (fromHistory && this.modalOpen) this.closeItem(true);
                return;
            }
            if (this.modalOpen && this.selectedItem?.id === itemId) return;

            const existing = this.items.find((it) => it.id === itemId);
            if (existing) {
                const cardEl = this.cardEls.get(itemId) ?? null;
                this.openItem(
                    existing,
                    cardEl ? {currentTarget: cardEl} : undefined,
                    fromHistory,
                );
                return;
            }
            try {
                const item = await apiJson(`/api/items/${encodeURIComponent(itemId)}`);
                if (item?.id) {
                    this.openItem(item, undefined, fromHistory);
                }
            } catch {
                this.syncUrlForSelectedItem(null, "replace");
            }
        },

        /**
         * Resets the Copy Link button label and copied indicator state.
         *
         * @returns {void}
         */
        resetCopyLinkUi() {
            clearTimeout(this.copyLinkTimer);
            if (this.dom?.detailCopyLinkBtn) {
                this.dom.detailCopyLinkBtn.classList?.remove?.("is-copied");
            }
            if (this.dom?.detailCopyLinkLabel) {
                this.dom.detailCopyLinkLabel.textContent = "Copy Link";
            }
        },

        /**
         * Copies a deep link to the selected listing (`?item=<id>`) to the clipboard and shows feedback.
         *
         * @returns {Promise<void>}
         */
        async copySelectedItemLink() {
            if (!this.selectedItem) return;
            const loc = /** @type {Location | undefined} */ (window?.location);
            const baseHref = loc?.href ?? "http://localhost/";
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
                    // noinspection JSDeprecatedSymbols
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

        /**
         * Opens the detail inspection modal for `item`, animating from its card if available.
         *
         * @param {ItemRecord} item - Listing record to inspect.
         * @param {{ currentTarget?: any } | Event} [event] - Optional triggering click or keyboard event.
         * @param {boolean} [fromHistory=false] - Whether opened via initial URL load or `popstate`.
         * @returns {void}
         */
        openItem(item, event, fromHistory = false) {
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
            if (!fromHistory) {
                this.syncUrlForSelectedItem(item.id, "push");
            }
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

        /**
         * Closes the detail inspection modal with transition animation and restores focus.
         *
         * @param {boolean} [fromHistory=false] - Whether closed via browser `popstate` navigation.
         * @returns {void}
         */
        closeItem(fromHistory = false) {
            if (!this.modalOpen) return;
            clearTimeout(this.modalCloseTimer);
            clearTimeout(this.deleteUnlockTimer);
            this.setError("detail", "");
            this.resetEditFormInlineStyles();
            this.isEditingItem = false;
            this.confirmingDelete = false;
            this.resetCopyLinkUi();
            if (!fromHistory) {
                this.syncUrlForSelectedItem(null, "replace");
            }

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
    };
}
