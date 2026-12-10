/**
 * Generates the myFonts app icons with a "Liquid Glass" look.
 *
 * The "Aa" mark from assets/icon-source.png is rebuilt as vector centerlines:
 * a thick dark stroke with a thin white inline running down its middle,
 * exactly like the source. Glass styling is layered on top:
 *   - frosted light tile with a soft vertical gradient and a top glow,
 *   - a bright rim along the top edge and a soft inner shadow at the bottom,
 *   - the mark as dark translucent glass with specular highlights on its
 *     upper edges and a soft drop shadow for depth.
 *
 * Run: node scripts/generate-icons.ts  (outputs to public/icons/)
 */
import { Resvg } from '@resvg/resvg-js';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

/** Stroke width of the mark and its white inline, in 1024-unit space. */
const STROKE = 92;
const INLINE = 12;

/**
 * Centerlines of the mark on a 1024 grid (measured from the source image,
 * scaled ~3.6x). Corners use quadratic curves of radius R for the rounded look.
 */
const R = 52;
const A_PATH = [
  // Left leg up, rounded top, right leg down.
  `M233 719 V${305 + R} Q233 305 ${233 + R} 305 H${467 - R} Q467 305 467 ${305 + R} V719`,
  // Crossbar closing the top counter.
  'M233 514 H467',
].join(' ');
const a_PATH = [
  // Top bar, right side down, bottom back to the left, up the bowl, mid bar.
  `M568 449 H${791 - R} Q791 449 791 ${449 + R} V719 H${568 + R / 2}`,
  `Q568 719 568 ${719 - R / 2} V${598 + R / 2} Q568 598 ${568 + R / 2} 598 H760`,
].join(' ');
const MARK = `${A_PATH} ${a_PATH}`;

/** Builds the icon SVG. `markScale` shrinks the mark for the maskable safe zone. */
function iconSvg(markScale: number): string {
  const t = 512 * (1 - markScale);
  const markTransform = `translate(${t} ${t}) scale(${markScale})`;
  const stroke = (w: number, extra = ''): string =>
    `<path d="${MARK}" fill="none" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${extra}/>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fbfbfd"/><stop offset="1" stop-color="#d3d4da"/>
    </linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0" r="0.75">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.9"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="rimTop" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="1"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="rimBottom" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0.6" stop-color="#000000" stop-opacity="0"/><stop offset="1" stop-color="#000000" stop-opacity="0.18"/>
    </linearGradient>
    <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#4a4a52"/><stop offset="0.5" stop-color="#16161a"/><stop offset="1" stop-color="#000000"/>
    </linearGradient>
    <filter id="soft" x="-10%" y="-10%" width="120%" height="130%"><feGaussianBlur stdDeviation="14"/></filter>
    <filter id="blur3"><feGaussianBlur stdDeviation="3"/></filter>
    <filter id="blur40"><feGaussianBlur stdDeviation="40"/></filter>
    <!-- Upper edge of every stroke: the stroke minus itself shifted down. -->
    <mask id="topEdge" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
      ${stroke(STROKE, 'stroke="#fff"')}
      <g transform="translate(0 12)">${stroke(STROKE + 2, 'stroke="#000"')}</g>
    </mask>
    <!-- Lower inner edge: the stroke minus itself shifted up. -->
    <mask id="bottomEdge" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024">
      ${stroke(STROKE, 'stroke="#fff"')}
      <g transform="translate(0 -10)">${stroke(STROKE + 2, 'stroke="#000"')}</g>
    </mask>
  </defs>

  <!-- Frosted tile -->
  <rect width="1024" height="1024" fill="url(#tile)"/>
  <ellipse cx="512" cy="40" rx="620" ry="380" fill="url(#glow)" filter="url(#blur40)"/>
  <rect width="1024" height="48" fill="url(#rimTop)" opacity="0.9"/>
  <rect width="1024" height="1024" fill="url(#rimBottom)"/>

  <g transform="${markTransform}">
    <!-- Depth: soft shadow under the glass mark -->
    <g transform="translate(0 22)" opacity="0.35" filter="url(#soft)">${stroke(STROKE, 'stroke="#000"')}</g>
    <!-- Dark translucent glass body -->
    ${stroke(STROKE, 'stroke="url(#glass)" stroke-opacity="0.94"')}
    <!-- Subtle inner shadow along the lower inner edges -->
    <rect width="1024" height="1024" fill="#000" opacity="0.55" mask="url(#bottomEdge)" filter="url(#blur3)"/>
    <!-- Specular highlights along the top edges -->
    <rect width="1024" height="1024" fill="#fff" opacity="0.75" mask="url(#topEdge)" filter="url(#blur3)"/>
    <!-- White inline from the original design, with a faint glow -->
    ${stroke(INLINE + 8, 'stroke="#fff" stroke-opacity="0.25" filter="url(#blur3)"')}
    ${stroke(INLINE, 'stroke="#fff"')}
  </g>
</svg>`;
}

function render(svg: string, size: number, file: string): void {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
  writeFileSync(join(OUT, file), png);
  console.log(`wrote ${file} (${size}px)`);
}

mkdirSync(OUT, { recursive: true });
const full = iconSvg(1);
// Maskable icons keep the mark inside the central 80% safe zone.
const maskable = iconSvg(0.78);
writeFileSync(join(OUT, 'icon.svg'), full);
render(full, 1024, 'icon-1024.png');
render(full, 180, 'apple-touch-icon.png');
render(full, 192, 'icon-192.png');
render(full, 512, 'icon-512.png');
render(maskable, 512, 'icon-maskable-512.png');
render(full, 32, 'favicon-32.png');
