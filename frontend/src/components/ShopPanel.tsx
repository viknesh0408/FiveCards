import React, { useState, useEffect } from 'react';
import {
  initDailyState,
  getDailyState,
  purchaseShopItem,
  equipShopItem,
  grantBonusCoins,
  grantCardBackTrial,
  grantTableFeltTrial,
  getCardBackTrialRemainingMs,
  getTableFeltTrialRemainingMs,
  getCurrentMythicWeeklySet,
  getTimeUntilWeeklyResetText,
  formatTrialRemaining,
  ONE_DAY_TRIAL_MS,
} from '../utils/dailySystem';
import type { DailyState } from '../utils/dailySystem';
import { isNativeAdMobAvailable, showRewardedCoinAd } from '../services/admobService';
import { soundEffects } from '../utils/soundEffects';
import { hapticMedium, hapticSelection } from '../utils/haptics';
import { AvatarImage } from './AvatarImage';
import { GameIcon } from './GameIcon';

interface ShopItem {
  id: string;
  name: string;
  description: string;
  price: number;
  type: 'cardBack' | 'avatar' | 'tableFelt' | 'avatarPic';
  icon?: string; // used for quick display
}

const CARD_BACKS: ShopItem[] = [
  { id: 'classic', name: 'Classic Red', description: 'The timeless standard layout', price: 0, type: 'cardBack' },
  { id: 'neon', name: 'Neon Cyber', description: 'Vibrant glowing grid from the future', price: 840, type: 'cardBack' },
  { id: 'holographic', name: 'Holographic Aura', description: 'Shimmering pastel rainbow shifting light', price: 1260, type: 'cardBack' },
  { id: 'wood', name: 'Classic Wood', description: 'Ornate polished mahogany wood pattern', price: 1680, type: 'cardBack' },
  { id: 'emerald', name: 'Emerald Forest', description: 'Rich green luxury marble with gold veins', price: 1680, type: 'cardBack' },
  { id: 'amethyst', name: 'Amethyst Geode', description: 'Deep purple crystalline texture with shimmering light', price: 2100, type: 'cardBack' },
  { id: 'ruby', name: 'Ruby Heart', description: 'Crimson red metallic plate with glowing heartbeat line', price: 2520, type: 'cardBack' },
  { id: 'sapphire', name: 'Ocean Sapphire', description: 'Royal blue waves with silver accents', price: 2940, type: 'cardBack' },
  { id: 'steampunk', name: 'Steampunk Brass', description: 'Ornate bronze gears and copper piping style', price: 3360, type: 'cardBack' },
  { id: 'cyberpunk', name: 'Cyberpunk Glitch', description: 'Glitchy neon green and static lines', price: 4200, type: 'cardBack' },
  { id: 'prism', name: 'Rainbow Prism', description: 'Shifting light spectrum and geometric shards', price: 5040, type: 'cardBack' },
  { id: 'matrix', name: 'Matrix Code', description: 'Falling green digital rain code', price: 5880, type: 'cardBack' },
  { id: 'lava', name: 'Volcanic Lava', description: 'Glowing orange molten magma flows', price: 6720, type: 'cardBack' },
  { id: 'cosmic', name: 'Cosmic Nebula', description: 'Swirling starry galaxy background', price: 7560, type: 'cardBack' },
  { id: 'gold', name: 'Golden Royal', description: 'Prestigious golden filigree and ornate details', price: 8400, type: 'cardBack' },
  { id: 'obsidian', name: 'Dark Obsidian', description: 'Stealth charcoal texture with purple neon pulses', price: 10080, type: 'cardBack' },
  { id: 'dragon_scale', name: 'Dragon Scale', description: 'Scaled fire-breathing red reptile armor plate', price: 12600, type: 'cardBack' },
];



const ANIMATED_AVATARS: ShopItem[] = [
  { id: 'neon_matrix', name: 'Matrix Cyber', description: 'Cybernetic matrix code theme profile', price: 2520, type: 'avatarPic' },
  { id: 'cosmic_vortex', name: 'Cosmic Vortex', description: 'Deep space cosmic nebula theme profile', price: 2940, type: 'avatarPic' },
  { id: 'cyber_skull', name: 'Glitch Skull', description: 'Neon glitch cyber skull theme profile', price: 3360, type: 'avatarPic' },
  { id: 'retro_wave', name: 'Retrowave Sun', description: 'Retro synthwave sunset theme profile', price: 3780, type: 'avatarPic' },
];

