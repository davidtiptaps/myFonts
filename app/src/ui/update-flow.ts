// Update flow shared by the background banner and Settings > Check for Updates:
// save open work, remember the current screens, show the spinner, install and reload.

import { applyUpdate, type VersionInfo } from '../sync/index.ts';
import { showAlert, showProgress } from './overlay.ts';
import { clearResume, flushAll, saveResume, type Route } from './resume.ts';

/** Set by main.ts: describes the screens currently open. */
let currentRoutes: () => Route[] = () => [];
export function setRouteSource(fn: () => Route[]): void {
  currentRoutes = fn;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong.');

/** Runs the update with progress; on success the page reloads (this never resolves). */
export async function performUpdate(latest: VersionInfo): Promise<void> {
  const progress = showProgress('Updating to ' + latest.version, 'Saving your work…');
  try {
    await flushAll();
    saveResume(currentRoutes());
    await applyUpdate((label) => progress.setStep(label));
  } catch (e) {
    clearResume();
    await progress.close();
    await showAlert({ title: 'Update Failed', message: errText(e), buttons: [{ label: 'OK', value: 'ok', style: 'cancel' }] });
  }
}
