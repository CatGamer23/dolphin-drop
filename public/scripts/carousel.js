function prefersReducedMotion() {
    return Boolean(
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
    );
}

/** @param {number} t */
function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function stepIndex(current, length, delta) {
    return length > 0 ? (current + delta + length) % length : 0;
}

function detectSwipeDirection(startX, endX, minDistance) {
    if (startX == null || endX == null) return 0;
    const dx = endX - startX;
    if (Math.abs(dx) < minDistance) return 0;
    return dx < 0 ? 1 : -1;
}

function applyEdgeResistance(dx, idx, length) {
    if ((idx === 0 && dx > 0) || (idx >= length - 1 && dx < 0)) {
        return dx * 0.32;
    }
    return dx;
}

/**
 * @param {HTMLElement | null | undefined} track
 * @param {{ x: number, y: number, dragging: boolean }} touchState
 * @param {{ clientX: number, clientY?: number }} touch
 * @param {number} idx
 * @param {number} length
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
 * @param {HTMLElement | null | undefined} track
 * @param {number} idx
 */
function resetTrackPosition(track, idx) {
    if (!track) return;
    track.classList.remove("is-dragging");
    track.style.transform = `translate3d(-${idx * 100}%, 0, 0)`;
}

/**
 * @param {HTMLElement | null | undefined} track
 * @param {number} index
 * @param {boolean} animate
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
 * @param {Element | null | undefined} container
 * @param {string} selector
 */
function clearGhostElements(container, selector) {
    if (!container?.querySelectorAll) return;
    for (const ghost of container.querySelectorAll(selector)) {
        ghost.getAnimations?.().forEach((anim) => anim.cancel());
        ghost.remove();
    }
}

/**
 * @param {Element | null | undefined} container
 * @param {Element | null | undefined} el
 * @param {DOMRect | null | undefined} rect
 * @param {DOMRect | null | undefined} containerRect
 * @param {{ className: string, toTransform: string, duration: number, easing: string }} options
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

function carouselMixin() {
    return {
        cardIndices: {},
        touchStarts: {},
        modalTouch: null,
        modalIndex: 0,
        suppressCardClickUntil: 0,

        cardIndex(item) {
            const idx = this.cardIndices[item.id] ?? 0;
            return idx >= item.images.length ? 0 : idx;
        },

        setCardImage(itemId, idx) {
            this.cardIndices[itemId] = idx;
            this.syncCardCarousel?.(itemId);
        },

        stepCardImage(item, delta) {
            if (!item.images.length) return;
            this.setCardImage(
                item.id,
                stepIndex(this.cardIndex(item), item.images.length, delta),
            );
        },

        prevCardImage(item) {
            this.stepCardImage(item, -1);
        },

        nextCardImage(item) {
            this.stepCardImage(item, 1);
        },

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

        onCardTouchCancel(item) {
            delete this.touchStarts[item.id];
            const track = this.cardEls?.get?.(item.id)?.querySelector?.(".carousel-track");
            resetTrackPosition(track, this.cardIndex(item));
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
            this.syncModalPhoto?.(true);
            this.scrollThumbIntoView();
        },

        stepModalImage(delta) {
            const len = this.selectedItem?.images?.length ?? 0;
            if (!len) return;
            this.setModalImage(stepIndex(this.modalIndex, len, delta));
        },

        prevModalImage() {
            this.stepModalImage(-1);
        },

        nextModalImage() {
            this.stepModalImage(1);
        },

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

        onModalTouchStart(event) {
            const touch = event.changedTouches?.[0];
            this.modalTouch = touch
                ? {x: touch.clientX, y: touch.clientY ?? 0, dragging: false}
                : null;
        },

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

        onModalTouchCancel() {
            this.modalTouch = null;
            resetTrackPosition(this.dom?.detailTrack, this.modalIndex);
        },
    };
}
