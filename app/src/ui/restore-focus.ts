// Returning focus to the control that opened a dialog. The browser does this itself when the
// dialog closes, unless that control is disabled at that moment, which it is right after a save
// (the page is busy until the save is confirmed). Then focus would be dropped at the top of the
// page, so it is handed back as soon as the control can take it.
export function restoreFocus(target: HTMLElement | null) {
  if (!target) return;
  let tries = 0;
  const attempt = () => {
    const active = document.activeElement;
    // Gone, or focus already is somewhere on purpose (the control itself, another dialog).
    if (!target.isConnected || (active && active !== document.body)) return;
    target.focus();
    // Still disabled: try again for up to three seconds.
    if (document.activeElement !== target && ++tries < 30) window.setTimeout(attempt, 100);
  };
  queueMicrotask(attempt);
}
