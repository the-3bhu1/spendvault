import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { APP_VERSION } from '../utils';

// In-app updates for the sideloaded Android app. Each release is published as a GitHub Release of
// the app's repo with its signed APK attached (the /generate-release-apk command does that). Once a
// day the app asks GitHub for the latest release; if its tag is newer than APP_VERSION, UpdatePrompt
// offers it, and AppUpdatePlugin.kt downloads it and opens Android's installer.
//
// Off everywhere the native side says it can't self-update: the browser, debug builds (a different
// package a release APK can't update) and Google Play builds (Play updates those itself).

const REPO = 'the-3bhu1/spendvault';
const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const LAST_CHECK_KEY = 'sv_update_last_check';
/** "Once a day", give or take: a check at 9am and another at 8am the next day both happen. */
const CHECK_INTERVAL_MS = 20 * 60 * 60 * 1000;

interface AppUpdatePlugin {
  getInfo(): Promise<{ selfUpdate: boolean; canInstall: boolean; versionName: string; versionCode: number }>;
  openInstallSettings(): Promise<void>;
  downloadAndInstall(o: { url: string }): Promise<void>;
  addListener(event: 'downloadProgress', fn: (p: { downloaded: number; total: number }) => void): Promise<PluginListenerHandle>;
}

const AppUpdate = registerPlugin<AppUpdatePlugin>('AppUpdate');

export interface AvailableUpdate {
  version: string;
  notes: string;
  apkUrl: string;
  sizeBytes: number;
}

/** -1, 0 or 1 for 'v2.1.0'-style versions; a missing part counts as 0. */
export const compareVersions = (a: string, b: string): number => {
  const parts = (v: string) => v.replace(/^v/i, '').split(/[.-]/).slice(0, 3).map(n => parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
};

/** Whether this build can update itself at all, and whether Android lets it install apps yet. */
export const getUpdateSupport = async (): Promise<{ selfUpdate: boolean; canInstall: boolean }> => {
  if (Capacitor.getPlatform() !== 'android') return { selfUpdate: false, canInstall: false };
  try {
    const { selfUpdate, canInstall } = await AppUpdate.getInfo();
    return { selfUpdate, canInstall };
  } catch {
    // An APK built before the plugin existed has no AppUpdate; nothing to do there.
    return { selfUpdate: false, canInstall: false };
  }
};

/** The latest GitHub release, if it is newer than this app and carries an APK. */
export const fetchAvailableUpdate = async (): Promise<AvailableUpdate | null> => {
  const res = await fetch(LATEST_URL, { headers: { Accept: 'application/vnd.github+json' } });
  // 404: no release published yet.
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const rel = await res.json() as {
    tag_name?: string; body?: string; draft?: boolean; prerelease?: boolean;
    assets?: { name: string; browser_download_url: string; size: number }[];
  };
  if (!rel.tag_name || rel.draft || rel.prerelease) return null;
  if (compareVersions(rel.tag_name, APP_VERSION) <= 0) return null;
  const apk = rel.assets?.find(a => a.name.toLowerCase().endsWith('.apk'));
  if (!apk) return null;
  return {
    version: rel.tag_name.startsWith('v') ? rel.tag_name : `v${rel.tag_name}`,
    notes: (rel.body ?? '').trim(),
    apkUrl: apk.browser_download_url,
    sizeBytes: apk.size,
  };
};

const readLastCheck = (): number => {
  try { return Number(localStorage.getItem(LAST_CHECK_KEY)) || 0; } catch { return 0; }
};
const writeLastCheck = (t: number) => {
  try { localStorage.setItem(LAST_CHECK_KEY, String(t)); } catch { /* storage unavailable: check again next time */ }
};

/**
 * The once-a-day check. Resolves to an update to offer, or null when there's nothing to do (not due
 * yet, not supported, up to date, or offline: a failed check is simply retried on the next one).
 */
export const dailyUpdateCheck = async (): Promise<AvailableUpdate | null> => {
  if (Date.now() - readLastCheck() < CHECK_INTERVAL_MS) return null;
  const { selfUpdate } = await getUpdateSupport();
  if (!selfUpdate) return null;
  try {
    const update = await fetchAvailableUpdate();
    writeLastCheck(Date.now());
    return update;
  } catch {
    return null;
  }
};

export const openInstallSettings = () => AppUpdate.openInstallSettings();

/** Settings → About's "Check for updates": UpdatePrompt runs the check and shows the outcome. */
export const MANUAL_CHECK_EVENT = 'sv:check-update';
export const requestUpdateCheck = () => window.dispatchEvent(new Event(MANUAL_CHECK_EVENT));

/** Downloads the APK and opens the installer; `onProgress` gets 0–1, or -1 when the size is unknown. */
export const downloadAndInstall = async (update: AvailableUpdate, onProgress: (fraction: number) => void) => {
  const handle = await AppUpdate.addListener('downloadProgress', ({ downloaded, total }) => {
    onProgress(total > 0 ? downloaded / total : -1);
  });
  try {
    await AppUpdate.downloadAndInstall({ url: update.apkUrl });
  } finally {
    await handle.remove();
  }
};

/** A release's notes as GitHub has them (markdown-ish) → what the dialog lists: "- "/"* " lines are
 *  bullets, "#" lines small headings, anything else a plain line. Bold markers and code ticks go. */
export type NoteLine = { kind: 'bullet' | 'heading' | 'text'; text: string };
export const parseReleaseNotes = (notes: string): NoteLine[] =>
  notes.split(/\r?\n/).flatMap((raw): NoteLine[] => {
    const line = raw.trim();
    if (!line) return [];
    const clean = (s: string) => s.replace(/\*\*|__|`/g, '').trim();
    const bullet = line.match(/^[-*•](?:\s+(.*))?$/);
    if (bullet) return [{ kind: 'bullet', text: clean(bullet[1] ?? '') }];
    const heading = line.match(/^#+\s*(.*)$/);
    if (heading) return [{ kind: 'heading', text: clean(heading[1]) }];
    return [{ kind: 'text', text: clean(line) }];
  }).filter(b => b.text);
