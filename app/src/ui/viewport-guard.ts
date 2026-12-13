// iPad standalone-PWA touch offset guard.
//
// The app is a fixed full-screen layout (html/body overflow hidden, #app position: fixed), but iOS
// Safari still scrolls the *layout viewport* when the on-screen keyboard opens for an input, after
// rotation, or when returning from the background. It does not always scroll it back. While the page
// is shifted, the visual viewport is offset from the layout viewport and touches land that far
// (about an inch) away from what is drawn. This module puts the page back at (0, 0) whenever that
// happens, except while a text field is focused (iOS needs the shift to keep the caret visible).

/** True while a text-entry element has focus (keyboard is up or about to be). */
export function isTextEntryFocused(doc: Document = document): boolean {
  const el = doc.activeElement;
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !['button', 'checkbox', 'radio', 'range', 'submit', 'file'].includes(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}

/**
 * Pure decision: is the page offset away from the origin by a visible amount?
 * `pageTop/pageLeft` are visualViewport.pageTop/pageLeft (or scroll position), `offsetTop/offsetLeft`
 * are visualViewport.offsetTop/offsetLeft. Anything above 0.5 px is a real shift.
 */
export function needsReset(pageTop: number, pageLeft: number, offsetTop: number, offsetLeft: number): boolean {
  return [pageTop, pageLeft, offsetTop, offsetLeft].some((v) => Math.abs(v) > 0.5);
}

export function installViewportGuard(): void {
  const vv = window.visualViewport;
  let timer = 0;

  const reset = (): void => {
    if (isTextEntryFocused()) return; // keyboard is up: leave iOS's caret scrolling alone
    const shifted = needsReset(
      vv?.pageTop ?? window.scrollY,
      vv?.pageLeft ?? window.scrollX,
      vv?.offsetTop ?? 0,
      vv?.offsetLeft ?? 0,
    );
    if (!shifted) return;
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  };

  // Keyboard closing and rotation settle over a few frames, so re-check a few times after each event.
  const settle = (): void => {
    reset();
    window.clearTimeout(timer);
    for (const ms of [50, 150, 350, 700]) timer = window.setTimeout(reset, ms);
  };

  window.addEventListener('scroll', reset, { passive: true });
  window.addEventListener('orientationchange', settle);
  window.addEventListener('resize', settle);
  window.addEventListener('pageshow', settle);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) settle(); });
  document.addEventListener('focusout', settle); // keyboard dismissed
  vv?.addEventListener('resize', settle);
  vv?.addEventListener('scroll', reset);
  // Taps on empty chrome could also start a rubber-band scroll of the page itself.
  document.addEventListener('touchend', reset, { passive: true });
}
