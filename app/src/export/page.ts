// Export page: font information, kerning, and the three exports (TTF, OTF, backup JSON).

import type { Glyph } from '../editor/types.ts';
import { exportShapes } from '../layers/model.ts';
import type { FontMeta, Project } from '../library/model.ts';
import { getProject, listGlyphs, listImages, putProject } from '../storage/index.ts';
import { h } from '../ui/dom.ts';
import { fieldRow, row, section } from '../ui/list.ts';
import type { NavStack, PageSpec } from '../ui/nav.ts';
import { showAlert } from '../ui/overlay.ts';
import { backupFileName, blobToBase64, makeBackup } from './backup.ts';
import { buildFont, collectGlyphs, exportFileName, type FontFormat } from './build.ts';
import { deliverFile } from './deliver.ts';
import { kerningPage } from './kerning.ts';

const FIELDS: { key: keyof FontMeta; label: string; placeholder: string }[] = [
  { key: 'version', label: 'Version', placeholder: '1.000' },
  { key: 'copyright', label: 'Copyright', placeholder: '© 2026 Your Name' },
  { key: 'designer', label: 'Designer', placeholder: 'Your name' },
  { key: 'designerUrl', label: 'Designer URL', placeholder: 'https://' },
  { key: 'manufacturer', label: 'Manufacturer', placeholder: 'Optional' },
  { key: 'description', label: 'Description', placeholder: 'Optional' },
  { key: 'license', label: 'License', placeholder: 'e.g. SIL Open Font License 1.1' },
  { key: 'licenseUrl', label: 'License URL', placeholder: 'https://' },
];

const hasInk = (g: Glyph): boolean => {
  const s = exportShapes(g);
  return s.contours.length + s.strokes.length > 0;
};

async function alertText(title: string, message: string): Promise<void> {
  await showAlert({ title, message, buttons: [{ label: 'OK', value: 'ok', style: 'cancel' }] });
}

export function exportPage(nav: NavStack, project: Project): PageSpec {
  let saveTimer = 0;
  const save = (): void => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      project.updatedAt = Date.now();
      void putProject(project);
    }, 400);
  };

  const inputs = FIELDS.map((f) => {
    const input = h('input', { attrs: { type: 'text', placeholder: f.placeholder, autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'done' } });
    input.value = project.meta?.[f.key] ?? '';
    input.addEventListener('input', () => {
      const meta: FontMeta = { ...(project.meta ?? {}) };
      const v = input.value.trim();
      if (v) meta[f.key] = input.value;
      else delete meta[f.key];
      project.meta = meta;
      save();
    });
    return fieldRow(f.label, input);
  });

  const summary = h('div', { class: 'group-footer', text: '' });
  const kernRow = row({ label: 'Kerning Pairs', detail: '', accessory: 'chevron', onClick: () => void nav.push(kerningPage(project)) });
  const setKernDetail = (): void => {
    const d = kernRow.querySelector('.row-detail');
    if (d) d.textContent = String(project.kerning?.length ?? 0);
  };

  let busy = false;
  const run = async (what: () => Promise<void>): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      await what();
    } catch (err) {
      await alertText('Couldn’t Export', err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      busy = false;
    }
  };

  const exportFont = (format: FontFormat): Promise<void> =>
    run(async () => {
      window.clearTimeout(saveTimer);
      await putProject(project);
      const glyphs = await listGlyphs(project.id);
      const bytes = buildFont(project, glyphs, format);
      await deliverFile(new Uint8Array(bytes), exportFileName(project, format), format === 'ttf' ? 'font/ttf' : 'font/otf');
    });

  const exportBackup = (): Promise<void> =>
    run(async () => {
      const [glyphs, images] = await Promise.all([listGlyphs(project.id), listImages(project.id)]);
      const encoded = await Promise.all(images.map(async (i) => ({ id: i.id, type: i.blob.type, data: await blobToBase64(i.blob) })));
      const backup = makeBackup(project, glyphs, encoded, __APP_VERSION__);
      await deliverFile(JSON.stringify(backup), backupFileName(project.name), 'application/json');
    });

  const refresh = async (): Promise<void> => {
    const fresh = await getProject(project.id);
    if (fresh) project.kerning = fresh.kerning ?? [];
    setKernDetail();
    const glyphs = await listGlyphs(project.id);
    const n = collectGlyphs(project, glyphs.filter(hasInk)).length - 1;
    summary.textContent = n > 0 ? `${n} glyph${n === 1 ? '' : 's'} with outlines will be included. Empty glyphs are skipped.` : 'Draw at least one glyph to export a font.';
  };

  const content = h(
    'div',
    { class: 'grouped' },
    section(inputs, 'Font Information', 'Written into the font’s name table. The font name and style come from the font’s title and style.'),
    section([kernRow], 'Spacing'),
    section(
      [
        row({ label: 'Export TrueType (.ttf)', accessory: 'none', onClick: () => void exportFont('ttf') }),
        row({ label: 'Export OpenType (.otf)', accessory: 'none', onClick: () => void exportFont('otf') }),
      ],
      'Export Font',
    ),
    summary,
    section([row({ label: 'Export Backup (.json)', accessory: 'none', onClick: () => void exportBackup() })], 'Backup', 'A backup holds the editable drawings, layers, kerning and reference images of this font.'),
  );

  return { title: 'Export', content, onMount: () => void refresh(), onAppear: () => void refresh() };
}
