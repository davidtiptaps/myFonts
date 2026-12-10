// Getting reference images into a glyph: image files (PNG, JPG, SVG and
// anything else Safari decodes) and single PDF pages rendered with pdf.js.
// pdf.js is loaded on demand so it costs nothing until a PDF is opened.

import { h } from '../ui/dom.ts';
import { presentSheet } from '../ui/overlay.ts';

/** Long side, in pixels, that raster references are stored at (keeps IndexedDB small). */
const MAX_IMAGE_PX = 2048;

export interface PreparedImage {
  blob: Blob;
  /** Pixel size (for SVG: its intrinsic size, or 1000×1000 when it has none). */
  width: number;
  height: number;
}

/** Open the system picker (Photos, Camera, Files on iPad). Resolves null when cancelled. */
export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h('input', { attrs: { type: 'file', accept }, class: 'visually-hidden' });
    document.body.append(input);
    let settled = false;
    const finish = (f: File | null): void => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(f);
    };
    input.addEventListener('change', () => finish(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => finish(null));
    input.click();
  });
}

export function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '') || 'Image';
}

export function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      // Keep the object URL alive while the image is in use (SVG needs it to re-rasterize).
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('This image could not be opened.'));
    };
    img.src = url;
  });
}

/** Decode an image file; raster images larger than MAX_IMAGE_PX are downscaled. SVG stays vector. */
export async function prepareImage(file: Blob): Promise<PreparedImage> {
  const img = await loadImage(file);
  const isSvg = file.type === 'image/svg+xml';
  const w = img.naturalWidth || 1000;
  const hgt = img.naturalHeight || 1000;
  URL.revokeObjectURL(img.src);
  const k = MAX_IMAGE_PX / Math.max(w, hgt);
  if (isSvg || k >= 1) return { blob: file, width: w, height: hgt };
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(hgt * k);
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, type, 0.9));
  if (!blob) throw new Error('This image could not be resized.');
  return { blob, width: canvas.width, height: canvas.height };
}

type PdfModule = typeof import('pdfjs-dist');

let pdfModule: Promise<PdfModule> | null = null;
function loadPdfJs(): Promise<PdfModule> {
  pdfModule ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = (worker as { default: string }).default;
    return pdfjs;
  });
  return pdfModule;
}

/** Render one PDF page to a PNG whose long side is `longSide` px, on white. */
async function renderPage(doc: import('pdfjs-dist').PDFDocumentProxy, pageNumber: number, longSide: number): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: longSide / Math.max(base.width, base.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  await page.render({ canvas, viewport, background: '#ffffff' }).promise;
  return canvas;
}

/**
 * Sheet listing the PDF's pages as thumbnails; tapping one renders it at
 * MAX_IMAGE_PX and hands back a PNG. Thumbnails render one at a time so a long
 * document doesn't stall the iPad.
 */
export async function pickPdfPage(file: File, onPick: (img: PreparedImage, pageNumber: number) => void): Promise<void> {
  const pdfjs = await loadPdfJs();
  // Destroying the loading task frees the worker and the document.
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const grid = h('div', { class: 'pdf-pages' });
  const status = h('div', { class: 'group-footer', text: `${doc.numPages} page${doc.numPages === 1 ? '' : 's'}. Tap a page to use it as a reference.` });
  let closed = false;
  const sheet = presentSheet({
    title: baseName(file.name),
    content: h('div', { class: 'grouped' }, status, grid),
    onCancel: () => {
      closed = true;
      void task.destroy();
    },
  });
  const choose = async (n: number): Promise<void> => {
    status.textContent = `Preparing page ${n}…`;
    const canvas = await renderPage(doc, n, MAX_IMAGE_PX);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    closed = true;
    await sheet.close();
    void task.destroy();
    if (blob) onPick({ blob, width: canvas.width, height: canvas.height }, n);
  };
  const slots: HTMLElement[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const slot = h('button', { class: 'pdf-page', attrs: { 'aria-label': `Page ${n}` }, on: { click: () => void choose(n) } }, h('span', { class: 'pdf-page-num', text: String(n) }));
    slots.push(slot);
    grid.append(slot);
  }
  for (let n = 1; n <= doc.numPages && !closed; n++) {
    try {
      const thumb = await renderPage(doc, n, 260);
      thumb.className = 'pdf-thumb';
      slots[n - 1]?.prepend(thumb);
    } catch {
      // A page that fails to render can still be chosen; it will show its number only.
    }
  }
}
