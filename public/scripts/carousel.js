function prefersReducedMotion() {
  return Boolean(
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches,
  );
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

      const dx = touch.clientX - start.x;
      const dy = (touch.clientY ?? 0) - start.y;
      if (!start.dragging) {
        if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return;
        start.dragging = true;
      }

      const track = this.cardEls?.get?.(item.id)?.querySelector?.(".carousel-track");
      if (!track) return;
      const idx = this.cardIndex(item);
      const offset = applyEdgeResistance(dx, idx, item.images.length);
      track.classList.add("is-dragging");
      track.style.transform = `translate3d(calc(-${idx * 100}% + ${offset.toFixed(1)}px), 0, 0)`;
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
      } else if (track) {
        track.style.transform = `translate3d(-${this.cardIndex(item) * 100}%, 0, 0)`;
      }
    },

    onCardTouchCancel(item) {
      delete this.touchStarts[item.id];
      const track = this.cardEls?.get?.(item.id)?.querySelector?.(".carousel-track");
      if (track) {
        track.classList.remove("is-dragging");
        track.style.transform = `translate3d(-${this.cardIndex(item) * 100}%, 0, 0)`;
      }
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

      const dx = touch.clientX - this.modalTouch.x;
      const dy = (touch.clientY ?? 0) - this.modalTouch.y;
      if (!this.modalTouch.dragging) {
        if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(dy)) return;
        this.modalTouch.dragging = true;
      }

      const track = this.dom?.detailTrack;
      if (!track) return;
      const offset = applyEdgeResistance(dx, this.modalIndex, imgs.length);
      track.classList.add("is-dragging");
      track.style.transform = `translate3d(calc(-${this.modalIndex * 100}% + ${offset.toFixed(1)}px), 0, 0)`;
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
      } else if (track) {
        track.style.transform = `translate3d(-${this.modalIndex * 100}%, 0, 0)`;
      }
    },

    onModalTouchCancel() {
      this.modalTouch = null;
      const track = this.dom?.detailTrack;
      if (track) {
        track.classList.remove("is-dragging");
        track.style.transform = `translate3d(-${this.modalIndex * 100}%, 0, 0)`;
      }
    },
  };
}
