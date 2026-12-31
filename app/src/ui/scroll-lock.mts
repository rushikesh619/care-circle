// Keeps the page behind a modal dialog where it is. The browser makes that page inert, but a
// finger dragged over the dialog (or a mouse wheel) still scrolls it whenever the dialog itself
// has nothing left to scroll. While any dialog is open the page's root element carries
// `scroll-locked`, which the stylesheet turns into `overflow: hidden`.

/** The part of the page's root element this needs; `document.documentElement` in the browser. */
export type ScrollRoot = {
  classList: { add: (...names: string[]) => void; remove: (...names: string[]) => void };
  /** The page's width without its scrollbar. */
  clientWidth: number;
};

const LOCKED = 'scroll-locked',
  // Set when the page had a scrollbar that takes up room: its room is kept, so the page does
  // not jump sideways as the dialog opens and closes.
  GUTTER = 'scroll-locked-gutter';
const holders = new WeakMap<ScrollRoot, number>();

/**
 * Stops `root` from scrolling until the returned function is called. Dialogs opened on top of
 * each other each hold the lock; the page scrolls again when the last one has let go. Calling
 * the returned function a second time does nothing.
 */
export function lockScroll(root: ScrollRoot, windowWidth: number): () => void {
  const held = holders.get(root) ?? 0;
  holders.set(root, held + 1);
  if (!held) {
    // Measured before locking: afterwards the scrollbar is gone.
    const scrollbar = windowWidth > root.clientWidth;
    root.classList.add(LOCKED);
    if (scrollbar) root.classList.add(GUTTER);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (holders.get(root) ?? 1) - 1;
    holders.set(root, left);
    if (!left) root.classList.remove(LOCKED, GUTTER);
  };
}
