import { Capacitor } from '@capacitor/core';
import {
  AdMob,
  AdmobConsentStatus,
  InterstitialAdPluginEvents,
  MaxAdContentRating,
  RewardAdPluginEvents,
} from '@capacitor-community/admob';

// Production Rewarded Ad Unit ID; Interstitial stays on Google's test ID until VITE_ADMOB_INTERSTITIAL_ID is configured.
const DEFAULT_REWARDED_AD_ID = 'ca-app-pub-4716096601341962/2482000439';
const TEST_INTERSTITIAL_AD_ID = 'ca-app-pub-3940256099942544/1033173712';

const REWARDED_AD_ID = import.meta.env.VITE_ADMOB_REWARDED_ID || DEFAULT_REWARDED_AD_ID;
const INTERSTITIAL_AD_ID = import.meta.env.VITE_ADMOB_INTERSTITIAL_ID || TEST_INTERSTITIAL_AD_ID;
const IS_TESTING_REWARDED = import.meta.env.DEV;
const IS_TESTING_INTERSTITIAL = import.meta.env.DEV || !import.meta.env.VITE_ADMOB_INTERSTITIAL_ID;

const INTERSTITIAL_COOLDOWN_MS = 90_000;
const INTERSTITIAL_GAME_INTERVAL = 2;

let initialized = false;
let initPromise: Promise<boolean> | null = null;
let rewardedPrepared = false;
let interstitialPrepared = false;
let lastAdShownAt = 0;
let completedMatchesSinceAd = 0;

export function isNativeAdMobAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function initializeAdMob(): Promise<boolean> {
  if (!isNativeAdMobAvailable()) return false;
  if (initialized) return true;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      await AdMob.initialize({
        initializeForTesting: import.meta.env.DEV,
        maxAdContentRating: MaxAdContentRating.General,
        tagForChildDirectedTreatment: false,
        tagForUnderAgeOfConsent: false,
      });
      initialized = true;

      // Best-effort UMP consent check if configured in AdMob console (never blocks gameplay)
      try {
        const consentInfo = await AdMob.requestConsentInfo();
        if (consentInfo.isConsentFormAvailable && consentInfo.status === AdmobConsentStatus.REQUIRED) {
          await AdMob.showConsentForm();
        }
      } catch {
        // Consent form may not be configured yet during testing; ignore safely
      }

      // Warm up ad slots in the background
      void prepareRewardedAd();
      void prepareInterstitialAd();
      return true;
    } catch (err) {
      console.warn('[AdMob] Initialization failed:', err);
      initPromise = null;
      return false;
    }
  })();

  return initPromise;
}

export async function prepareRewardedAd(): Promise<boolean> {
  if (!isNativeAdMobAvailable()) return false;
  const ready = await initializeAdMob();
  if (!ready) return false;
  if (rewardedPrepared) return true;

  try {
    await AdMob.prepareRewardVideoAd({
      adId: REWARDED_AD_ID,
      isTesting: IS_TESTING_REWARDED,
      immersiveMode: true,
    });
    rewardedPrepared = true;
    return true;
  } catch (err) {
    console.warn('[AdMob] Failed to prepare rewarded ad:', err);
    rewardedPrepared = false;
    return false;
  }
}

