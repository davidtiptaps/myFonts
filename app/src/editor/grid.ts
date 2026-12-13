// Glyph grid: every glyph of a project in sections, with a thumbnail and a
// status mark (empty ○, in progress ◐, done ●). Tap opens the editor.

import { GLYPH_SET, type Project } from '../library/model.ts';
import { getProject, listGlyphs } from '../storage/index.ts';
import { h } from '../ui/dom.ts';
import { icon } from '../ui/icons.ts';
import { barButton, type NavStack, type PageHandle, type PageSpec } from '../ui/nav.ts';
import { previewPage } from '../preview/view.ts';
import { procreateMenuItems } from '../procreate/index.ts';
import { exportPage } from '../export/page.ts';
import { showMenu, type MenuItem } from '../ui/overlay.ts';
import { GLYPH_SAVED, glyphEditorPage, glyphTitle } from './page.ts';
import { renderThumbnail } from './render.ts';
import { glyphStatus, type Glyph, type GlyphStatus } from './types.ts';

const SECTIONS: { title: string; test: (c: string) => boolean }[] = [
  { title: 'Uppercase', test: (c) => c >= 'A' && c <= 'Z' },
  { title: 'Lowercase', test: (c) => c >= 'a' && c <= 'z' },
  { title: 'Digits', test: (c) => c >= '0' && c <= '9' },
  { title: 'Punctuation and Symbols', test: () => true },
];

const STATUS_LABEL: Record<GlyphStatus, string> = { empty: 'Empty', progress: 'In progress', complete: 'Done' };

export function glyphGridPage(nav: NavStack, initial: Project, items: (handle: PageHandle) => MenuItem[]): PageSpec {
  let project = initial;
  let handle: PageHandle | undefined;
  const glyphs = new Map<string, Glyph>();
  const cells = new Map<string, { canvas: HTMLCanvasElement; mark: HTMLElement; el: HTMLElement }>();
  const summary = h('div', { class: 'grid-summary' });

  const seen = new Set<string>();
  const sections = SECTIONS.map((s) => {
    const chars = GLYPH_SET.filter((c) => !seen.has(c) && s.test(c));
    chars.forEach((c) => seen.add(c));
    return h(
      'div',
      { class: 'glyph-section' },
      h('div', { class: 'group-header', text: s.title }),
      h('div', { class: 'glyph-grid' }, ...chars.map((c) => cell(c))),
    );
  });

  function cell(char: string): HTMLElement {
    const canvas = h('canvas', { class: 'glyph-thumb' });
    const mark = h('span', { class: 'status-mark status-empty' });
    const el = h(
      'button',
      { class: 'glyph-cell', on: { click: () => void nav.push(glyphEditorPage(project, GLYPH_SET.indexOf(char))) } },
      canvas,
      h('span', { class: 'glyph-label' }, mark, h('span', { text: glyphTitle(char) })),
    );
    cells.set(char, { canvas, mark, el });
    return el;
  }

  const ink = (): string => getComputedStyle(summary).color;

  function paint(char: string): void {
    const c = cells.get(char);
    if (!c) return;
    const g = glyphs.get(char);
    const status = glyphStatus(g, char);
    c.mark.className = `status-mark status-${status}`;
    c.el.setAttribute('aria-label', `${glyphTitle(char)}, ${STATUS_LABEL[status]}`);
    renderThumbnail(c.canvas, g, project, ink());
  }

  function updateSummary(): void {
    const drawn = GLYPH_SET.filter((c) => glyphStatus(glyphs.get(c), c) !== 'empty').length;
    const done = GLYPH_SET.filter((c) => glyphStatus(glyphs.get(c), c) === 'complete').length;
    summary.textContent = `${drawn} of ${GLYPH_SET.length} drawn · ${done} done`;
  }

  async function refresh(): Promise<void> {
    project = (await getProject(project.id)) ?? project;
    glyphs.clear();
    for (const g of await listGlyphs(project.id)) glyphs.set(g.char, g);
    for (const c of GLYPH_SET) paint(c);
    updateSummary();
  }

  const onSaved = (e: Event): void => {
    const g = (e as CustomEvent<Glyph>).detail;
    if (g.projectId !== project.id) return;
    glyphs.set(g.char, g);
    paint(g.char);
    updateSummary();
  };
  window.addEventListener(GLYPH_SAVED, onSaved);
  // Thumbnails are drawn at the cell's size; repaint when the layout width changes (rotation).
  let lastWidth = 0;
  const resize = new ResizeObserver((entries) => {
    const w = entries[0]?.contentRect.width ?? 0;
    if (w && Math.abs(w - lastWidth) > 1) {
      lastWidth = w;
      for (const c of GLYPH_SET) paint(c);
    }
  });
  const content = h('div', { class: 'glyphs' }, summary, ...sections);
  resize.observe(content);
  const appearance = new MutationObserver(() => {
    for (const c of GLYPH_SET) paint(c);
  });
  appearance.observe(document.documentElement, { attributes: true, attributeFilter: ['data-appearance'] });
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  const onScheme = (): void => {
    for (const c of GLYPH_SET) paint(c);
  };
  scheme.addEventListener('change', onScheme);

  const more = barButton(icon('ellipsis', 24), 'Font actions', (btn) => {
    if (handle) showMenu(btn, [...procreateMenuItems(project), ...items(handle)]);
  });

  const previewBtn = barButton(icon('textformat', 24), 'Type Preview', () => void nav.push(previewPage(project)));

  const exportBtn = barButton(icon('share', 24), 'Export', () => void nav.push(exportPage(nav, project)));

  return {
    title: project.name,
    route: () => ({ kind: 'grid', projectId: project.id }),
    content,
    trailing: [exportBtn, previewBtn, more],
    onMount: (hd) => {
      handle = hd;
      void refresh();
    },
    onAppear: () => void refresh(),
    onDestroy: () => {
      window.removeEventListener(GLYPH_SAVED, onSaved);
      resize.disconnect();
      appearance.disconnect();
      scheme.removeEventListener('change', onScheme);
    },
  };
}
