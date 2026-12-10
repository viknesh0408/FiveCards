import { Haptics, ImpactStyle } from '@capacitor/haptics';

const isVibrationEnabled = (): boolean => localStorage.getItem('vibrationEnabled') !== 'false';
const isNative = (): boolean => !!(window as unknown as { Capacitor?: unknown }).Capacitor;

export function hapticTap(): void {
  if (!isVibrationEnabled()) return;
  if (isNative()) {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
  }
}

export function hapticMedium(): void {
  if (!isVibrationEnabled()) return;
  if (isNative()) {
    Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
  } else if (navigator.vibrate) {
    navigator.vibrate(25);
  }
}

export function hapticSelection(): void {
  if (!isVibrationEnabled()) return;
  if (isNative()) {
    Haptics.selectionChanged().catch(() => {
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    });
  }
}
