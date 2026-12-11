// SF Symbols-style line icons as inline SVG (24×24 grid, 1.8 stroke, round caps).
// They use currentColor, so they follow the label color in light and dark mode.

/**
 * Gear outline ("gearshape"): `teeth` teeth around (12,12). The circle is split
 * into 2·teeth equal arcs alternating between outer radius (tooth) and inner
 * radius (gap). Each arc contributes two points inset by 15% of the arc so
 * tooth tops and gap floors are flat and the flanks are slightly slanted.
 */
function gearPath(teeth = 8, outer = 9.6, inner = 7.4): string {
  const step = (Math.PI * 2) / (teeth * 2);
  const inset = step * 0.15;
  const pts: string[] = [];
  for (let i = 0; i < teeth * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    for (const a of [i * step + inset, (i + 1) * step - inset]) {
      pts.push(`${(12 + r * Math.cos(a)).toFixed(2)} ${(12 + r * Math.sin(a)).toFixed(2)}`);
    }
  }
  return `<path d="M${pts.join('L')}Z"/><circle cx="12" cy="12" r="3"/>`;
}

const dot = (cx: number): string => `<circle cx="${cx}" cy="12" r="1.15" fill="currentColor" stroke="none"/>`;

const PATHS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  gear: gearPath(),
  chevronLeft: '<path d="M15 4l-8 8 8 8"/>',
  chevronRight: '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  xmark: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  ellipsis: `<circle cx="12" cy="12" r="9.5"/>${dot(7.8)}${dot(12)}${dot(16.2)}`,
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"/>',
  duplicate: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.2"/><path d="M15.5 8.5V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7.5a2 2 0 002 2h2.5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3"/>',
  cursor: '<path d="M6 3.5l12 7.2-5.3 1.4 3.1 6-2.4 1.3-3.1-6L6 17.3z"/>',
  penTool: '<path d="M12 3l5.5 9.5L14 20h-4l-3.5-7.5zM12 3v7.5"/><circle cx="12" cy="12" r="1.5"/><path d="M9 20h6"/>',
  brush: '<path d="M20 4c-3.5 2-8 6.5-10 10l2 2c3.5-2 8-6.5 10-10z" transform="translate(-1 0)"/><path d="M8.5 14.5c-2.2 0-3.5 1.6-3.5 3.5 0 .9-.6 1.6-1.5 2 3.6.9 7-.3 7-3.5z"/>',
  monoline: '<path d="M3.5 17c2.5-6 4.5-9 6-9 2.5 0 .5 8 3 8 1.7 0 3-3.5 4.2-6.2.6-1.4 1.6-2.3 3.8-2.3"/>',
  eraser: '<path d="M8.5 19.5h11M4.6 14.4l8.7-8.8a2 2 0 012.8 0l3.3 3.3a2 2 0 010 2.8l-6 6H9l-4.4-4.4a1 1 0 010-1.4z"/><path d="M9 8.4l7.2 7.2"/>',
  nodes: '<rect x="3.5" y="14.5" width="6" height="6" rx="1"/><circle cx="17" cy="7" r="3"/><path d="M9.5 17.5C14 17.5 14 10 14.3 8.5M17 4V3"/>',
  move: '<path d="M12 3v18M3 12h18M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>',
  photo: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.6"/><path d="M3.5 17l5-4.5 3.5 3 3-2.5 5.5 4.5"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>',
  redo: '<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/>',
  checkCircle: '<circle cx="12" cy="12" r="9.5"/><path d="M7.5 12.3l3 3 6-6.3"/>',
  layers: '<path d="M12 4l9 4.5-9 4.5-9-4.5z"/><path d="M3 12.5l9 4.5 9-4.5M3 16.5l9 4.5 9-4.5"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeSlash: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><path d="M4 4l16 16"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V8a4 4 0 018 0v2.5"/>',
  lockOpen: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V8a4 4 0 017.6-1.7"/>',
  share: '<path d="M12 15V3.5M8 7l4-3.5L16 7M7.5 10.5H6a1.5 1.5 0 00-1.5 1.5v7A1.5 1.5 0 006 20.5h12a1.5 1.5 0 001.5-1.5v-7a1.5 1.5 0 00-1.5-1.5h-1.5"/>',
  grip: '<path d="M5 8h14M5 12h14M5 16h14"/>',
  doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  textformat: '<path d="M3 19L8.5 5 14 19M5.2 14h6.6M15.5 11.5c.6-1 1.6-1.5 2.8-1.5 1.8 0 2.7 1 2.7 2.8V19M21 15.3c-.6-.3-1.4-.4-2.3-.4-2 0-3.2.8-3.2 2.2 0 1.2.9 2 2.3 2 1.5 0 3.2-1 3.2-3.8"/>',
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, size = 22): SVGSVGElement {
  const tpl = document.createElement('template');
  tpl.innerHTML =
    `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
  return tpl.content.firstElementChild as SVGSVGElement;
}