export async function showRewardedCoinAd(): Promise<{ rewarded: boolean; error?: string }> {
  if (!isNativeAdMobAvailable()) {
    return { rewarded: false, error: 'Rewarded video ads are available in the Android app.' };
  }
  if (!navigator.onLine) {
    return { rewarded: false, error: 'Connect to the internet to load a rewarded ad.' };
  }

  const ready = await initializeAdMob();
  if (!ready) {
    return { rewarded: false, error: 'Ads are still loading. Please try again.' };
  }

  if (!rewardedPrepared) {
    const prepared = await prepareRewardedAd();
    if (!prepared) {
      return { rewarded: false, error: 'No ad available right now. Try again shortly.' };
    }
  }

  let earnedReward = false;
  const handles: Array<{ remove: () => Promise<void> }> = [];

  try {
    const rewardHandle = await AdMob.addListener(RewardAdPluginEvents.Rewarded, () => {
      earnedReward = true;
    });
    handles.push(rewardHandle);

    const dismissedPromise = new Promise<void>((resolve) => {
      void AdMob.addListener(RewardAdPluginEvents.Dismissed, () => {
        resolve();
      }).then((h) => handles.push(h));
      void AdMob.addListener(RewardAdPluginEvents.FailedToShow, () => {
        resolve();
      }).then((h) => handles.push(h));
    });

    const rewardResult = await AdMob.showRewardVideoAd();
    if (rewardResult && typeof rewardResult.amount === 'number' && rewardResult.amount > 0) {
      earnedReward = true;
    }

    // Give Dismissed listener a brief window to settle before resolving if user closed fast
    await Promise.race([
      dismissedPromise,
      new Promise((resolve) => setTimeout(resolve, 600)),
    ]);

    if (earnedReward) {
      lastAdShownAt = Date.now();
    }

    return { rewarded: earnedReward };
  } catch (err) {
    console.warn('[AdMob] Rewarded ad failed to show:', err);
    return { rewarded: false, error: 'Unable to display ad right now. Please try again.' };
  } finally {
    rewardedPrepared = false;
    for (const h of handles) {
      h.remove().catch(() => {});
    }
    // Preload next rewarded ad cleanly
    setTimeout(() => {
      void prepareRewardedAd();
    }, 1000);
  }
}

export async function prepareInterstitialAd(): Promise<boolean> {
  if (!isNativeAdMobAvailable()) return false;
  if (localStorage.getItem('adsRemoved') === 'true') return false;
  const ready = await initializeAdMob();
  if (!ready) return false;
  if (interstitialPrepared) return true;

  try {
    await AdMob.prepareInterstitial({
      adId: INTERSTITIAL_AD_ID,
      isTesting: IS_TESTING_INTERSTITIAL,
      immersiveMode: true,
    });
    interstitialPrepared = true;
    return true;
  } catch (err) {
    console.warn('[AdMob] Failed to prepare interstitial:', err);
    interstitialPrepared = false;
    return false;
  }
}

/**
 * Shows a non-intrusive post-match interstitial every N completed matches,
 * respecting cooldowns and never interrupting mid-game or rewarded ad flows.
 */
export async function maybeShowPostMatchInterstitial(isMultiplayer: boolean): Promise<void> {
  if (!isNativeAdMobAvailable()) return;
  if (localStorage.getItem('adsRemoved') === 'true') return;
  if (!navigator.onLine) return;

  completedMatchesSinceAd += 1;
  const threshold = isMultiplayer ? INTERSTITIAL_GAME_INTERVAL + 1 : INTERSTITIAL_GAME_INTERVAL;
  if (completedMatchesSinceAd < threshold) {
    if (!interstitialPrepared) void prepareInterstitialAd();
    return;
  }

  const now = Date.now();
  if (now - lastAdShownAt < INTERSTITIAL_COOLDOWN_MS) {
    return;
  }

  if (!interstitialPrepared) {
    // Do not block UI transitions waiting on network load; warm up for next match instead.
    void prepareInterstitialAd();
    return;
  }

  const handles: Array<{ remove: () => Promise<void> }> = [];
  try {
    const closedPromise = new Promise<void>((resolve) => {
      void AdMob.addListener(InterstitialAdPluginEvents.Dismissed, () => resolve()).then((h) => handles.push(h));
      void AdMob.addListener(InterstitialAdPluginEvents.FailedToShow, () => resolve()).then((h) => handles.push(h));
    });

    await AdMob.showInterstitial();
    await Promise.race([closedPromise, new Promise((resolve) => setTimeout(resolve, 600))]);
    completedMatchesSinceAd = 0;
    lastAdShownAt = Date.now();
  } catch (err) {
    console.warn('[AdMob] Interstitial show failed:', err);
  } finally {
    interstitialPrepared = false;
    for (const h of handles) {
      h.remove().catch(() => {});
    }
    setTimeout(() => {
      void prepareInterstitialAd();
    }, 1000);
  }
}
