import React, { useState, useEffect } from 'react';
import {
  initDailyState,
  claimDailyReward,
  claimMission,
  equipShopItem,
  getDailyRewardForDay,
  getDailyRewardsForState,
  getTimeUntilMidnightText,
  claimDoubleDailyReward,
  restoreBrokenStreak,
  getTodayDateKey,
} from '../utils/dailySystem';
import type { DailyState, DailyReward } from '../utils/dailySystem';
import { isNativeAdMobAvailable, showRewardedCoinAd } from '../services/admobService';
import { hapticMedium, hapticSelection } from '../utils/haptics';
import { soundEffects } from '../utils/soundEffects';
import { GameIcon } from './GameIcon';
import { resolveGameIconName } from '../utils/gameIcons';

interface DailyPanelProps {
  onBack: () => void;
  onStateChange?: () => void; // notify parent (e.g. to refresh notification badge)
}

export const DailyPanel: React.FC<DailyPanelProps> = ({ onBack, onStateChange }) => {
  const [state, setState] = useState<DailyState>(() => initDailyState());
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [resetText, setResetText] = useState<string>(() => getTimeUntilMidnightText());
  const [adLoading, setAdLoading] = useState<boolean>(false);
  const [adNotice, setAdNotice] = useState<string | null>(null);
  const [unlockedBanner, setUnlockedBanner] = useState<{
    label: string;
    unlockType: 'cardBack' | 'avatarPic';
    unlockItemId: string;
    equipped: boolean;
  } | null>(null);

  // Sync automatically on foreground resume & across midnight
  useEffect(() => {
    const syncDaily = () => {
      const next = initDailyState();
      setState(next);
      setResetText(getTimeUntilMidnightText());
      onStateChange?.();
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncDaily();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    const interval = setInterval(syncDaily, 30000);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      clearInterval(interval);
    };
  }, [onStateChange]);

  // Safe streak math (1..7 inside current cycle)
  const safeStreakDay = Math.max(1, state.streakDay || 1);
  const displayDay = ((safeStreakDay - 1) % 7) + 1;
  const cycleNum = Math.floor((safeStreakDay - 1) / 7) + 1;
  const todayReward = getDailyRewardForDay(safeStreakDay, state);
  const cycleRewards = getDailyRewardsForState(state);

  const handleClaimReward = () => {
    if (state.todayRewardClaimed) return;
    hapticMedium();
    soundEffects.playWin();
    setClaimingId('reward');

    const rewardSnapshot = todayReward;
    const newState = claimDailyReward();
    setState(newState);
    onStateChange?.();

    if (!rewardSnapshot.convertedToCoins && rewardSnapshot.unlockType && rewardSnapshot.unlockItemId) {
      setUnlockedBanner({
        label: rewardSnapshot.label,
        unlockType: rewardSnapshot.unlockType,
        unlockItemId: rewardSnapshot.unlockItemId,
        equipped: false,
      });
    }

    setTimeout(() => setClaimingId(null), 700);
  };

  const handleEquipUnlocked = () => {
    if (!unlockedBanner) return;
    hapticSelection();
    const updated = equipShopItem(unlockedBanner.unlockType, unlockedBanner.unlockItemId);
    setState(updated);
    setUnlockedBanner({ ...unlockedBanner, equipped: true });
    onStateChange?.();
  };

  const canDoubleToday =
    isNativeAdMobAvailable() &&
    state.todayRewardClaimed &&
    todayReward.coinValue > 0 &&
    state.todayRewardDoubledDate !== getTodayDateKey();

  const handleDoubleDailyWithAd = async () => {
    if (adLoading || !canDoubleToday) return;
    hapticSelection();
    setAdLoading(true);
    setAdNotice(null);
    const result = await showRewardedCoinAd();
    setAdLoading(false);
    if (result.rewarded) {
      const updated = claimDoubleDailyReward(todayReward.coinValue);
      setState(updated);
      onStateChange?.();
      hapticMedium();
      soundEffects.playWin();
      setAdNotice(`+${todayReward.coinValue} Bonus Coins claimed!`);
    } else if (result.error) {
      setAdNotice(result.error);
    }
    setTimeout(() => setAdNotice(null), 3500);
  };

  const canRescueStreak =
    isNativeAdMobAvailable() &&
    !!state.brokenStreakBackup &&
    state.brokenStreakBackup.brokenDate === getTodayDateKey() &&
    state.brokenStreakBackup.previousStreak >= 2 &&
    !state.todayRewardClaimed;

  const handleRescueStreakWithAd = async () => {
    if (adLoading || !canRescueStreak) return;
    hapticSelection();
    setAdLoading(true);
    setAdNotice(null);
    const result = await showRewardedCoinAd();
    setAdLoading(false);
    if (result.rewarded) {
      const updated = restoreBrokenStreak();
      setState(updated);
      onStateChange?.();
      hapticMedium();
      soundEffects.playWin();
      setAdNotice(`Streak rescued! Welcome back to Day ${updated.streakDay}!`);
    } else if (result.error) {
      setAdNotice(result.error);
    }
    setTimeout(() => setAdNotice(null), 4000);
  };

  const handleClaimMission = (id: string) => {
    hapticMedium();
    soundEffects.playClick();
    setClaimingId(id);
    const newState = claimMission(id);
    setState(newState);
    onStateChange?.();
    setTimeout(() => setClaimingId(null), 700);
  };

  const rewardGradient = (type: DailyReward['type']): string => {
    switch (type) {
      case 'premium': return 'linear-gradient(135deg, #fbbf24 0%, #f97316 100%)';
      case 'cardBack': return 'linear-gradient(135deg, #22d3ee 0%, #3b82f6 100%)';
      case 'avatar': return 'linear-gradient(135deg, #a78bfa 0%, #ec4899 100%)';
      case 'avatarPic': return 'linear-gradient(135deg, #f472b6 0%, #db2777 100%)';
      case 'bonus': return 'linear-gradient(135deg, #34d399 0%, #059669 100%)';
      default: return 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)';
    }
  };

  const completedMissions = state.missions.filter(m => m.claimed).length;

  return (
    <div className="daily-root">

      {/* ── Header ──────────────────────────────────────────── */}
      <div className="daily-header">
        <button className="mm-back-btn" onClick={onBack}>← Back</button>
        <div className="daily-coins-pill">
          <GameIcon name="coin" size={16} />
          <span className="daily-coins-val">{state.coins.toLocaleString()}</span>
        </div>
      </div>

      <div className="daily-scroll-body">

        {/* ── SECTION 1: Login Reward ──────────────────────── */}
        <div className="daily-card glass-panel">
          <div className="daily-card-head">
            <span className="daily-card-head-icon"><GameIcon name="calendar" size={24} /></span>
            <div className="daily-card-head-text">
              <div className="daily-card-title">Daily Login Reward</div>
              <div className="daily-card-subtitle">
                <GameIcon name="flame" size={14} /> Day <strong>{safeStreakDay}</strong> Streak
                {cycleNum > 1 && <span className="daily-cycle-badge"> Cycle {cycleNum}</span>}
              </div>
            </div>
            <span className="daily-reset-pill">
              {state.todayRewardClaimed ? `Next: ${resetText}` : `Day ${displayDay}/7`}
            </span>
          </div>

          {canRescueStreak && state.brokenStreakBackup && (
            <div
              className="glass-panel"
              style={{
                padding: '12px 14px',
                borderRadius: '14px',
                border: '1px solid rgba(248, 113, 113, 0.45)',
                background: 'linear-gradient(135deg, rgba(239, 68, 68, 0.14) 0%, rgba(15, 23, 42, 0.72) 100%)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
              }}
            >
              <div style={{ textAlign: 'left', flex: '1 1 auto', minWidth: 0 }}>
                <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#fca5a5', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <GameIcon name="flame" size={15} /> Day {state.brokenStreakBackup.previousStreak} Streak Lost!
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                  Watch an ad before claiming to restore Day {state.brokenStreakBackup.previousStreak + 1}.
                </div>
              </div>
              <button
                className="shop-btn-buy buyable"
                style={{ width: 'auto', flexShrink: 0, padding: '8px 12px', fontSize: '0.78rem', whiteSpace: 'nowrap' }}
                onClick={handleRescueStreakWithAd}
                disabled={adLoading}
              >
                {adLoading ? 'Loading...' : 'Save Streak'}
              </button>
            </div>
          )}

          {/* 7-day calendar strip */}
          <div className="daily-strip">
            {cycleRewards.map((reward, i) => {
              const dayNum = i + 1;
              const isToday = dayNum === displayDay;
              const isPast = dayNum < displayDay;
              const isFuture = dayNum > displayDay;
              const isClaimed = isPast || (isToday && state.todayRewardClaimed);

              return (
                <div
                  key={dayNum}
                  className={[
                    'daily-strip-day',
                    isToday ? 'today' : '',
                    isPast ? 'past' : '',
                    isFuture ? 'future' : '',
                    isClaimed ? 'claimed' : '',
                  ].filter(Boolean).join(' ')}
                  title={`Day ${dayNum}: ${reward.label}`}
                >
                  <span className="dsd-num">{isToday ? 'Today' : `Day ${dayNum}`}</span>
                  <span className="dsd-icon">
                    <GameIcon name={isClaimed ? 'check' : resolveGameIconName(reward.icon)} size={18} />
                  </span>
                  <span className="dsd-label">{reward.shortLabel || reward.label.split(' ')[0]}</span>
                </div>
              );
            })}
          </div>

          {/* Today's reward banner */}
          <div
            className={`daily-today-reward ${state.todayRewardClaimed ? 'claimed-state' : ''}`}
            style={{ background: rewardGradient(todayReward.type) }}
          >
            <span className="dtr-icon">
              <GameIcon name={resolveGameIconName(todayReward.icon)} size={24} />
            </span>
            <div className="dtr-info">
              <span className="dtr-label">{todayReward.label}</span>
              <span className="dtr-desc">{todayReward.description}</span>
            </div>
            {todayReward.coinValue > 0 && (
              <span className="dtr-coins" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                +{todayReward.coinValue} <GameIcon name="coin" size={14} />
              </span>
            )}
          </div>

          {unlockedBanner && (
            <div className="daily-unlock-banner">
              <div className="daily-unlock-text">
                <GameIcon name="celebrate" size={16} />
                <span>Unlocked <strong>{unlockedBanner.label}</strong>!</span>
              </div>
              <button
                className={`daily-equip-now-btn ${unlockedBanner.equipped ? 'equipped' : ''}`}
                onClick={handleEquipUnlocked}
                disabled={unlockedBanner.equipped}
              >
                {unlockedBanner.equipped ? 'Equipped ✓' : 'Equip Now'}
              </button>
            </div>
          )}

          {/* Claim button */}
          <button
            id="daily-reward-claim-btn"
            className={[
              'daily-claim-btn',
              state.todayRewardClaimed ? 'claimed' : 'claimable',
              claimingId === 'reward' ? 'burst' : '',
            ].filter(Boolean).join(' ')}
            onClick={handleClaimReward}
            disabled={state.todayRewardClaimed}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', justifyContent: 'center' }}>
              {state.todayRewardClaimed ? (
                <><GameIcon name="check" size={16} /> Claimed Today · Next in {resetText}</>
              ) : (
                <><GameIcon name="gift" size={16} /> Claim Reward: {todayReward.label}</>
              )}
            </span>
          </button>

          {canDoubleToday && (
            <button
              className="daily-claim-btn claimable"
              style={{ marginTop: '10px', background: 'linear-gradient(135deg, #fbbf24 0%, #f59e0b 100%)', color: '#040814' }}
              onClick={handleDoubleDailyWithAd}
              disabled={adLoading}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', justifyContent: 'center' }}>
                <GameIcon name="coin" size={16} />
                {adLoading ? 'Loading Ad...' : `Watch Ad for 2x (+${todayReward.coinValue} Coins)`}
              </span>
            </button>
          )}
          {adNotice && (
            <p style={{ margin: '8px 0 0', fontSize: '0.8rem', color: 'var(--color-gold)', textAlign: 'center', fontWeight: 700 }}>
              {adNotice}
            </p>
          )}
        </div>

        {/* ── SECTION 2: Daily Missions ────────────────────── */}
        <div className="daily-card glass-panel daily-missions-card">
          <div className="daily-card-head">
            <span className="daily-card-head-icon"><GameIcon name="target" size={24} /></span>
            <div className="daily-card-head-text">
              <div className="daily-card-title">Daily Missions</div>
              <div className="daily-card-subtitle">Complete missions to earn bonus coins</div>
            </div>
            <span className="daily-reset-pill">Resets in {resetText}</span>
          </div>

          <div className="daily-mission-list">
            {state.missions.map((mission) => {
              const pct = Math.min(100, (mission.progress / mission.goal) * 100);
              const isComplete = mission.progress >= mission.goal;
              const isClaimed = mission.claimed;

              return (
                <div
                  key={mission.id}
                  className={[
                    'daily-mission',
                    isComplete && !isClaimed ? 'complete' : '',
                    isClaimed ? 'done' : '',
                  ].filter(Boolean).join(' ')}
                >
                  <span className="dm-icon"><GameIcon name={resolveGameIconName(mission.icon)} size={22} /></span>

                  <div className="dm-body">
                    <div className="dm-label">{mission.label}</div>
                    <div className="dm-desc">{mission.description}</div>
                    <div className="dm-track">
                      <div className="dm-fill" style={{ width: `${pct}%` }} />
                    </div>
                    <div className="dm-progress-text">
                      {isClaimed ? 'Completed!' : `${mission.progress} / ${mission.goal}`}
                    </div>
                  </div>

                  <div className="dm-right">
                    <span className="dm-coin-label" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>+75 <GameIcon name="coin" size={13} /></span>
                    {isClaimed ? (
                      <span className="dm-done-badge"><GameIcon name="check" size={14} /></span>
                    ) : isComplete ? (
                      <button
                        className={`dm-claim-btn ${claimingId === mission.id ? 'burst' : ''}`}
                        onClick={() => handleClaimMission(mission.id)}
                      >
                        Claim!
                      </button>
                    ) : (
                      <span className="dm-locked"><GameIcon name="lock" size={15} /></span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Summary footer */}
          <div className="daily-missions-summary">
            <span>{completedMissions} / {state.missions.length} missions claimed</span>
            <span className="dms-bonus" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
              {completedMissions === state.missions.length ? (
                <><GameIcon name="celebrate" size={15} /> All done today!</>
              ) : (
                <>Max +{state.missions.length * 75} <GameIcon name="coin" size={13} /> today</>
              )}
            </span>
          </div>
        </div>

      </div>
    </div>
  );
};
