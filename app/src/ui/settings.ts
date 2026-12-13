// Settings sheet: Appearance, Backup, Sync, Storage, About.

import { exportLibraryBackup, getLastBackup, restoreFromText } from '../export/library.ts';
import { pickFile } from '../layers/import.ts';
import { fetchLatestVersion, isNewer, getLastSync, getPinRecord, getServerUrl, changePin, isValidPin, removePin, setPin, setServerUrl, syncNow, listServerBackups, restoreServerBackup, SyncAuthError, unlockWithPin, restoreSavedPin, getSessionPin, getDeviceName, setDeviceName } from '../sync/index.ts';
import { isPersisted, storageEstimate } from '../storage/index.ts';
import { APPEARANCES, loadAppearance, saveAppearance, type Appearance } from './appearance.ts';
import { h } from './dom.ts';
import { row, section } from './list.ts';
import { performUpdate } from './update-flow.ts';
import { confirmDestructive, presentSheet, promptText, showAlert, showProgress } from './overlay.ts';

const LABELS: Record<Appearance, string> = { system: 'System', light: 'Light', dark: 'Dark' };

const note = (title: string, message: string): Promise<unknown> => showAlert({ title, message, buttons: [{ label: 'OK', value: 'ok', style: 'cancel' }] });
const when = (t: number | undefined): string => (t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Never');
const mb = (n: number): string => `${(n / 1_048_576).toFixed(n > 10_485_760 ? 0 : 1)} MB`;
const errText = (e: unknown): string => (e instanceof Error ? e.message : 'Something went wrong.');

/** Ask for the 4-digit PIN once per session; true when the session is unlocked. */
async function ensurePin(): Promise<boolean> {
  if (getSessionPin() || (await restoreSavedPin())) return true;
  if (!(await getPinRecord())) {
    await note('Set a PIN First', 'Choose a 4-digit PIN under Sync before syncing.');
    return false;
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const pin = await promptText('Enter PIN', '', 'Unlock', attempt ? 'That PIN didn’t match. Try again.' : 'Enter your 4-digit sync PIN.');
    if (pin === null) return false;
    if (await unlockWithPin(pin.trim())) return true;
  }
  return false;
}

/** Settings > About > Check for Updates. */
async function checkForUpdates(): Promise<void> {
  let latest;
  const checking = showProgress('Checking for Updates', 'Contacting the server…');
  try {
    latest = await fetchLatestVersion();
  } catch (e) {
    await checking.close();
    await note('Couldn’t Check for Updates', errText(e));
    return;
  }
  await checking.close();
  try {
    if (!isNewer(latest.version, __APP_VERSION__)) {
      await note('You’re Up to Date', `myFonts ${__APP_VERSION__} is the latest version.`);
      return;
    }
    const choice = await showAlert({
      title: `Version ${latest.version} Available`,
      message: `${latest.notes ? latest.notes + '\n\n' : ''}You have ${__APP_VERSION__}. Your fonts are not affected.`,
      buttons: [{ label: 'Later', value: 'later', style: 'cancel' }, { label: 'Update Now', value: 'update' }],
    });
    if (choice.button !== 'update') return;
    await performUpdate(latest);
  } catch (e) {
    await note('Couldn’t Check for Updates', errText(e));
  }
}

export function openSettings(): void {
  const appearanceGroup = h('div');
  const renderAppearance = (): void => {
    const current = loadAppearance();
    appearanceGroup.replaceChildren(
      section(
        APPEARANCES.map((a) =>
          row({
            label: LABELS[a],
            accessory: a === current ? 'check' : 'none',
            onClick: () => {
              saveAppearance(a);
              renderAppearance();
            },
          }),
        ),
        'Appearance',
        'System follows the iPad’s Light or Dark setting.',
      ),
    );
  };
  renderAppearance();

  let busy = false;
  const guarded = (title: string, fn: () => Promise<void>) => async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      await fn();
    } catch (e) {
      await note(title, errText(e));
    } finally {
      busy = false;
      void renderDynamic();
    }
  };

  const backupGroup = h('div');
  const syncGroup = h('div');
  const storageGroup = h('div');

  const renderDynamic = async (): Promise<void> => {
    const [lastBackup, server, pin, lastSync, persisted, est, deviceName] = await Promise.all([getLastBackup(), getServerUrl(), getPinRecord(), getLastSync(), isPersisted(), storageEstimate(), getDeviceName()]);

    backupGroup.replaceChildren(
      section(
        [
          row({
            label: 'Export Backup',
            detail: `Last: ${when(lastBackup)}`,
            accessory: 'chevron',
            onClick: guarded('Couldn’t Export', async () => {
              const { result, count } = await exportLibraryBackup();
              if (result !== 'cancelled' && count === 0) await note('Empty Library', 'There were no fonts to back up, so the file is empty.');
            }),
          }),
          row({
            label: 'Restore from Backup',
            accessory: 'chevron',
            onClick: guarded('Couldn’t Restore', async () => {
              const file = await pickFile('.json,application/json');
              if (!file) return;
              const s = await restoreFromText(await file.text());
              await note('Restore Complete', `${s.added} added, ${s.replaced} updated, ${s.kept} kept (your copy was newer). Reopen the library to see them.`);
            }),
          }),
        ],
        'Backup',
        'One file with every font, layer and reference image. Restoring keeps whichever copy of a font was edited most recently. Save backups to Files; iOS can clear web app storage.',
      ),
    );

    const rows = [
      row({
        label: 'Server',
        detail: server ?? 'Not set',
        accessory: 'chevron',
        onClick: guarded('Server Address', async () => {
          const v = await promptText('Server Address', server ?? '', 'Save', 'The laptop’s Tailscale name and port, for example laptop.tailnet.ts.net:8445');
          if (v !== null) await setServerUrl(v);
        }),
      }),
      row({
        label: 'Device Name',
        detail: deviceName,
        accessory: 'chevron',
        onClick: guarded('Device Name', async () => {
          const v = await promptText('Device Name', deviceName, 'Save', 'Shown on the laptop server so you can tell your devices apart.');
          if (v !== null) await setDeviceName(v);
        }),
      }),
      row({
        label: pin ? 'Change PIN' : 'Set PIN',
        detail: pin ? '••••' : 'Not set',
        accessory: 'chevron',
        onClick: guarded('PIN', async () => {
          const v = await promptText(pin ? 'New PIN' : 'Set PIN', '', 'Save', 'Exactly 4 digits, just for this device. It is remembered on this iPad, so you won’t be asked for it again.');
          if (v === null) return;
          const next = v.trim();
          if (!isValidPin(next)) throw new Error('A PIN is exactly 4 digits.');
          if (pin) {
            if (server && !(await ensurePin())) return;
            await changePin(next);
          } else {
            await setPin(next);
          }
        }),
      }),
      row({
        label: 'Sync Now',
        detail: `Last: ${when(lastSync)}`,
        accessory: 'chevron',
        onClick: guarded('Couldn’t Sync', async () => {
          if (!server) throw new Error('Set the server address first.');
          if (!(await ensurePin())) return;
          try {
            const r = await syncNow();
            await note('Sync Complete', `${r.pushed} sent, ${r.pulled} received, ${r.unchanged} already up to date${r.removed ? `, ${r.removed} deleted on the server` : ''}. Reopen the library to see changes.`);
          } catch (e) {
            if (e instanceof SyncAuthError) throw new Error(`${e.message} Tap Sync Now to try again.`);
            throw e;
          }
        }),
      }),
    ];
    rows.push(
      row({
        label: 'Restore from Server Backup',
        detail: 'Last 5',
        accessory: 'chevron',
        onClick: guarded('Couldn’t Restore', async () => {
          if (!server) throw new Error('Set the server address first.');
          if (!(await ensurePin())) return;
          const backups = await listServerBackups();
          if (backups.length === 0) return void (await note('No Backups Yet', 'The laptop keeps a backup snapshot before fonts are deleted and about twice a day while you edit. None exist yet.'));
          const pick = await showAlert({
            title: 'Server Backups',
            message: 'Pick a backup. Fonts you deleted since then come back; fonts you still have are not touched.',
            buttons: [...backups.map((b) => ({ label: `${when(b.createdAt)} · ${b.fonts.length} font${b.fonts.length === 1 ? '' : 's'}`, value: b.id })), { label: 'Cancel', value: '', style: 'cancel' as const }],
          });
          const chosen = backups.find((b) => b.id === pick.button);
          if (!chosen) return;
          const names = chosen.fonts.map((f) => f.name).join(', ') || 'no fonts';
          const go = await showAlert({
            title: 'Restore This Backup?',
            message: `Fonts in it: ${names}. Any that are missing now will be brought back to this iPad.`,
            buttons: [{ label: 'Restore', value: 'go' }, { label: 'Cancel', value: '', style: 'cancel' }],
          });
          if (go.button !== 'go') return;
          const n = await restoreServerBackup(chosen.id);
          await note('Backup Restored', n === 0 ? 'Nothing was missing; all fonts in that backup are already here.' : `${n} font${n === 1 ? '' : 's'} brought back. Reopen the library to see them.`);
        }),
      }),
    );
    if (pin) {
      rows.push(
        row({
          label: 'Remove PIN',
          destructive: true,
          onClick: guarded('PIN', async () => {
            if (await confirmDestructive('Remove PIN?', 'Syncing stays off until you set a new PIN. The server keeps its own PIN.', 'Remove')) await removePin();
          }),
        }),
      );
    }
    syncGroup.replaceChildren(section(rows, 'Sync', 'Syncs with the laptop server over Tailscale. Each device has its own PIN and its own separate set of fonts on the server; devices never see each other’s fonts. The newest edit of each font wins. Deleting a font here deletes it on the server too, but the laptop keeps the last 5 backups, which you can restore below.'));

    storageGroup.replaceChildren(
      section(
        [
          row({ label: 'Persistent storage', detail: persisted ? 'On' : 'Not granted' }),
          ...(est ? [row({ label: 'Space used', detail: `${mb(est.usage)} of ${mb(est.quota)}` })] : []),
        ],
        'Storage',
        persisted ? 'Fonts are saved on this iPad.' : 'iOS may clear unused web app data. Export a backup regularly.',
      ),
    );
  };
  void renderDynamic();

  const content = h('div', { class: 'grouped' }, appearanceGroup, backupGroup, syncGroup, storageGroup, section([row({ label: 'Version', detail: __APP_VERSION__ }), row({ label: 'Check for Updates', onClick: checkForUpdates })], 'About', 'Compares this app with the build on the laptop server.'));
  presentSheet({ title: 'Settings', content });
}
