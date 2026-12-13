// Draws the Procreate template sheet (PNG) with baseline / x-height / cap-height
// guides for a project's own metrics. Guides are pale blue and greys, all lighter
// than any sensible ink threshold, so they can stay visible when exporting from
// Procreate: only the black ink gets traced.

import type { Project } from '../library/model.ts';
import { CELL_PX, cellGeometry, cellOrigin, SHEET_CELLS, SHEET_H, SHEET_W } from './sheet.ts';

export function templateFileName(project: Pick<Project, 'name'>): string {
  return `${project.name.replace(/[^\w\- ]+/g, '').trim() || 'Font'} Procreate Template.png`;
}

export function drawTemplate(canvas: HTMLCanvasElement, project: Project): void {
  canvas.width = SHEET_W;
  canvas.height = SHEET_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is not available.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, SHEET_W, SHEET_H);
  const g = cellGeometry(project);
  const line = (x0: number, y: number, x1: number, color: string, w: number, dash: number[] = []): void => {
    ctx.strokeStyle = color;
    ctx.lineWidth = w;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
  };
  ctx.textBaseline = 'top';
  ctx.font = '600 26px -apple-system, Helvetica, Arial, sans-serif';
  SHEET_CELLS.forEach((ch, i) => {
    const o = cellOrigin(i);
    if (ch === null) {
      // Spare cell: shaded so it is clear nothing is read from it.
      ctx.fillStyle = '#f0f0f0';
      ctx.fillRect(o.x, o.y, CELL_PX, CELL_PX);
    } else {
      const at = (units: number): number => o.y + g.baseline - units * g.scale;
      line(o.x + 8, at(project.ascender), o.x + CELL_PX - 8, '#d9e3f7', 2, [10, 8]);
      line(o.x + 8, at(project.descender), o.x + CELL_PX - 8, '#d9e3f7', 2, [10, 8]);
      line(o.x + 8, at(project.capHeight), o.x + CELL_PX - 8, '#bfd3f5', 2);
      line(o.x + 8, at(project.xHeight), o.x + CELL_PX - 8, '#bfd3f5', 2);
      line(o.x + 8, at(0), o.x + CELL_PX - 8, '#8cb9ff', 3);
      ctx.fillStyle = '#c8c8c8';
      ctx.fillText(ch, o.x + 12, o.y + 8);
    }
  });
  // Cell borders.
  ctx.strokeStyle = '#dcdcdc';
  ctx.lineWidth = 2;
  ctx.setLineDash([]);
  for (let x = 0; x <= SHEET_W; x += CELL_PX) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, SHEET_H);
    ctx.stroke();
  }
  for (let y = 0; y <= SHEET_H; y += CELL_PX) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(SHEET_W, y);
    ctx.stroke();
  }
}

export function templateBlob(project: Project): Promise<Blob> {
  const canvas = document.createElement('canvas');
  drawTemplate(canvas, project);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the template image.'))), 'image/png'));
}
