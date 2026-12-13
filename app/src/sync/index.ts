// Module: sync. PIN handling, planning and the HTTPS client (server comes in deliverable 9).
export { isValidPin, getSessionPin } from './pin.ts';
export { planSync } from './plan.ts';
export * from './client.ts';
export { applyUpdate, compareVersions, fetchLatestVersion, isNewer, type VersionInfo } from './update.ts';
export { defaultDeviceName, getDeviceId, getDeviceName, makeDeviceId, setDeviceName } from './device.ts';
export { recordDeletion } from './deleted.ts';
