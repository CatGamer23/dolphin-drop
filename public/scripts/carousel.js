/**
 * Checks whether the user prefers reduced motion via the CSS media query.
 *
 * @returns {boolean} `true` when `prefers-reduced-motion: reduce` matches.
 */
function prefersReducedMotion() {
    return Boolean(
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
    );
}

/**
 * Evaluates a cubic ease-in-out curve for normalized animation progress `t`.
 *
 * @param {number} t - Normalized progress in `[0, 1]`.
 * @returns {number} Eased progress value in `[0, 1]`.
 */
function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Computes the wrapped carousel slide index after stepping by `delta`.
 *
 * @param {number} current - Current zero-based slide index.
 * @param {number} length - Total number of slides.
 * @param {number} delta - Step offset (positive or negative).
 * @returns {number} Wrapped zero-based target index, or `0` when `length <= 0`.
 */
function stepIndex(current, length, delta) {
    return length > 0 ? (current + delta + length) % length : 0;
}

/**
 * Determines swipe navigation direction from touch start and end X positions.
 *
 * @param {number | null | undefined} startX - Touch start X coordinate.
 * @param {number | null | undefined} endX - Touch end X coordinate.
 * @param {number} minDistance - Minimum horizontal pixel travel required to trigger a swipe.
 * @returns {-1 | 0 | 1} `1` for swipe left (next), `-1` for swipe right (previous), or `0` for no swipe.
 */
function detectSwipeDirection(startX, endX, minDistance) {
    if (startX == null || endX == null) return 0;
    const dx = endX - startX;
    if (Math.abs(dx) < minDistance) return 0;
    return dx < 0 ? 1 : -1;
}

/**
 * Applies rubber-band resistance when dragging past the first or last slide edge.
 *
 * @param {number} dx - Raw horizontal drag delta in pixels.
 * @param {number} idx - Active slide index.
 * @param {number} length - Total slide count.
 * @returns {number} Adjusted horizontal drag offset in pixels.
 */
function applyEdgeResistance(dx, idx, length) {
    if ((idx === 0 && dx > 0) || (idx >= length - 1 && dx < 0)) {
        return dx * 0.32;
    }
    return dx;
}

/**
 * Updates a carousel track's live drag transform during a horizontal touch gesture.
 *
 * @param {HTMLElement | null | undefined} track - Carousel track element.
 * @param {TouchDragState} touchState - Mutable touch drag state for the active gesture.
 * @param {{ clientX: number, clientY?: number }} touch - Current touch point coordinates.
 * @param {number} idx - Active slide index.
 * @param {number} length - Total slide count.
 * @returns {void}
 */
function updateTrackSwipeDrag(track, touchState, touch, idx, length) {
    const dx = touch.clientX - touchState.x;
    const dy = (touch.clientY ?? 0) - touchState.y;
    if (!touchState.dragging) {
        if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return;
        touchState.dragging = true;
    }
    if (!track) return;
    const offset = applyEdgeResistance(dx, idx, length);
    track.classList.add("is-dragging");
    track.style.transform = `translate3d(calc(-${idx * 100}% + ${offset.toFixed(1)}px), 0, 0)`;
}

/**
 * Snaps a carousel track back to its resting slide position after a cancelled or short swipe.
 *
 * @param {HTMLElement | null | undefined} track - Carousel track element.
 * @param {number} idx - Active slide index to snap to.
 * @returns {void}
 */
function resetTrackPosition(track, idx) {
    if (!track) return;
    track.classList.remove("is-dragging");
    track.style.transform = `translate3d(-${idx * 100}%, 0, 0)`;
}

/**
 * Translates a carousel track to `index` and eagerly loads neighboring slide images.
 *
 * @param {HTMLElement | null | undefined} track - Carousel track element.
 * @param {number} index - Target slide index.
 * @param {boolean} animate - Whether to allow CSS transition (`false` snaps instantaneously).
 * @returns {void}
 */
function applyCarouselTrackIndex(track, index, animate) {
    if (!track) return;
    if (!animate) {
        track.classList.add("is-instant");
    }
    track.style.transform = `translate3d(-${index * 100}%, 0, 0)`;
    if (!animate) {
        void track.offsetWidth;
        track.classList.remove("is-instant");
    }
    const slideImgs = track.querySelectorAll("img");
    slideImgs.forEach((img, i) => {
        if (Math.abs(i - index) <= 1) {
            img.loading = "eager";
        }
    });
}

/**
 * Cancels running animations and removes transient ghost nodes matching `selector` inside `container`.
 *
 * @param {Element | null | undefined} container - Parent container element.
 * @param {string} selector - CSS selector matching ghost elements to clear.
 * @returns {void}
 */
