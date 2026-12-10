// Inset grouped table view pieces (Settings-style lists).

import { h, type Child } from './dom.ts';
import { icon } from './icons.ts';

export interface RowSpec {
  label: string;
  detail?: string;
  accessory?: 'chevron' | 'check' | 'none';
  destructive?: boolean;
  onClick?: () => void;
}

export function section(rows: HTMLElement[], header?: string, footer?: string): HTMLElement {
  return h(
    'div',
    { class: 'group' },
    header ? h('div', { class: 'group-header', text: header }) : null,
    h('div', { class: 'group-body' }, ...rows),
    footer ? h('div', { class: 'group-footer', text: footer }) : null,
  );
}

export function row(spec: RowSpec): HTMLElement {
  const children: Child[] = [
    h('span', { class: 'row-label', text: spec.label }),
    spec.detail !== undefined ? h('span', { class: 'row-detail', text: spec.detail }) : null,
    spec.accessory === 'chevron' ? h('span', { class: 'row-accessory dim' }, icon('chevronRight', 16)) : null,
    spec.accessory === 'check' ? h('span', { class: 'row-accessory' }, icon('check', 20)) : null,
  ];
  const cls = `row${spec.destructive ? ' destructive' : ''}`;
  if (!spec.onClick) return h('div', { class: cls }, ...children);
  const onClick = spec.onClick;
  return h('button', { class: `${cls} tappable`, on: { click: () => onClick() } }, ...children);
}

/** Row with a label on the left and an input filling the rest. */
export function fieldRow(label: string, input: HTMLInputElement): HTMLElement {
  input.classList.add('row-input');
  return h('label', { class: 'row' }, h('span', { class: 'row-label fixed' }, label), input);
}
