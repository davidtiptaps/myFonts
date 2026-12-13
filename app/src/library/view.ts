// Library: grid of font projects. Create (+), open (tap), and per-project
// Rename / Duplicate / Delete via the "…" button or a long press.

import { recordDeletion } from '../sync/index.ts';
import { deleteProject, duplicateProject, listProjects, putProject } from '../storage/index.ts';
import { h } from '../ui/dom.ts';
import { icon } from '../ui/icons.ts';
import { glyphGridPage } from '../editor/grid.ts';
import { glyphEditorPage } from '../editor/page.ts';
import { exportPage } from '../export/page.ts';
import { kerningPage } from '../export/kerning.ts';
import { previewPage } from '../preview/view.ts';
import type { Route } from '../ui/resume.ts';
import { fieldRow, row, section } from '../ui/list.ts';
import { barButton, type NavStack, type PageHandle, type PageSpec } from '../ui/nav.ts';
import { confirmDestructive, presentSheet, promptText, showMenu, type MenuItem } from '../ui/overlay.ts';
import { openSettings } from '../ui/settings.ts';
import { procreateMenuItems } from '../procreate/index.ts';
import { importProcreateSheet } from '../procreate/import-sheet.ts';
import { pickFile } from '../layers/import.ts';
import { attachThumb } from './thumb.ts';
import { createProject, DEFAULT_UPM, drawnTotal, duplicateName, formatUpdated, GLYPH_SET, makeId, normalizeName, parseUpm, sortProjects, type Project } from './model.ts';

const LONG_PRESS_MS = 500;

