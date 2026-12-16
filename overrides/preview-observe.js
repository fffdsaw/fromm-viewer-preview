/* Preview only: the page's "is it near the screen?" watchers keep working while the canvas draws the list.
 *
 * The page watches list items with IntersectionObserver against the window, often with a margin (older chat
 * messages are added while their marker is still 1800px above the screen; photos and players start early).
 * With HTML-in-Canvas on (preview-hic.js) the list sits in a box the size of the window, which cuts off
 * everything outside it, so those margins never reach: an item counts only once it is on screen.
 *
 * While an item is inside that box, a watcher made against the window measures it against the box instead,
 * with the same margin and thresholds (the box is where the window is, over the list's column). Elsewhere,
 * and with the canvas off, it is the browser's own. preview-hic.js sends 'fromm-preview-stage' when the list
 * moves in or out of the box. Loaded before any other script, so every watcher the page makes is one of these.
 */
(() => {
  const Native = window.IntersectionObserver;
  if (typeof Native !== 'function') return;
  const BOX = '.preview-hic-scroll';
  const boxOf = (target) => (target instanceof Element ? target.closest(BOX) : null);
  const live = new Set();

  class PreviewObserver extends Native {
    #callback;
    #options;
    #window;
    #inner = null;
    #innerBox = null;
    // Each target and the box it is measured against (null: the window, as the browser does).
    #where = new Map();

    constructor(callback, options = {}) {
      super((entries) => callback.call(this, entries, this), options);
      this.#callback = callback;
      this.#options = options || {};
      this.#window = !this.#options.root || this.#options.root === document;
      if (this.#window) {
        // The chat makes a new watcher each time it adds older messages: forget the ones that are gone.
        if (live.size >= 256) for (const ref of live) if (!ref.deref()) live.delete(ref);
        live.add(new WeakRef(this));
      }
    }

    #innerFor(box) {
      if (this.#inner && this.#innerBox === box) return this.#inner;
      this.#inner?.disconnect();
      this.#innerBox = box;
      this.#inner = new Native((entries) => this.#callback.call(this, entries, this), { ...this.#options, root: box });
      return this.#inner;
    }

    #place(target, box) {
      if (box) this.#innerFor(box).observe(target);
      else super.observe(target);
      this.#where.set(target, box);
    }

    observe(target) {
      if (!this.#window) return super.observe(target);
      if (this.#where.has(target)) return;
      this.#place(target, boxOf(target));
    }

    unobserve(target) {
      this.#where.delete(target);
      super.unobserve(target);
      this.#inner?.unobserve(target);
    }

    disconnect() {
      this.#where.clear();
      super.disconnect();
      this.#inner?.disconnect();
      this.#inner = this.#innerBox = null;
    }

    takeRecords() {
      return [...super.takeRecords(), ...(this.#inner ? this.#inner.takeRecords() : [])];
    }

    /** The list moved into or out of the box: measure each target where it now is. */
    reroute() {
      const moved = [];
      for (const [target, was] of this.#where) {
        if (!target.isConnected) { this.#where.delete(target); continue; }
        const box = boxOf(target);
        if (box !== was || box && box !== this.#innerBox) moved.push([target, was, box]);
      }
      for (const [target, was] of moved) {
        if (was) this.#inner?.unobserve(target);
        else super.unobserve(target);
      }
      for (const [target, , box] of moved) this.#place(target, box);
    }
  }

  window.IntersectionObserver = PreviewObserver;
  document.addEventListener('fromm-preview-stage', () => {
    for (const ref of live) {
      const observer = ref.deref();
      if (observer) observer.reroute();
      else live.delete(ref);
    }
  });
})();