const TABLE_FELTS: ShopItem[] = [
  { id: 'emerald_green', name: 'Emerald Green', description: 'Classic card-table velvet felt background', price: 0, type: 'tableFelt' },
  { id: 'royal_blue', name: 'Royal Blue', description: 'Deep prestige royal blue felt background', price: 4000, type: 'tableFelt' },
  { id: 'cyber_purple', name: 'Cyber Purple', description: 'Vibrant neon purple futuristic felt background', price: 6000, type: 'tableFelt' },
];

interface ShopPanelProps {
  onBack: () => void;
  onStateChange?: () => void; // notify parent (e.g. to refresh stats or coins badges)
}

export const ShopPanel: React.FC<ShopPanelProps> = ({ onBack, onStateChange }) => {
  const [state, setState] = useState<DailyState>(() => initDailyState());
  const [activeTab, setActiveTab] = useState<'cardBacks' | 'avatars' | 'tableFelts'>('cardBacks');
  const [buyingId, setBuyingId] = useState<string | null>(null);
  const [adLoading, setAdLoading] = useState<boolean>(false);
  const [loadingTrialId, setLoadingTrialId] = useState<string | null>(null);
  const [adMessage, setAdMessage] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const showAdRewardBanner = isNativeAdMobAvailable();
  const weeklyMythic = getCurrentMythicWeeklySet(nowMs);
  const weeklyResetText = getTimeUntilWeeklyResetText(nowMs);

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now());
      setState(getDailyState());
    }, 30_000);
    return () => clearInterval(id);
  }, []);

  const handleWatchFreeCoinsAd = async () => {
    if (adLoading || loadingTrialId !== null) return;
    hapticSelection();
    setAdLoading(true);
    setAdMessage(null);
    const result = await showRewardedCoinAd();
    setAdLoading(false);
    if (result.rewarded) {
      const updated = grantBonusCoins(150);
      setState(updated);
      onStateChange?.();
      hapticMedium();
      soundEffects.playWin();
      setAdMessage('+150 Coins added!');
    } else if (result.error) {
      setAdMessage(result.error);
    }
    setTimeout(() => setAdMessage(null), 3500);
  };

  const handleWatchCardBackTrialAd = async (item: ShopItem) => {
    if (adLoading || loadingTrialId !== null || item.type !== 'cardBack') return;
    hapticSelection();
    setLoadingTrialId(item.id);
    setAdMessage(null);
    const result = await showRewardedCoinAd();
    setLoadingTrialId(null);
    if (result.rewarded) {
      const updated = grantCardBackTrial(item.id);
      const expiresAt = updated.trialCardBacks?.[item.id];
      if (expiresAt) setNowMs(expiresAt - ONE_DAY_TRIAL_MS);
      setState(updated);
      onStateChange?.();
      hapticMedium();
      soundEffects.playWin();
      setAdMessage(`${item.name} unlocked & equipped for 24 hours!`);
    } else if (result.error) {
      setAdMessage(result.error);
    }
    setTimeout(() => setAdMessage(null), 4000);
  };

  const handlePurchase = (item: ShopItem) => {
    const balance = state.coins;
    if (balance < item.price) return;
    hapticMedium();
    setBuyingId(item.id);
    
    // Deduct coins & unlock
    purchaseShopItem(
      item.type,
      item.id,
      item.price
    );

    // Auto equip upon purchase
    const finalState = equipShopItem(
      item.type,
      item.id
    );

    setState(finalState);
    onStateChange?.();
    
    // Play celebratory sound
    soundEffects.playWin();

    setTimeout(() => {
      setBuyingId(null);
    }, 800);
  };

  const handleEquip = (item: ShopItem) => {
    hapticSelection();
    const newState = equipShopItem(
      item.type,
      item.id
    );
    setState(newState);
    onStateChange?.();
    soundEffects.playClick();
  };

  const handleWatchMythicTrialAd = async (kind: 'cardBack' | 'tableFelt', itemId: string, name: string) => {
    const loadKey = `${kind}:${itemId}`;
    if (adLoading || loadingTrialId !== null) return;
    hapticSelection();
    setLoadingTrialId(loadKey);
    setAdMessage(null);
    const result = await showRewardedCoinAd();
    setLoadingTrialId(null);
    if (result.rewarded) {
      const updated = kind === 'cardBack' ? grantCardBackTrial(itemId) : grantTableFeltTrial(itemId);
      const expiresAt = kind === 'cardBack' ? updated.trialCardBacks?.[itemId] : updated.trialTableFelts?.[itemId];
      if (expiresAt) setNowMs(expiresAt - ONE_DAY_TRIAL_MS);
      setState(updated);
      onStateChange?.();
      hapticMedium();
      soundEffects.playWin();
      setAdMessage(`Mythic ${name} unlocked & equipped for 24 hours!`);
    } else if (result.error) {
      setAdMessage(result.error);
    }
    setTimeout(() => setAdMessage(null), 4000);
  };

  // Get current items for grid rendering based on tab
  const getCurrentItems = (): ShopItem[] => {
    if (activeTab === 'cardBacks') return CARD_BACKS;
    if (activeTab === 'tableFelts') return TABLE_FELTS;
    return [];
  };

  const playerInitials = (localStorage.getItem('tickPlayerName') || 'Player')[0].toUpperCase();
  const equippedAvatarPic = localStorage.getItem('selected_avatar_pic');

  const renderShopItem = (item: ShopItem) => {
    // Check permanently owned vs 24h ad trial state
    const isOwned =
      item.type === 'cardBack' ? state.unlockedCardBacks.includes(item.id) :
      item.type === 'avatar' ? state.unlockedAvatars.includes(item.id) :
      item.type === 'avatarPic' ? (state.unlockedAvatarPics || ['none', 'cat']).includes(item.id) :
      item.type === 'tableFelt' ? (state.unlockedTableFelts || ['emerald_green']).includes(item.id) : false;

    const trialRemainingMs = item.type === 'cardBack'
      ? getCardBackTrialRemainingMs(state, item.id, nowMs)
      : 0;
    const isTrialActive = !isOwned && trialRemainingMs > 0;
    const isUnlocked = isOwned || isTrialActive;

    // Check equipped state dynamically
    const isEquipped =
      item.type === 'cardBack' ? (state.selectedCardBack === item.id && isUnlocked) :
      item.type === 'avatar' ? state.selectedAvatar === item.id :
      item.type === 'avatarPic' ? equippedAvatarPic === item.id :
      item.type === 'tableFelt' ? (state.selectedTableFelt || 'emerald_green') === item.id : false;

    const canAfford = state.coins >= item.price;
    const isBuying = buyingId === item.id;
    const isLoadingThisTrial = loadingTrialId === item.id;
    const anyAdBusy = adLoading || loadingTrialId !== null;

    return (
      <div
        key={`${item.type}-${item.id}`}
        className={`shop-item-card glass-panel ${isEquipped ? 'equipped' : ''} ${isBuying ? 'pulse-green' : ''}`}
      >
        {/* Visual Preview Box */}
        <div className="shop-item-preview">
          {item.type === 'cardBack' ? (
            // Card Back Preview
            <div className={`shop-card-back-preview card-back-${item.id}`}>
              <div className="card-back-pattern">
                <div className="card-back-logo">5T</div>
              </div>
            </div>
          ) : item.type === 'avatarPic' ? (
            // Animated Avatar Pic Preview
            <div className="shop-avatar-frame-container">
              <div className="shop-avatar-ring avatar-frame-none" style={{ overflow: 'hidden', width: '56px', height: '56px', borderWidth: '2px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <AvatarImage picId={item.id} name={playerInitials} className="mm-avatar-img" />
              </div>
            </div>
          ) : (
            // Table Felt Preview
            <div 
              className={`shop-felt-preview`} 
              style={{ 
                width: '100px', 
                height: '60px', 
                borderRadius: '8px', 
                border: '2px solid rgba(255,255,255,0.15)', 
                position: 'relative', 
                overflow: 'hidden',
                background: item.id === 'emerald_green' ? 'radial-gradient(circle at center, #0c2b1e 0%, #030f0a 100%)' :
                            item.id === 'royal_blue' ? 'radial-gradient(circle at center, #081d3d 0%, #020712 100%)' :
                            'radial-gradient(circle at center, #23083e 0%, #07010f 100%)'
              }}
            >
              {/* Felt weave details */}
              <div style={{ position: 'absolute', inset: 0, opacity: 0.05, backgroundImage: 'radial-gradient(#ffffff 25%, transparent 25%), radial-gradient(#ffffff 25%, transparent 25%)', backgroundSize: '4px 4px', backgroundPosition: '0 0, 2px 2px', pointerEvents: 'none' }} />
              <div className="felt-label" style={{ position: 'absolute', bottom: '4px', left: '0', right: '0', fontSize: '0.65rem', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'rgba(255,255,255,0.7)', textAlign: 'center', fontWeight: 'bold' }}>Felt</div>
            </div>
          )}
        </div>

        {/* Item Details */}
        <div className="shop-item-details">
          <h3 className="shop-item-name">{item.name}</h3>
          <p className="shop-item-desc">{item.description}</p>
          {isTrialActive && (
            <span
              style={{
                display: 'inline-block',
                marginTop: '6px',
                padding: '3px 8px',
                borderRadius: '999px',
                fontSize: '0.68rem',
                fontWeight: 800,
                background: 'rgba(34, 211, 238, 0.14)',
                border: '1px solid rgba(34, 211, 238, 0.35)',
                color: 'var(--color-cyan)',
              }}
            >
              1-Day Pass · {formatTrialRemaining(trialRemainingMs)}
            </span>
          )}
        </div>

        {/* Footer Action Buttons */}
        <div className="shop-item-actions" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {isOwned ? (
            isEquipped ? (
              <span className="shop-status-equipped" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                <span>Equipped</span>
                <GameIcon name="check" size={14} />
              </span>
            ) : (
              <button
                className="shop-btn-equip"
                onClick={() => handleEquip(item)}
              >
                Equip
              </button>
            )
          ) : isTrialActive ? (
            <>
              {isEquipped ? (
                <span className="shop-status-equipped" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                  <span>Equipped (24h)</span>
                  <GameIcon name="check" size={14} />
                </span>
              ) : (
                <button
                  className="shop-btn-equip"
                  onClick={() => handleEquip(item)}
                >
                  Equip Trial
                </button>
              )}
              <button
                className={`shop-btn-buy ${canAfford ? 'buyable' : 'disabled'}`}
                disabled={!canAfford}
                onClick={() => handlePurchase(item)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', justifyContent: 'center' }}>
                  <GameIcon name="coin" size={14} />
                  <span>Buy {item.price}</span>
                </span>
              </button>
            </>
          ) : (
            <>
              <button
                className={`shop-btn-buy ${canAfford ? 'buyable' : 'disabled'}`}
                disabled={!canAfford}
                onClick={() => handlePurchase(item)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', justifyContent: 'center' }}>
                  <GameIcon name="coin" size={14} />
                  <span>{item.price}</span>
                </span>
              </button>
              {item.type === 'cardBack' && item.price > 0 && showAdRewardBanner && (
                <button
                  className="shop-btn-equip"
                  style={{
                    borderColor: 'rgba(251, 191, 36, 0.4)',
                    color: 'var(--color-gold)',
                    background: 'rgba(251, 191, 36, 0.08)',
                    fontSize: '0.75rem',
                    padding: '7px 10px',
                  }}
                  disabled={anyAdBusy}
                  onClick={() => void handleWatchCardBackTrialAd(item)}
                >
                  {isLoadingThisTrial ? 'Loading Ad...' : '▶ Try 1 Day (Watch Ad)'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="shop-root daily-root">
      {/* ── Header ──────────────────────────────────────────── */}
      <div className="daily-header">
        <button className="mm-back-btn" onClick={onBack}>← Back</button>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div className="daily-coins-pill">
            <span className="animate-spin-slow" style={{ display: 'inline-flex' }}><GameIcon name="coin" size={16} /></span>
            <span className="daily-coins-val">{state.coins.toLocaleString()}</span>
          </div>
        </div>
      </div>

      {/* ── Custom Tab Bar ──────────────────────────────────── */}
      <div className="shop-tab-bar">
        <button
          className={`shop-tab-btn ${activeTab === 'cardBacks' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('cardBacks');
            soundEffects.playClick();
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <GameIcon name="cards" size={15} />
            <span>Card Themes</span>
          </span>
        </button>
        <button
          className={`shop-tab-btn ${activeTab === 'avatars' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('avatars');
            soundEffects.playClick();
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <GameIcon name="user" size={15} />
            <span>Avatar Profiles</span>
          </span>
        </button>
        <button
          className={`shop-tab-btn ${activeTab === 'tableFelts' ? 'active' : ''}`}
          onClick={() => {
            setActiveTab('tableFelts');
            soundEffects.playClick();
          }}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
            <GameIcon name="palette" size={15} />
            <span>Table Felts</span>
          </span>
        </button>
      </div>

      <div className="daily-scroll-body shop-scroll-body">
        {showAdRewardBanner && (
          <div
            className="glass-panel"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px',
              padding: '14px 16px',
              borderRadius: '16px',
              width: '100%',
              boxSizing: 'border-box',
              flexShrink: 0,
              border: '1px solid rgba(251, 191, 36, 0.35)',
              background: 'linear-gradient(135deg, rgba(251, 191, 36, 0.12) 0%, rgba(15, 23, 42, 0.6) 100%)',
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', textAlign: 'left', flex: '1 1 auto', minWidth: 0 }}>
              <span style={{ fontWeight: 800, fontSize: '0.92rem', color: 'var(--color-gold)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <GameIcon name="coin" size={16} /> Need More Coins?
              </span>
              <span style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', lineHeight: 1.35 }}>
                {adMessage || 'Watch a short video ad for +150 Coins'}
              </span>
            </div>
            <button
              className="shop-btn-buy buyable"
              style={{ width: 'auto', flexShrink: 0, padding: '10px 14px', whiteSpace: 'nowrap' }}
              onClick={handleWatchFreeCoinsAd}
              disabled={adLoading || loadingTrialId !== null}
            >
              {adLoading ? 'Loading...' : 'Watch +150'}
            </button>
          </div>
        )}

        {/* ── Mythic Weekly Rotating Vault (24h Ad-Only Exclusives) ── */}
        {showAdRewardBanner && (() => {
          const mythicBackMs = getCardBackTrialRemainingMs(state, weeklyMythic.cardBack.id, nowMs);
          const mythicFeltMs = getTableFeltTrialRemainingMs(state, weeklyMythic.tableFelt.id, nowMs);
          const isBackActive = mythicBackMs > 0;
          const isFeltActive = mythicFeltMs > 0;
          const isBackEquipped = state.selectedCardBack === weeklyMythic.cardBack.id && isBackActive;
          const isFeltEquipped = (state.selectedTableFelt || 'emerald_green') === weeklyMythic.tableFelt.id && isFeltActive;
          const anyAdBusy = adLoading || loadingTrialId !== null;

          return (
            <div
              className="glass-panel"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                flexShrink: 0,
                padding: '14px 16px',
                borderRadius: '16px',
                border: '1px solid rgba(167, 139, 250, 0.4)',
                background: 'linear-gradient(135deg, rgba(139, 92, 246, 0.14) 0%, rgba(15, 23, 42, 0.72) 100%)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', gap: '8px' }}>
                <span style={{ fontWeight: 900, fontSize: '0.88rem', color: '#e9d5ff', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <GameIcon name="sparkles" size={16} /> Mythic Weekly Vault
                </span>
                <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#c4b5fd', background: 'rgba(139, 92, 246, 0.18)', padding: '3px 8px', borderRadius: '999px' }}>
                  Rotates in {weeklyResetText}
                </span>
              </div>

              <div className="shop-items-grid" style={{ gap: '10px' }}>
                {/* Weekly Mythic Card Back */}
                <div className={`shop-item-card glass-panel ${isBackEquipped ? 'equipped' : ''}`} style={{ padding: '12px' }}>
                  <div className="shop-item-preview" style={{ height: '90px', marginBottom: '8px' }}>
                    <div className={`shop-card-back-preview card-back-${weeklyMythic.cardBack.id}`}>
                      <div className="card-back-pattern"><div className="card-back-logo">5T</div></div>
                    </div>
                  </div>
                  <div className="shop-item-details" style={{ marginBottom: '10px' }}>
                    <h3 className="shop-item-name" style={{ fontSize: '0.9rem' }}>{weeklyMythic.cardBack.name}</h3>
                    <p className="shop-item-desc" style={{ fontSize: '0.7rem' }}>{weeklyMythic.cardBack.description}</p>
                    {isBackActive && (
                      <span style={{ display: 'inline-block', marginTop: '4px', fontSize: '0.68rem', fontWeight: 800, color: 'var(--color-cyan)' }}>
                        Active · {formatTrialRemaining(mythicBackMs)}
                      </span>
                    )}
                  </div>
                  <div className="shop-item-actions">
                    {isBackEquipped ? (
                      <span className="shop-status-equipped" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', justifyContent: 'center' }}>
                        Equipped (24h) <GameIcon name="check" size={13} />
                      </span>
                    ) : isBackActive ? (
                      <button
                        className="shop-btn-equip"
                        onClick={() => handleEquip({ ...weeklyMythic.cardBack, price: 0, type: 'cardBack' })}
                      >
                        Equip Mythic
                      </button>
                    ) : (
                      <button
                        className="shop-btn-buy buyable"
                        style={{ background: 'linear-gradient(135deg, #c084fc 0%, #8b5cf6 100%)', color: '#fff', fontSize: '0.78rem' }}
                        disabled={anyAdBusy}
                        onClick={() => void handleWatchMythicTrialAd('cardBack', weeklyMythic.cardBack.id, weeklyMythic.cardBack.name)}
                      >
                        {loadingTrialId === `cardBack:${weeklyMythic.cardBack.id}` ? 'Loading Ad...' : '▶ Unlock 24h (Ad)'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Weekly Mythic Table Felt */}
                <div className={`shop-item-card glass-panel ${isFeltEquipped ? 'equipped' : ''}`} style={{ padding: '12px' }}>
                  <div className="shop-item-preview" style={{ height: '90px', marginBottom: '8px' }}>
                    <div
                      className="shop-felt-preview"
                      style={{
                        width: '96px',
                        height: '58px',
                        borderRadius: '8px',
                        border: '2px solid rgba(251,191,36,0.35)',
                        background: weeklyMythic.tableFelt.previewGradient,
                        position: 'relative',
                        overflow: 'hidden',
                      }}
                    >
                      <div className="felt-label" style={{ position: 'absolute', bottom: '4px', left: 0, right: 0, fontSize: '0.6rem', textTransform: 'uppercase', color: 'rgba(255,255,255,0.75)', textAlign: 'center', fontWeight: 'bold' }}>Mythic Felt</div>
                    </div>
                  </div>
                  <div className="shop-item-details" style={{ marginBottom: '10px' }}>
                    <h3 className="shop-item-name" style={{ fontSize: '0.9rem' }}>{weeklyMythic.tableFelt.name}</h3>
                    <p className="shop-item-desc" style={{ fontSize: '0.7rem' }}>{weeklyMythic.tableFelt.description}</p>
                    {isFeltActive && (
                      <span style={{ display: 'inline-block', marginTop: '4px', fontSize: '0.68rem', fontWeight: 800, color: 'var(--color-cyan)' }}>
                        Active · {formatTrialRemaining(mythicFeltMs)}
                      </span>
                    )}
                  </div>
                  <div className="shop-item-actions">
                    {isFeltEquipped ? (
                      <span className="shop-status-equipped" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', justifyContent: 'center' }}>
                        Equipped (24h) <GameIcon name="check" size={13} />
                      </span>
                    ) : isFeltActive ? (
                      <button
                        className="shop-btn-equip"
                        onClick={() => handleEquip({ id: weeklyMythic.tableFelt.id, name: weeklyMythic.tableFelt.name, description: weeklyMythic.tableFelt.description, price: 0, type: 'tableFelt' })}
                      >
                        Equip Mythic
                      </button>
                    ) : (
                      <button
                        className="shop-btn-buy buyable"
                        style={{ background: 'linear-gradient(135deg, #c084fc 0%, #8b5cf6 100%)', color: '#fff', fontSize: '0.78rem' }}
                        disabled={anyAdBusy}
                        onClick={() => void handleWatchMythicTrialAd('tableFelt', weeklyMythic.tableFelt.id, weeklyMythic.tableFelt.name)}
                      >
                        {loadingTrialId === `tableFelt:${weeklyMythic.tableFelt.id}` ? 'Loading Ad...' : '▶ Unlock 24h (Ad)'}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}
        {activeTab === 'avatars' ? (
          <div style={{ display: 'flex', flexDirection: 'column', width: '100%' }}>
            <h3 className="shop-section-title-divider" style={{ margin: '0 0 16px 0' }}>Premium Avatars</h3>
            <div className="shop-items-grid">
              {ANIMATED_AVATARS.map((item) => renderShopItem(item))}
            </div>
          </div>
        ) : (
          <div className="shop-items-grid">
            {getCurrentItems().map((item) => renderShopItem(item))}
          </div>
        )}
      </div>
    </div>
  );
};
