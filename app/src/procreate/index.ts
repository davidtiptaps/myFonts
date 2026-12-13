// Procreate workflow entry points for the glyph grid's "…" menu.

import { deliverFile } from '../export/deliver.ts';
import type { Project } from '../library/model.ts';
import { showAlert, type MenuItem } from '../ui/overlay.ts';
import { startSheetImport } from './import-sheet.ts';
import { templateBlob, templateFileName } from './template.ts';

async function shareTemplate(project: Project): Promise<void> {
  const answer = await showAlert({
    title: 'Procreate Template',
    message:
      'The sheet has one box per letter. In every box:\n• Thick blue line = BASELINE. Letters stand on it.\n• Shaded band = small letters (up to x-height). Capitals and numbers go up to Cap height; g j p q y tails hang down to Descender.\n• The small letter in the top-right corner says which letter the box is for.\n\nSteps:\n1. Save the template to Photos (Save Image).\n2. In Procreate: Photos ▸ Import a photo. The canvas becomes the sheet.\n3. Add a new layer and draw each letter in black inside its box.\n4. Share ▸ PNG (leave the guides on, they are ignored).\n5. Back here: Import Procreate Sheet.',
    buttons: [
      { label: 'Cancel', value: 'cancel', style: 'cancel' },
      { label: 'Share Template', value: 'share' },
    ],
  });
  if (answer.button !== 'share') return;
  await deliverFile(await templateBlob(project), templateFileName(project), 'image/png');
}

export function procreateMenuItems(project: Project, withImport = true): MenuItem[] {
  const items: MenuItem[] = [
    { label: 'Procreate Template', icon: 'photo', action: () => void shareTemplate(project) },
    ...(withImport ? [<MenuItem>{ label: 'Import Procreate Sheet', icon: 'share', immediate: true, action: () => startSheetImport(async () => project) }] : []),
  ];
  return items;
}
