// Tiny element builder so views read like markup without a framework.

export type Child = Node | string | null | undefined | false;
type Handlers = { [E in keyof HTMLElementEventMap]?: (ev: HTMLElementEventMap[E]) => void };

export interface Props {
  class?: string;
  text?: string;
  attrs?: Record<string, string>;
  on?: Handlers;
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (props.class) el.className = props.class;
  if (props.text !== undefined) el.textContent = props.text;
  if (props.attrs) for (const [k, v] of Object.entries(props.attrs)) el.setAttribute(k, v);
  if (props.on) {
    for (const [type, fn] of Object.entries(props.on)) {
      if (fn) el.addEventListener(type, fn as unknown as EventListener);
    }
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

export const prefersReducedMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Run a Web Animation, or skip straight to the end when reduced motion is on. */
export function animate(el: Element, frames: Keyframe[], ms: number, easing = 'cubic-bezier(0.32, 0.72, 0, 1)'): Promise<void> {
  if (prefersReducedMotion() || typeof el.animate !== 'function') return Promise.resolve();
  const a = el.animate(frames, { duration: ms, easing, fill: 'both' });
  // `finished` never settles while the page is hidden (no frames are rendered),
  // so a timer also ends the wait; UI flow must never hang on an animation.
  const timeout = new Promise<void>((resolve) => window.setTimeout(resolve, ms + 80));
  return Promise.race([a.finished.then(() => undefined, () => undefined), timeout]).then(() => a.cancel());
}
