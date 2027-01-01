import type { UpdateInfo } from '../utils/gameHelpers';

const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.yuvina.app';
const CURRENT_VERSION = '1.10';
const CURRENT_VERSION_CODE = 45;

function isNewerVersion(remote: string, current: string): boolean {
  const rParts = remote.split('.').map(n => parseInt(n, 10) || 0);
  const cParts = current.split('.').map(n => parseInt(n, 10) || 0);
  // Treat legacy pre-1.0 patch tags (e.g. 1.0.30..1.0.34) as older than v1.0 (versionCode 35)
  if (rParts[0] === 1 && (rParts[1] ?? 0) === 0 && rParts.length >= 3 && (rParts[2] ?? 0) <= 34) {
    return false;
  }
  const len = Math.max(rParts.length, cParts.length);
  for (let i = 0; i < len; i++) {
    const r = rParts[i] ?? 0;
    const c = cParts[i] ?? 0;
    if (r > c) return true;
    if (r < c) return false;
  }
  return false;
}

export async function checkForUpdates(): Promise<UpdateInfo | null> {
  const API_BASE =
    import.meta.env.VITE_API_URL ||
    'https://fivecards.onrender.com';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${API_BASE}/api/version`, { signal: controller.signal });
    if (!response.ok) return null;
    const latest = (await response.json()) as UpdateInfo;

    const hasUpdate = typeof latest?.versionCode === 'number'
      ? latest.versionCode > CURRENT_VERSION_CODE
      : !!(latest?.version && isNewerVersion(latest.version, CURRENT_VERSION));

    if (hasUpdate && latest?.version) {
      return {
        version: latest.version,
        versionCode: latest.versionCode,
        storeUrl: latest.storeUrl || PLAY_STORE_URL,
      };
    }
    return null;
  } finally {
    clearTimeout(timeout);
  }
}