export function libraryPage(nav: NavStack, resume: Route[] = []): PageSpec {
  const grid = h('div', { class: 'library-grid' });
  const content = h('div', { class: 'library' }, grid);
  let projects: Project[] = [];

  const refresh = async (): Promise<void> => {
    projects = sortProjects(await listProjects());
    if (projects.length === 0) {
      grid.replaceChildren(emptyState(() => newProject()));
      return;
    }
    grid.replaceChildren(...projects.map((p) => card(p)));
  };

  const names = (exceptId?: string): string[] => projects.filter((p) => p.id !== exceptId).map((p) => p.name);

  const open = (p: Project): void => {
    void nav.push(glyphGridPage(nav, p, (handle) => menuItems(p, handle)));
  };

  const menuItems = (p: Project, handle?: PageHandle): MenuItem[] => [
    ...(handle ? [] : procreateMenuItems(p, false)),
    { label: 'Rename', icon: 'pencil', action: () => void rename(p, handle) },
    { label: 'Duplicate', icon: 'duplicate', action: () => void duplicate(p) },
    {
      label: 'Delete',
      icon: 'trash',
      destructive: true,
      action: () => void remove(p, handle !== undefined),
    },
  ];

  const rename = async (p: Project, handle?: PageHandle): Promise<void> => {
    const entered = await promptText('Rename Font', p.name);
    if (entered === null) return;
    const name = normalizeName(entered);
    if (!name || name === p.name) return;
    p.name = name;
    p.updatedAt = Date.now();
    await putProject(p);
    handle?.setTitle(name);
    await refresh();
  };

  const duplicate = async (p: Project): Promise<void> => {
    const now = Date.now();
    const copy: Project = { ...p, id: makeId(), name: duplicateName(p.name, names()), createdAt: now, updatedAt: now };
    await duplicateProject(p.id, copy);
    await refresh();
  };

  const remove = async (p: Project, fromProjectPage: boolean): Promise<void> => {
    const ok = await confirmDestructive(`Delete “${p.name}”?`, 'This font and all of its glyphs will be deleted from this iPad and, when synced, from the laptop (which keeps its last 5 backups).', 'Delete');
    if (!ok) return;
    await recordDeletion(p.id); // first, so a sync that is already running cannot bring it back
    await deleteProject(p.id);
    if (fromProjectPage) await nav.pop();
    await refresh();
  };

  /** Toolbar Procreate button: share the template for a font (font picker unless only one). Sheets are imported from the + New Font dialog. */
  const procreateMenu = (anchor: HTMLElement): void => {
    if (projects.length === 0) return void newProject();
    const run = (p: Project): void => void procreateMenuItems(p, false)[0]?.action();
    if (projects.length === 1 && projects[0]) return run(projects[0]);
    showMenu(anchor, projects.map((p) => ({ label: p.name, icon: 'photo', action: () => run(p) })));
  };

  const newProject = (): void => {
    const nameInput = h('input', { attrs: { type: 'text', placeholder: 'My Font', autocapitalize: 'words', autocomplete: 'off', enterkeyhint: 'next', autofocus: '' } });
    const styleInput = h('input', { attrs: { type: 'text', placeholder: 'Regular', autocapitalize: 'words', autocomplete: 'off', enterkeyhint: 'next' } });
    const upmInput = h('input', { attrs: { type: 'text', inputmode: 'numeric', value: String(DEFAULT_UPM), enterkeyhint: 'done' } });
    // Procreate sheet: the picker opens straight from the tap (iOS gesture rule); the file is
    // kept and traced into the new font after Create.
    let sheetFile: File | null = null;
    const sheetBtn = row({
      label: 'Import Procreate Sheet…',
      detail: 'None',
      accessory: 'chevron',
      onClick: () => {
        const picking = pickFile('image/png,image/jpeg,image/*');
        void picking.then((f) => {
          if (!f) return;
          sheetFile = f;
          const d = sheetBtn.querySelector('.row-detail');
          if (d) d.textContent = f.name;
        });
      },
    });
    const form = h(
      'div',
      { class: 'grouped' },
      section([fieldRow('Name', nameInput), fieldRow('Style', styleInput)], 'Font'),
      section([sheetBtn], 'Procreate', 'Optional. Pick your exported sheet PNG; after Create you see the import preview and the glyphs go into this new font.'),
      section([fieldRow('Units per em', upmInput)], 'Metrics', '1000 suits most fonts. Use 2048 to match many TrueType fonts. Allowed: 16 to 16384.'),
    );
    const sheet = presentSheet({
      title: 'New Font',
      content: form,
      doneLabel: 'Create',
      onDone: async () => {
        const upm = parseUpm(upmInput.value);
        if (upm === null) return false;
        const project = createProject({ name: nameInput.value, style: styleInput.value, unitsPerEm: upm }, makeId(), Date.now(), names());
        await putProject(project);
        await refresh();
        const created = projects.find((x) => x.id === project.id);
        if (created) open(created);
        if (sheetFile) {
          const file = sheetFile;
          window.setTimeout(() => void importProcreateSheet(project, file), 350);
        }
        return true;
      },
    });
    upmInput.addEventListener('input', () => {
      const valid = parseUpm(upmInput.value) !== null;
      upmInput.classList.toggle('invalid', !valid);
      sheet.setDoneEnabled(valid);
    });
  };

  /** One project tile. Tap opens; "…" or long press shows the menu. */
  const card = (p: Project): HTMLElement => {
    const more = h('button', { class: 'card-more', attrs: { 'aria-label': `Actions for ${p.name}` } }, icon('ellipsis', 24));
    more.addEventListener('click', (e) => {
      e.stopPropagation();
      showMenu(more, menuItems(p));
    });
    const sample = h('span', { class: 'card-sample', text: 'Aa' });
    const preview = h('div', { class: 'card-preview' }, sample, more);
    attachThumb(preview, sample, p);
    const el = h(
      'div',
      { class: 'card', attrs: { role: 'button', tabindex: '0', 'aria-label': `Open ${p.name}` } },
      preview,
      h('div', { class: 'card-name', text: p.name }),
      h('div', { class: 'card-detail', text: `${p.style} · ${drawnTotal(p)} of ${GLYPH_SET.length} glyphs` }),
      h('div', { class: 'card-detail', text: formatUpdated(p.updatedAt, Date.now()) }),
    );
    // Long press: a held touch/pen that does not move opens the menu at the press point.
    let timer = 0;
    let longPressed = false;
    el.addEventListener('pointerdown', (e) => {
      longPressed = false;
      const { clientX: x, clientY: y } = e;
      timer = window.setTimeout(() => {
        longPressed = true;
        showMenu({ x, y }, menuItems(p));
      }, LONG_PRESS_MS);
    });
    const cancelPress = (): void => window.clearTimeout(timer);
    el.addEventListener('pointerup', cancelPress);
    el.addEventListener('pointercancel', cancelPress);
    el.addEventListener('pointerleave', cancelPress);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('click', () => {
      if (!longPressed) open(p);
    });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open(p);
      }
    });
    return el;
  };

  const procreateBtn: HTMLElement = barButton('Export Template', 'Export Template', () => procreateMenu(procreateBtn));
  /** Re-opens the screens that were showing before an app update (no animation). */
  const restore = async (): Promise<void> => {
    const first = resume[0];
    const p = first && projects.find((x) => x.id === first.projectId);
    if (!first || !p) return;
    await nav.push(glyphGridPage(nav, p, (handle) => menuItems(p, handle)), false);
    for (const r of resume.slice(1)) {
      if (r.projectId !== p.id) break;
      const page = r.kind === 'editor' ? glyphEditorPage(p, r.index ?? 0) : r.kind === 'preview' ? previewPage(p) : r.kind === 'export' ? exportPage(nav, p) : r.kind === 'kerning' ? kerningPage(p) : null;
      if (!page) break;
      await nav.push(page, false);
      if (r.scroll) nav.scrollTopPageTo(r.scroll);
    }
    if (first.scroll && nav.depth === 2) nav.scrollTopPageTo(first.scroll);
  };

  void refresh().then(() => restore());
  return {
    title: 'Fonts',
    content,
    trailing: [procreateBtn, barButton(icon('gear', 24), 'Settings', () => openSettings()), barButton(icon('plus', 26), 'New Font', () => newProject())],
    onAppear: () => void refresh(),
  };
}

function emptyState(onCreate: () => void): HTMLElement {
  return h(
    'div',
    { class: 'empty' },
    h('div', { class: 'empty-icon' }, icon('textformat', 56)),
    h('div', { class: 'empty-title', text: 'No Fonts' }),
    h('div', { class: 'empty-message', text: 'Create a font, then draw each letter with Apple Pencil.' }),
    h('button', { class: 'pill-btn', text: 'New Font', on: { click: onCreate } }),
  );
}
