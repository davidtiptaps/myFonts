// Settings sheet: Appearance, storage status, About.

import { isPersisted } from '../storage/index.ts';
import { APPEARANCES, loadAppearance, saveAppearance, type Appearance } from './appearance.ts';
import { h } from './dom.ts';
import { row, section } from './list.ts';
import { presentSheet } from './overlay.ts';

const LABELS: Record<Appearance, string> = { system: 'System', light: 'Light', dark: 'Dark' };

export function openSettings(): void {
  const appearanceGroup = h('div');
  const renderAppearance = (): void => {
    const current = loadAppearance();
    appearanceGroup.replaceChildren(
      section(
        APPEARANCES.map((a) =>
          row({
            label: LABELS[a],
            accessory: a === current ? 'check' : 'none',
            onClick: () => {
              saveAppearance(a);
              renderAppearance();
            },
          }),
        ),
        'Appearance',
        'System follows the iPad’s Light or Dark setting.',
      ),
    );
  };
  renderAppearance();

  const storageRow = row({ label: 'Persistent storage', detail: '…' });
  void isPersisted().then((p) => {
    const detail = storageRow.querySelector('.row-detail');
    if (detail) detail.textContent = p ? 'On' : 'Not granted';
  });

  const content = h(
    'div',
    { class: 'grouped' },
    appearanceGroup,
    section([storageRow], 'Storage', 'Fonts are saved on this iPad. Backups and sync arrive in a later update.'),
    section([row({ label: 'Version', detail: __APP_VERSION__ })], 'About'),
  );
  presentSheet({ title: 'Settings', content });
}