function clearGhostElements(container, selector) {
    if (!container?.querySelectorAll) return;
    for (const ghost of container.querySelectorAll(selector)) {
        ghost.getAnimations?.().forEach((anim) => anim.cancel());
        ghost.remove();
    }
}

/**
 * Spawns a cloned, non-interactive ghost element that fades and transforms out of `container`.
 *
 * @param {Element | null | undefined} container - Positioned ancestor container receiving the ghost.
 * @param {Element | null | undefined} el - Source element to clone.
 * @param {DOMRect | null | undefined} rect - Source element's captured viewport rect.
 * @param {DOMRect | null | undefined} containerRect - Container's viewport rect.
 * @param {{ className: string, toTransform: string, duration: number, easing: string }} options - Animation options.
 * @returns {void}
 */
function spawnFadeGhost(container, el, rect, containerRect, options) {
    if (!container || !el || !rect || !containerRect || rect.width <= 0) return;
    const ghost = /** @type {HTMLButtonElement | undefined} */ (el.cloneNode?.(true));
    if (!ghost) return;
    ghost.removeAttribute?.("id");
    ghost.setAttribute?.("aria-hidden", "true");
    ghost.disabled = true;
    const ghostClassList = /** @type {DOMTokenList | undefined} */ (ghost.classList);
    ghostClassList?.add(options.className);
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
            {opacity: 0, transform: options.toTransform},
        ],
        {
            duration: options.duration,
            easing: options.easing,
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

/**
 * Computes a FLIP CSS `transform` mapping `sheet` onto the originating listing `cardRect`.
 *
 * @param {Element} sheet - Modal sheet element.
 * @param {DOMRect | null | undefined} cardRect - Bounding rect of the source listing card.
 * @param {string} fallbackTransform - Transform returned when `cardRect` is unavailable or empty.
 * @returns {string} CSS `translate3d(...) scale(...)` transform string.
 */
function getCardTransform(sheet, cardRect, fallbackTransform) {
    if (!cardRect || cardRect.width <= 0 || cardRect.height <= 0) {
        return fallbackTransform;
    }
    const sheetRect = sheet.getBoundingClientRect();
    const cardCx = cardRect.left + cardRect.width / 2;
    const cardCy = cardRect.top + cardRect.height / 2;
    const sheetCx = sheetRect.left + sheetRect.width / 2;
    const sheetCy = sheetRect.top + sheetRect.height / 2;
    const dx = cardCx - sheetCx;
    const dy = cardCy - sheetCy;
    const scale = Math.max(
        0.2,
        Math.min(0.92, cardRect.width / Math.max(1, sheetRect.width)),
    );
    return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
}

/**
 * Runs the open or close FLIP-style sheet animation between a card and the detail modal.
 *
 * @param {Element | null | undefined} sheet - Detail modal sheet element.
 * @param {DOMRect | null | undefined} cardRect - Originating card's bounding rect.
 * @param {boolean} opening - `true` when opening the modal, `false` when closing.
 * @returns {void}
 */
function animateDetailSheet(sheet, cardRect, opening) {
    if (!sheet?.animate || prefersReducedMotion()) return;

    sheet.getAnimations?.().forEach((anim) => anim.cancel());
    const resting = "translate3d(0, 0, 0) scale(1)";

    if (opening) {
        const fromTransform = getCardTransform(
            sheet,
            cardRect,
            "translate3d(0, 22px, 0) scale(0.92)",
        );
        sheet.animate(
            [
                {opacity: 0.35, transform: fromTransform},
                {opacity: 1, transform: resting},
            ],
            {
                duration: 300,
                easing: "cubic-bezier(0.22, 1, 0.36, 1)",
                fill: "none",
            },
        );
        return;
    }

    const toTransform = getCardTransform(
        sheet,
        cardRect,
        "translate3d(0, 14px, 0) scale(0.95)",
    );
    sheet.animate(
        [
            {opacity: 1, transform: resting, offset: 0},
            {opacity: 0.92, offset: 0.68},
            {opacity: 0, transform: toTransform, offset: 1},
        ],
        {
            duration: 265,
            easing: "cubic-bezier(0.4, 0, 0.2, 1)",
            fill: "forwards",
        },
    );
}

/**
 * Animates a modal overlay fade-out when closing a dialog.
 *
 * @param {Element | null | undefined} overlay - Modal backdrop overlay element.
 * @param {boolean} opening - When `true`, returns immediately (opening transitions are handled by CSS).
 * @param {number} [duration=200] - Fade duration in milliseconds.
 * @param {boolean} [backdropOnly=false] - Animate only backdrop color/blur so the child sheet remains visible.
 * @returns {void}
 */
function animateOverlayFade(overlay, opening, duration = 200, backdropOnly = false) {
    if (!overlay?.animate || prefersReducedMotion()) return;
    overlay.getAnimations?.().forEach((anim) => anim.cancel());
    if (opening) return;
    if (backdropOnly) {
        overlay.animate(
            [
                {backgroundColor: "var(--overlay-bg)", backdropFilter: "blur(6px)"},
                {backgroundColor: "transparent", backdropFilter: "blur(0px)"},
            ],
            {
                duration,
                easing: "ease-out",
                fill: "forwards",
            },
        );
        return;
    }
    overlay.animate(
        [{opacity: 1}, {opacity: 0}],
        {
            duration,
            easing: "ease-out",
            fill: "forwards",
        },
    );
}

/**
 * Creates the carousel state and swipe-handling mixin for listing cards and the detail modal.
 *
 * @returns {Record<string, any>} Mixin object merged into {@link dolphinDrop}.
 */
function carouselMixin() {
    return {
        /**
         * Active photo index keyed by listing ID.
         * @type {Record<string, number>}
         */
        cardIndices: {},
        /**
         * Active card swipe states keyed by listing ID.
         * @type {Record<string, TouchDragState>}
         */
        touchStarts: {},
        /**
         * Active modal swipe state (or `null` when no modal touch gesture is active).
         */
        modalTouch: null,
        /** Zero-based active photo index inside the detail modal. */
        modalIndex: 0,
        /** Epoch timestamp until which synthetic card click events after a swipe are suppressed. */
        suppressCardClickUntil: 0,

        /**
         * Returns the active clamped photo index for a listing card.
         *
         * @param {ItemRecord} item - Listing record.
         * @returns {number} Zero-based photo index.
         */
        cardIndex(item) {
            const idx = this.cardIndices[item.id] ?? 0;
            return idx >= item.images.length ? 0 : idx;
        },

        /**
         * Sets the active photo index for a listing card and syncs its DOM carousel.
         *
         * @param {string} itemId - Listing identifier.
         * @param {number} idx - Zero-based photo index.
         * @returns {void}
         */
        setCardImage(itemId, idx) {
            this.cardIndices[itemId] = idx;
            this.syncCardCarousel?.(itemId);
        },

        /**
         * Steps a listing card's carousel forward or backward by `delta` with wrap-around.
         *
         * @param {ItemRecord} item - Listing record.
         * @param {number} delta - Step offset.
         * @returns {void}
         */
        stepCardImage(item, delta) {
            if (!item.images.length) return;
            this.setCardImage(
                item.id,
                stepIndex(this.cardIndex(item), item.images.length, delta),
            );
        },

        /**
         * Advances a listing card carousel to the previous photo.
         *
         * @param {ItemRecord} item - Listing record.
         * @returns {void}
         */
        prevCardImage(item) {
            this.stepCardImage(item, -1);
        },

        /**
         * Advances a listing card carousel to the next photo.
         *
         * @param {ItemRecord} item - Listing record.
         * @returns {void}
         */
        nextCardImage(item) {
            this.stepCardImage(item, 1);
        },

        /**
         * Records the initial touch coordinates when a user begins swiping a card carousel.
         *
         * @param {string} itemId - Listing identifier.
         * @param {TouchEvent} event - Touch start event.
         * @returns {void}
         */
        onCardTouchStart(itemId, event) {
            const touch = event.changedTouches?.[0];
            if (touch) {
                this.touchStarts[itemId] = {
                    x: touch.clientX,
                    y: touch.clientY ?? 0,
                    dragging: false,
                };
            }
        },

        /**
         * Updates the card carousel track position while dragging horizontally.
         *
         * @param {ItemRecord} item - Listing record.
         * @param {TouchEvent} event - Touch move event.
         * @returns {void}
         */
        onCardTouchMove(item, event) {
            if (item.images.length <= 1) return;
            const start = this.touchStarts[item.id];
            const touch = event.changedTouches?.[0];
            if (!start || !touch) return;
            const track = this.cardEls?.get?.(item.id)?.querySelector?.(".carousel-track");
            updateTrackSwipeDrag(
                track,
                start,
                touch,
                this.cardIndex(item),
                item.images.length,
            );
        },

        /**
         * Completes a card swipe gesture, navigating slides or snapping back to center.
         *
         * @param {ItemRecord} item - Listing record.
         * @param {TouchEvent} event - Touch end event.
         * @returns {void}
         */
        onCardTouchEnd(item, event) {
            const start = this.touchStarts[item.id];
            delete this.touchStarts[item.id];
            const track = this.cardEls?.get?.(item.id)?.querySelector?.(".carousel-track");
            track?.classList?.remove("is-dragging");

            if (start?.dragging) {
                this.suppressCardClickUntil = Date.now() + 260;
            }
            if (item.images.length <= 1) return;

            const startX = typeof start === "number" ? start : start?.x;
            const dir = detectSwipeDirection(
                startX,
                event.changedTouches?.[0]?.clientX,
                35,
            );
            if (dir !== 0) {
                this.stepCardImage(item, dir);
            } else {
                resetTrackPosition(track, this.cardIndex(item));
            }
        },

        /**
         * Resets a card carousel track if the touch gesture is interrupted.
         *
         * @param {ItemRecord} item - Listing record.
         * @returns {void}
         */
        onCardTouchCancel(item) {
            delete this.touchStarts[item.id];
            const track = this.cardEls?.get?.(item.id)?.querySelector?.(".carousel-track");
            resetTrackPosition(track, this.cardIndex(item));
        },

        /**
         * Returns the filename of the currently selected photo in the detail modal.
         *
         * @returns {string} Active JPEG filename, or `""` when the item has no photos.
         */
        activeModalImage() {
            const imgs = this.selectedItem?.images;
            if (!imgs?.length) return "";
            const safeIdx = Math.min(this.modalIndex, imgs.length - 1);
            return imgs[safeIdx] ?? "";
        },

        /**
         * Selects a specific photo index in the detail modal and scrolls its thumbnail into view.
         *
         * @param {number} idx - Zero-based photo index.
         * @returns {void}
         */
        setModalImage(idx) {
            const imgs = this.selectedItem?.images;
            if (!imgs?.length) return;
            this.modalIndex = idx;
            this.syncModalPhoto?.(true);
            this.scrollThumbIntoView();
        },

        /**
         * Steps the detail modal carousel by `delta` with wrap-around.
         *
         * @param {number} delta - Step offset.
         * @returns {void}
         */
        stepModalImage(delta) {
            const len = this.selectedItem?.images?.length ?? 0;
            if (!len) return;
            this.setModalImage(stepIndex(this.modalIndex, len, delta));
        },

        /**
         * Moves the detail modal carousel to the previous photo.
         *
         * @returns {void}
         */
        prevModalImage() {
            this.stepModalImage(-1);
        },

        /**
         * Moves the detail modal carousel to the next photo.
         *
         * @returns {void}
         */
        nextModalImage() {
            this.stepModalImage(1);
        },

        /**
         * Scrolls the active thumbnail button into the visible portion of the modal thumbnail strip.
         *
         * @returns {void}
         */
        scrollThumbIntoView() {
            this.$nextTick(() => {
                const thumbsEl = this.dom?.detailThumbs ?? this.$refs?.modalThumbs;
                const activeBtn = thumbsEl?.querySelector?.(
                    ".modal-thumb-btn.is-active",
                );
                activeBtn?.scrollIntoView?.({
                    behavior: prefersReducedMotion() ? "auto" : "smooth",
                    block: "nearest",
                    inline: "center",
                });
            });
        },

        /**
         * Begins tracking a touch swipe gesture on the detail modal stage.
         *
         * @param {TouchEvent} event - Touch start event.
         * @returns {void}
         */
        onModalTouchStart(event) {
            const touch = event.changedTouches?.[0];
            this.modalTouch = touch
                ? {x: touch.clientX, y: touch.clientY ?? 0, dragging: false}
                : null;
        },

        /**
         * Updates the detail modal track offset during a horizontal touch drag.
         *
         * @param {TouchEvent} event - Touch move event.
         * @returns {void}
         */
        onModalTouchMove(event) {
            const imgs = this.selectedItem?.images;
            if (!imgs || imgs.length <= 1 || !this.modalTouch) return;
            const touch = event.changedTouches?.[0];
            if (!touch) return;
            updateTrackSwipeDrag(
                this.dom?.detailTrack,
                this.modalTouch,
                touch,
                this.modalIndex,
                imgs.length,
            );
        },

        /**
         * Finalizes a detail modal swipe gesture, advancing slides or snapping back.
         *
         * @param {TouchEvent} event - Touch end event.
         * @returns {void}
         */
        onModalTouchEnd(event) {
            const start = this.modalTouch;
            this.modalTouch = null;
            const track = this.dom?.detailTrack;
            track?.classList?.remove("is-dragging");

            const dir = detectSwipeDirection(
                start?.x ?? null,
                event.changedTouches?.[0]?.clientX,
                40,
            );
            if (dir !== 0) {
                this.stepModalImage(dir);
            } else {
                resetTrackPosition(track, this.modalIndex);
            }
        },

        /**
         * Cancels an in-progress detail modal touch gesture and restores track alignment.
         *
         * @returns {void}
         */
        onModalTouchCancel() {
            this.modalTouch = null;
            resetTrackPosition(this.dom?.detailTrack, this.modalIndex);
        },
    };
}
