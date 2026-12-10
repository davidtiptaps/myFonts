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
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"/>',
  duplicate: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.2"/><path d="M15.5 8.5V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7.5a2 2 0 002 2h2.5"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 002 2h6a2 2 0 002-2l1-12M9 7V4h6v3"/>',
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
