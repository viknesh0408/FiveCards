import type { UpdateInfo } from '../utils/gameHelpers';

const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.yuvina.app';
const CURRENT_VERSION = '1.0.34';

function isNewerVersion(remote: string, current: string): boolean {
  const rParts = remote.split('.').map(n => parseInt(n, 10) || 0);
  const cParts = current.split('.').map(n => parseInt(n, 10) || 0);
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
  // Skip update check when running locally in browser (but NOT on Capacitor native apps where hostname is also localhost)
  const isCapacitor = !!(window as unknown as { Capacitor?: unknown }).Capacitor;
  if (!isCapacitor && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
    return null;
  }

  const API_BASE =
    import.meta.env.VITE_API_URL ||
    'https://fivecards.onrender.com';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(`${API_BASE}/api/version`, { signal: controller.signal });
    if (!response.ok) return null;
    const latest = (await response.json()) as UpdateInfo;

    if (latest?.version && isNewerVersion(latest.version, CURRENT_VERSION)) {
      return {
        version: latest.version,
        storeUrl: latest.storeUrl || PLAY_STORE_URL,
        apkUrl: latest.apkUrl || PLAY_STORE_URL,
      };
    }
    return null;
  } finally {
    clearTimeout(timeout);
  }
}