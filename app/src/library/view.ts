// Library: grid of font projects. Create (+), open (tap), and per-project
// Rename / Duplicate / Delete via the "…" button or a long press.

import { deleteProject, duplicateProject, listProjects, putProject } from '../storage/index.ts';
import { h } from '../ui/dom.ts';
import { icon } from '../ui/icons.ts';
import { fieldRow, row, section } from '../ui/list.ts';
import { barButton, type NavStack, type PageHandle, type PageSpec } from '../ui/nav.ts';
import { confirmDestructive, presentSheet, promptText, showMenu, type MenuItem } from '../ui/overlay.ts';
import { openSettings } from '../ui/settings.ts';
import { createProject, DEFAULT_UPM, duplicateName, formatUpdated, GLYPH_SET, makeId, normalizeName, parseUpm, sortProjects, type Project } from './model.ts';

const LONG_PRESS_MS = 500;

export function libraryPage(nav: NavStack): PageSpec {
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
    void nav.push(projectPage(p, (handle) => menuItems(p, handle)));
  };

  const menuItems = (p: Project, handle?: PageHandle): MenuItem[] => [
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
    const ok = await confirmDestructive(`Delete “${p.name}”?`, 'This font and all of its glyphs will be deleted from this iPad. This can’t be undone.', 'Delete');
    if (!ok) return;
    await deleteProject(p.id);
    if (fromProjectPage) await nav.pop();
    await refresh();
  };

  const newProject = (): void => {
    const nameInput = h('input', { attrs: { type: 'text', placeholder: 'My Font', autocapitalize: 'words', autocomplete: 'off', enterkeyhint: 'next', autofocus: '' } });
    const styleInput = h('input', { attrs: { type: 'text', placeholder: 'Regular', autocapitalize: 'words', autocomplete: 'off', enterkeyhint: 'next' } });
    const upmInput = h('input', { attrs: { type: 'text', inputmode: 'numeric', value: String(DEFAULT_UPM), enterkeyhint: 'done' } });
    const form = h(
      'div',
      { class: 'grouped' },
      section([fieldRow('Name', nameInput), fieldRow('Style', styleInput)], 'Font'),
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
    const el = h(
      'div',
      { class: 'card', attrs: { role: 'button', tabindex: '0', 'aria-label': `Open ${p.name}` } },
      h('div', { class: 'card-preview' }, h('span', { class: 'card-sample', text: 'Aa' }), more),
      h('div', { class: 'card-name', text: p.name }),
      h('div', { class: 'card-detail', text: `${p.style} · ${p.glyphCount} of ${GLYPH_SET.length} glyphs` }),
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

  void refresh();
  return {
    title: 'Fonts',
    content,
    trailing: [barButton(icon('gear', 24), 'Settings', () => openSettings()), barButton(icon('plus', 26), 'New Font', () => newProject())],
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

/**
 * Project page. The glyph grid and editor replace this body in deliverable 4;
 * for now it shows the project's settings so the navigation flow is complete.
 */
function projectPage(p: Project, items: (handle: PageHandle) => MenuItem[]): PageSpec {
  let handle: PageHandle | undefined;
  const more = barButton(icon('ellipsis', 24), 'Font actions', (btn) => {
    if (handle) showMenu(btn, items(handle));
  });
  const content = h(
    'div',
    { class: 'grouped' },
    section(
      [
        row({ label: 'Style', detail: p.style }),
        row({ label: 'Units per em', detail: String(p.unitsPerEm) }),
        row({ label: 'Ascender', detail: String(p.ascender) }),
        row({ label: 'Descender', detail: String(p.descender) }),
        row({ label: 'Glyphs', detail: `${p.glyphCount} of ${GLYPH_SET.length}` }),
      ],
      'Font',
      'Glyph drawing is coming in the next update.',
    ),
  );
  return {
    title: p.name,
    content,
    trailing: [more],
    onMount: (mounted) => {
      handle = mounted;
    },
  };
}
