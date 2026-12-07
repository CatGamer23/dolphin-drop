function stepIndex(current, length, delta) {
  return length > 0 ? (current + delta + length) % length : 0;
}

function detectSwipeDirection(startX, endX, minDistance) {
  if (startX == null || endX == null) return 0;
  const dx = endX - startX;
  if (Math.abs(dx) < minDistance) return 0;
  return dx < 0 ? 1 : -1;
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
  const dx = Math.max(-480, Math.min(480, cardCx - sheetCx));
  const dy = Math.max(-360, Math.min(360, cardCy - sheetCy));
  const scale = Math.max(
      0.35,
      Math.min(0.85, cardRect.width / Math.max(1, sheetRect.width)),
  );
  return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
}

function animateDetailSheet(sheet, cardRect, opening) {
  const reduceMotion = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
  )?.matches;
  if (!sheet?.animate || reduceMotion) return;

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
          {opacity: 0, transform: fromTransform},
          {opacity: 1, transform: resting},
        ],
        {
          duration: 280,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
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
        {opacity: 1, transform: resting},
        {opacity: 0, transform: toTransform},
      ],
      {
        duration: 200,
        easing: "cubic-bezier(0.4, 0, 1, 1)",
        fill: "forwards",
      },
  );
}

function carouselMixin() {
  return {
    cardIndices: {},
    touchStarts: {},
    modalTouchX: null,
    modalIndex: 0,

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
        this.touchStarts[itemId] = touch.clientX;
      }
    },

    onCardTouchEnd(item, event) {
      const startX = this.touchStarts[item.id];
      delete this.touchStarts[item.id];
      if (item.images.length <= 1) return;
      const dir = detectSwipeDirection(
          startX,
          event.changedTouches?.[0]?.clientX,
          35,
      );
      if (dir !== 0) this.stepCardImage(item, dir);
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
      this.setCardImage(this.selectedItem.id, idx);
      this.syncModalPhoto?.();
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
      const dir = detectSwipeDirection(
          startX,
          event.changedTouches?.[0]?.clientX,
          40,
      );
      if (dir !== 0) this.stepModalImage(dir);
    },
  };
}
