// Entry point: apply appearance, ask for persistent storage, show the library.
import './ui/styles.css';
import { libraryPage } from './library/index.ts';
import { requestPersistence } from './storage/index.ts';
import { installViewportGuard } from './ui/viewport-guard.ts';
import { consumeResume } from './ui/resume.ts';
import { setRouteSource } from './ui/update-flow.ts';
import { startAutoSync } from './sync/auto.ts';
import { startUpdateWatcher } from './ui/update-banner.ts';
import { applyAppearance, loadAppearance, NavStack, watchSystemAppearance } from './ui/index.ts';

installViewportGuard();
applyAppearance(loadAppearance());
watchSystemAppearance();
void requestPersistence();

const root = document.querySelector<HTMLDivElement>('#app');
if (root) {
  const nav = new NavStack(root);
  setRouteSource(() => nav.routes());
  void nav.push(libraryPage(nav, consumeResume()), false);
  startUpdateWatcher();
  startAutoSync();
}

// iPad Safari ignores user-scalable=no, so also block its page-zoom gestures
// (pinch); double-tap zoom is off via touch-action: manipulation. The editor canvas does its own pinch/pan with Pointer Events.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
