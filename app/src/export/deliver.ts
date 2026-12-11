// Hand a finished file to the user: the share sheet where it supports files
// (Save to Files, AirDrop, …), otherwise a normal download.

import { h } from '../ui/dom.ts';

export type DeliverResult = 'shared' | 'downloaded' | 'cancelled';

export async function deliverFile(data: BlobPart, name: string, type: string): Promise<DeliverResult> {
  const blob = new Blob([data], { type });
  const file = new File([blob], name, { type });
  if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
    try {
      // No title/text: iOS would add them to the share as an extra .txt file.
      await navigator.share({ files: [file] });
      return 'shared';
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled';
      // Other failures (e.g. the tap's activation expired during a long build): download instead.
    }
  }
  const url = URL.createObjectURL(blob);
  const a = h('a', { attrs: { href: url, download: name } });
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'downloaded';
}
