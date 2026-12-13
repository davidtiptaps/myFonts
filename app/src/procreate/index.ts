// Procreate workflow entry points for the glyph grid's "…" menu.

import { deliverFile } from '../export/deliver.ts';
import type { Project } from '../library/model.ts';
import { showAlert, type MenuItem } from '../ui/overlay.ts';
import { importProcreateSheet } from './import-sheet.ts';
import { templateBlob, templateFileName } from './template.ts';

async function shareTemplate(project: Project): Promise<void> {
  const answer = await showAlert({
    title: 'Procreate Template',
    message:
      '1. Save the template to Photos (Save Image).\n2. In Procreate: Photos ▸ Import a photo. The canvas becomes the sheet.\n3. Add a new layer and draw each letter in black inside its cell. Keep the letters on the blue baseline.\n4. Share ▸ PNG (leave the guides on, they are ignored).\n5. Back here: Import Procreate Sheet.',
    buttons: [
      { label: 'Cancel', value: 'cancel', style: 'cancel' },
      { label: 'Share Template', value: 'share' },
    ],
  });
  if (answer.button !== 'share') return;
  await deliverFile(await templateBlob(project), templateFileName(project), 'image/png');
}

export function procreateMenuItems(project: Project): MenuItem[] {
  return [
    { label: 'Procreate Template', icon: 'photo', action: () => void shareTemplate(project) },
    { label: 'Import Procreate Sheet', icon: 'share', action: () => void importProcreateSheet(project) },
  ];
}
