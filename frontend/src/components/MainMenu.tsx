import React, { useState, useMemo, lazy, Suspense } from 'react';
import type { AiLevel } from '../utils/gameHelpers';
import { isLowEndDevice } from '../utils/gameHelpers';
import { savePersistentItem } from '../utils/persistentStorage';
import { getLocalStats, resetLocalStats, saveLocalStats, getMatchHistory } from '../utils/statsSystem';
import type { PlayerStats } from '../utils/statsSystem';
import { hasUnclaimedDaily, getDailyState, equipShopItem, initDailyState, isCardBackAccessible, getCardBackTrialRemainingMs, isTableFeltAccessible, getTableFeltTrialRemainingMs, getCurrentMythicWeeklySet } from '../utils/dailySystem';
import { soundEffects } from '../utils/soundEffects';
import { hapticTap, hapticSelection } from '../utils/haptics';
import { AvatarImage } from './AvatarImage';
import { GameIcon, type GameIconName } from './GameIcon';

const DailyPanel = lazy(() => import('./DailyPanel').then(m => ({ default: m.DailyPanel })));
const ShopPanel = lazy(() => import('./ShopPanel').then(m => ({ default: m.ShopPanel })));
const MultiplayerModal = lazy(() => import('./MultiplayerModal').then(m => ({ default: m.MultiplayerModal })));

interface MainMenuProps {
  onStartOffline: (settings: OfflineSettings) => void;
  onJoinOnline: (roomId: string, name: string) => void;
  onSpectateOnline?: (roomId: string, name: string) => void;
  onCreateOnline: (name: string, maxRounds: number) => void;
  onShowTutorial?: () => void;
  onRegisterBackButton?: (handler: (() => boolean) | null) => void;
  /** Called when matchmaking finds a game — navigates straight into the game table. */
  onFindMatchSuccess?: (gameId: string, name: string) => void;
  /** Runtime values injected from App so MultiplayerModal can open its own WS. */
  playerId?: string;
  apiBase?: string;
  wsUrl?: string;
}

export interface OfflineSettings {
  playerName: string;
  aiCount: number;
  aiLevel: AiLevel | 'MIXED';
  maxRounds: number;
}

type View = 'main' | 'offline' | 'online-join' | 'online-create' | 'settings' | 'stats' | 'daily' | 'shop' | 'rules' | 'privacy' | 'edit-profile' | 'history' | 'multiplayer';

interface ShopItem {
  id: string;
  name: string;
  description: string;
  price: number;
}

const CARD_BACKS: ShopItem[] = [
  { id: 'classic', name: 'Classic Red', description: 'The timeless standard layout', price: 0 },
  { id: 'neon', name: 'Neon Cyber', description: 'Vibrant glowing grid from the future', price: 840 },
  { id: 'holographic', name: 'Holographic Aura', description: 'Shimmering pastel rainbow shifting light', price: 1260 },
  { id: 'wood', name: 'Classic Wood', description: 'Ornate polished mahogany wood pattern', price: 1680 },
  { id: 'emerald', name: 'Emerald Forest', description: 'Rich green luxury marble with gold veins', price: 1680 },
  { id: 'amethyst', name: 'Amethyst Geode', description: 'Deep purple crystalline texture with shimmering light', price: 2100 },
  { id: 'ruby', name: 'Ruby Heart', description: 'Crimson red metallic plate with glowing heartbeat line', price: 2520 },
  { id: 'sapphire', name: 'Ocean Sapphire', description: 'Royal blue waves with silver accents', price: 2940 },
  { id: 'steampunk', name: 'Steampunk Brass', description: 'Ornate bronze gears and copper piping style', price: 3360 },
  { id: 'cyberpunk', name: 'Cyberpunk Glitch', description: 'Glitchy neon green and static lines', price: 4200 },
  { id: 'prism', name: 'Rainbow Prism', description: 'Shifting light spectrum and geometric shards', price: 5040 },
  { id: 'matrix', name: 'Matrix Code', description: 'Falling green digital rain code', price: 5880 },
  { id: 'lava', name: 'Volcanic Lava', description: 'Glowing orange molten magma flows', price: 6720 },
  { id: 'cosmic', name: 'Cosmic Nebula', description: 'Swirling starry galaxy background', price: 7560 },
  { id: 'gold', name: 'Golden Royal', description: 'Prestigious golden filigree and ornate details', price: 8400 },
  { id: 'obsidian', name: 'Dark Obsidian', description: 'Stealth charcoal texture with purple neon pulses', price: 10080 },
  { id: 'dragon_scale', name: 'Dragon Scale', description: 'Scaled fire-breathing red reptile armor plate', price: 12600 },
];



const CARTOON_AVATARS = [
  { id: 'none', name: 'None (Initials)' },
  { id: 'cat', name: 'Cat' },
  { id: 'fox', name: 'Fox (Week 1 · Day 5)' },
  { id: 'monkey', name: 'Monkey (Week 2 · Day 5)' },
  { id: 'panda', name: 'Panda (Week 3 · Day 5)' },
  { id: 'robot', name: 'Robot (Week 4 · Day 5)' },
  { id: 'unicorn', name: 'Unicorn (Week 5 · Day 5)' },
  { id: 'dragon', name: 'Dragon (Week 6 · Day 5)' },
  { id: 'alien', name: 'Alien (Week 7 · Day 5)' },
  // Shop animated pictures
  { id: 'neon_matrix', name: 'Matrix Cyber (Shop)' },
  { id: 'cosmic_vortex', name: 'Cosmic Vortex (Shop)' },
  { id: 'cyber_skull', name: 'Glitch Skull (Shop)' },
  { id: 'retro_wave', name: 'Retrowave Sun (Shop)' },
];

const TABLE_FELTS = [
  { id: 'emerald_green', name: 'Emerald Green', description: 'Classic velvet card-table felt background' },
  { id: 'royal_blue', name: 'Royal Blue', description: 'Deep prestige royal blue felt background' },
  { id: 'cyber_purple', name: 'Cyber Purple', description: 'Vibrant neon purple futuristic felt background' },
];

// Toggle Switch Component
const Toggle: React.FC<{ checked: boolean; onChange: (v: boolean) => void; id: string }> = ({ checked, onChange, id }) => (
  <label htmlFor={id} className="mm-toggle">
    <input id={id} type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
    <span className="mm-toggle-track">
      <span className="mm-toggle-thumb" />
    </span>
  </label>
);

// Card-style select option
const PickerRow: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="mm-picker-row">
    <span className="mm-picker-label">{label}</span>
    <div className="mm-picker-options">{children}</div>
  </div>
);

// SVG Win Rate Sparkline Chart Component (No libraries needed)
const WinRateSparkline: React.FC = () => {
  const historyList = useMemo(() => [...getMatchHistory()].reverse(), []); // Chronological order (oldest first)
  if (historyList.length < 2) {
    return (
      <div className="glass-panel" style={{
        padding: '16px', background: 'rgba(255,255,255,0.01)', border: '1px dashed rgba(255,255,255,0.1)',
        borderRadius: '12px', marginTop: '16px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '100px'
      }}>
        <span style={{ display: 'inline-flex', marginBottom: '6px' }}><GameIcon name="chart-up" size={24} /></span>
        <span style={{ fontSize: '0.78rem', color: 'var(--color-text-muted)', textAlign: 'center', maxWidth: '200px', lineHeight: 1.4 }}>
          Play 2 or more matches to view your win rate trend sparkline!
        </span>
      </div>
    );
  }

  // Calculate cumulative win rates
  let winsCount = 0;
  const dataPoints = historyList.map((entry, index) => {
    if (entry.isWin) winsCount++;
    return (winsCount / (index + 1)) * 100;
  });

  // SVG dimensions
  const width = 240;
  const height = 65;
  const padding = 6;

  // Map data points to SVG coordinates
  const points = dataPoints.map((val, idx) => {
    const x = padding + (idx / (dataPoints.length - 1)) * (width - padding * 2);
    // Invert Y axis: 100% win rate is at Y=padding, 0% is at Y=height-padding
    const y = height - padding - (val / 100) * (height - padding * 2);
    return { x, y, value: val };
  });

  const pathD = points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaD = `${pathD} L ${points[points.length - 1].x.toFixed(1)} ${height - padding} L ${points[0].x.toFixed(1)} ${height - padding} Z`;

  const startWinRate = dataPoints[0];
  const currentWinRate = dataPoints[dataPoints.length - 1];
  const isUp = currentWinRate >= startWinRate;

  return (
    <div className="glass-panel" style={{
      padding: '16px', background: 'rgba(255,255,255,0.01)', border: '1px solid rgba(255,255,255,0.06)',
      borderRadius: '12px', marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '8px'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '0.72rem', textTransform: 'uppercase', letterSpacing: '0.5px', color: 'var(--color-text-muted)', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
          <GameIcon name="chart-up" size={14} /> Win Rate Trend
        </span>
        <span style={{ fontSize: '0.8rem', fontWeight: 800, color: isUp ? 'var(--color-green)' : 'var(--color-red)', display: 'flex', alignItems: 'center', gap: '3px' }}>
          {isUp ? '▲' : '▼'} {Math.round(currentWinRate)}%
        </span>
      </div>
      <div style={{ position: 'relative', width: '100%', height: `${height}px`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <svg width="100%" height="100%" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" style={{ overflow: 'visible' }}>
          <defs>
            <linearGradient id="sparklineGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--color-cyan)" stopOpacity="0.25" />
              <stop offset="100%" stopColor="var(--color-cyan)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <line x1={padding} y1={height / 2} x2={width - padding} y2={height / 2} stroke="rgba(255,255,255,0.04)" strokeDasharray="3,3" />
          <path d={areaD} fill="url(#sparklineGrad)" />
          <path d={pathD} fill="none" stroke="var(--color-cyan)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx={points[0].x} cy={points[0].y} r="3.5" fill="#fff" stroke="var(--color-cyan)" strokeWidth="1.5" />
          <circle cx={points[points.length - 1].x} cy={points[points.length - 1].y} r="4.5" fill="var(--color-cyan)" />
        </svg>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.62rem', color: 'rgba(255,255,255,0.3)', fontWeight: 700 }}>
        <span>Start ({Math.round(startWinRate)}%)</span>
        <span>{dataPoints.length} Matches</span>
      </div>
    </div>
  );
};

export const MainMenu: React.FC<MainMenuProps> = ({
  onStartOffline,
  onJoinOnline,
  onSpectateOnline,
  onCreateOnline,
  onShowTutorial,
  onRegisterBackButton,
  onFindMatchSuccess,
  playerId = '',
  apiBase = '',
  wsUrl = '',
}) => {
  const [view, setView] = useState<View>('main');
  const [playerName, setPlayerName] = useState<string>(() => localStorage.getItem('tickPlayerName') || '');
  const [tempPlayerName, setTempPlayerName] = useState<string>('');

  const [tempCardBack, setTempCardBack] = useState<string>('classic');
  const [aiCount, setAiCount] = useState<number>(3);
  const [aiLevel, setAiLevel] = useState<AiLevel>('MEDIUM');
  const [maxRounds, setMaxRounds] = useState<number>(10);
  const [roomId, setRoomId] = useState<string>('');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => localStorage.getItem('soundEnabled') !== 'false');
  const [vibrationEnabled, setVibrationEnabled] = useState<boolean>(() => localStorage.getItem('vibrationEnabled') !== 'false');
  const [batterySaverEnabled, setBatterySaverEnabled] = useState<boolean>(() => {
    const saved = localStorage.getItem('batterySaverEnabled');
    return saved !== null ? saved === 'true' : isLowEndDevice();
  });
  const [cardGlowEnabled, setCardGlowEnabled] = useState<boolean>(() => localStorage.getItem('cardGlowEnabled') !== 'false');
  const [animIn, setAnimIn] = useState(true);
  const [hasDailyNotif, setHasDailyNotif] = useState<boolean>(() => hasUnclaimedDaily());

  const [selectedAvatarPic, setSelectedAvatarPic] = useState<string>(() => localStorage.getItem('selected_avatar_pic') || 'none');
  const [tempAvatarPic, setTempAvatarPic] = useState<string>('none');
  const [tempTableFelt, setTempTableFelt] = useState<string>('emerald_green');
  const [coins, setCoins] = useState<number>(() => getDailyState().coins);

  const [stats, setStats] = useState<PlayerStats>(() => getLocalStats());
  const [activeTab, setActiveTab] = useState<'main' | 'me'>('main');
  const [showResetConfirm, setShowResetConfirm] = useState<boolean>(false);

  const getPlayerTier = (wins: number): { icon: GameIconName; title: string; color: string; glow: string } => {
    if (wins >= 100) {
      return { icon: 'crown', title: 'Five Cards Legend', color: 'var(--color-gold)', glow: '0 0 8px var(--color-gold-glow)' };
    } else if (wins >= 50) {
      return { icon: 'diamond', title: 'Grandmaster', color: '#c084fc', glow: '0 0 8px rgba(192, 132, 252, 0.5)' };
    } else if (wins >= 25) {
      return { icon: 'trophy', title: 'Master Tactician', color: 'var(--color-cyan)', glow: '0 0 8px var(--color-cyan-glow)' };
    } else if (wins >= 10) {
      return { icon: 'sparkles', title: 'Elite Challenger', color: '#fbbf24', glow: '0 0 8px rgba(251, 191, 36, 0.4)' };
    } else if (wins >= 3) {
      return { icon: 'shield', title: 'Rising Star', color: '#cbd5e1', glow: 'none' };
    } else {
      return { icon: 'seedling', title: 'Rookie Competitor', color: '#94a3b8', glow: 'none' };
    }
  };

  const tier = getPlayerTier(stats.winsTotal);

  const navigate = React.useCallback((v: View) => {
    hapticTap();
    setAnimIn(false);
    setTimeout(() => {
      setView(v);
      setAnimIn(true);
      if (v === 'edit-profile') {
        const ds = getDailyState();
        setTempPlayerName(localStorage.getItem('tickPlayerName') || 'Player');

        setTempCardBack(ds.selectedCardBack || 'classic');
        setTempAvatarPic(localStorage.getItem('selected_avatar_pic') || 'none');
        setTempTableFelt(ds.selectedTableFelt || 'emerald_green');
      }
      if (v === 'settings') {
        const savedBat = localStorage.getItem('batterySaverEnabled');
        setBatterySaverEnabled(savedBat !== null ? savedBat === 'true' : isLowEndDevice());
      }
      if (v === 'main') {
        initDailyState();
        setHasDailyNotif(hasUnclaimedDaily());
        setCoins(getDailyState().coins);
        setSelectedAvatarPic(localStorage.getItem('selected_avatar_pic') || 'none');
      }
      if (v === 'online-create') {
        if (maxRounds !== 3 && maxRounds !== 10 && maxRounds !== 20 && maxRounds !== 30) {
          setMaxRounds(10);
        }
      }
      if (v === 'offline') {
        if (maxRounds !== 3 && maxRounds !== 5 && maxRounds !== 10 && maxRounds !== 20) {
          setMaxRounds(10);
        }
      }
    }, 180);
  }, [maxRounds]);

  const refreshMainMenuState = () => {
    setHasDailyNotif(hasUnclaimedDaily());

    setSelectedAvatarPic(localStorage.getItem('selected_avatar_pic') || 'none');
    setCoins(getDailyState().coins);
  };

  React.useEffect(() => {
    const syncDaily = () => {
      const ds = initDailyState();
      setCoins(ds.coins);
      setHasDailyNotif(hasUnclaimedDaily());
    };
    syncDaily();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncDaily();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  React.useEffect(() => {
    if (onRegisterBackButton) {
      onRegisterBackButton(() => {
        if (view === 'main') {
          if (activeTab === 'me') {
            setActiveTab('main');
            return true;
          }
          return false;
        } else if (
          view === 'offline' ||
          view === 'multiplayer' ||
          view === 'settings' ||
          view === 'stats' ||
          view === 'history' ||
          view === 'daily' ||
          view === 'shop' ||
          view === 'rules' ||
          view === 'edit-profile'
        ) {
          navigate('main');
          return true;
        } else if (view === 'online-create' || view === 'online-join') {
          navigate('multiplayer');
          return true;
        } else if (view === 'privacy') {
          navigate('settings');
          return true;
        }
        return false;
      });
    }
    return () => {
      if (onRegisterBackButton) {
        onRegisterBackButton(null);
      }
    };
  }, [view, activeTab, navigate, onRegisterBackButton]);

  const handleSaveProfile = async () => {
    const trimmed = tempPlayerName.trim();
    if (!trimmed) return;

    setPlayerName(trimmed);
    await savePersistentItem('tickPlayerName', trimmed);
    localStorage.setItem('tickPlayerName', trimmed);

    const updatedStats = { ...stats, name: trimmed };
    saveLocalStats(updatedStats);
    setStats(updatedStats);

    equipShopItem('avatar', 'none');
    equipShopItem('cardBack', tempCardBack);
    equipShopItem('tableFelt', tempTableFelt);

    localStorage.setItem('selected_avatar_pic', tempAvatarPic);
    setSelectedAvatarPic(tempAvatarPic);

    soundEffects.playWin();
    navigate('main');
  };

  const handleStartOffline = () => {
    savePersistentItem('tickPlayerName', playerName);
    onStartOffline({ playerName: playerName || 'Player', aiCount, aiLevel, maxRounds });
  };

  const handleJoinOnline = () => {
    if (!roomId.trim() || !playerName.trim()) return;
    savePersistentItem('tickPlayerName', playerName);
    onJoinOnline(roomId.trim().toUpperCase(), playerName);
  };

  const handleSpectateOnline = () => {
    if (!roomId.trim() || !playerName.trim()) return;
    savePersistentItem('tickPlayerName', playerName);
    if (onSpectateOnline) {
      onSpectateOnline(roomId.trim().toUpperCase(), playerName);
    }
  };

  const handleCreateOnline = () => {
    if (!playerName.trim()) return;
    savePersistentItem('tickPlayerName', playerName);
    onCreateOnline(playerName, maxRounds);
  };

  const handleSaveSettings = async () => {
    await savePersistentItem('soundEnabled', soundEnabled ? 'true' : 'false');
    await savePersistentItem('vibrationEnabled', vibrationEnabled ? 'true' : 'false');
    await savePersistentItem('batterySaverEnabled', batterySaverEnabled ? 'true' : 'false');
    await savePersistentItem('cardGlowEnabled', cardGlowEnabled ? 'true' : 'false');
    localStorage.setItem('cardGlowEnabled', cardGlowEnabled ? 'true' : 'false');
    if (batterySaverEnabled) document.body.classList.add('battery-saver');
    else document.body.classList.remove('battery-saver');
    navigate('main');
  };

  return (
    <div className={`mm-root mm-view-${view} ${view !== 'rules' && view !== 'privacy' ? 'mm-no-scroll' : ''}`}>
      {/* Animated background orbs */}
      <div className="mm-orb mm-orb-1" />
      <div className="mm-orb mm-orb-2" />
      <div className="mm-orb mm-orb-3" />

      {/* Global Top-Right Coins Display */}
      {view !== 'daily' && view !== 'shop' && view !== 'settings' && view !== 'stats' && view !== 'history' && view !== 'rules' && view !== 'privacy' && view !== 'edit-profile' && !(view === 'main' && activeTab === 'me') && (
        <div className="mm-global-coins">
          <div className="daily-coins-pill" style={{ background: 'rgba(251,191,36,0.08)' }}>
            <GameIcon name="coin" size={16} />
            <span className="daily-coins-val">{coins.toLocaleString()}</span>
          </div>
        </div>
      )}

      {/* Global Top-Left Settings Gear Button */}
      {view === 'main' && activeTab === 'main' && (
        <div className="mm-global-settings">
          <button 
            className="mm-settings-btn" 
            onClick={() => navigate('settings')}
            title="Settings"
          >
            <GameIcon name="settings" size={20} />
          </button>
        </div>
      )}

      <div className={`mm-scene ${animIn ? 'mm-fade-in' : 'mm-fade-out'}`}>

        {/* ── MAIN VIEW ─────────────────────────────────────── */}
        {view === 'main' && (
          <>
            <div className="mm-main-layout">

              {/* Left panel: Profile card */}
              <aside className={`mm-profile-panel glass-panel ${activeTab === 'me' ? 'mobile-visible' : 'mobile-hidden'}`}>
                <h2 className="mm-mobile-tab-header">Me</h2>
                
                {/* Profile Initials/Avatar */}
                <div className="mm-avatar-ring" style={{ width: '64px', height: '64px', borderRadius: '50%', border: '2.5px solid var(--color-cyan)', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
                  <span className="mm-avatar-crest" style={{ fontSize: '2rem', fontWeight: 900, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' }}>
                    <AvatarImage picId={selectedAvatarPic} name={playerName || stats.name || 'Player'} className="mm-avatar-img" />
                  </span>
                  {stats.winStreakCurrent >= 2 && <span className="mm-avatar-streak"><GameIcon name="flame" size={13} /></span>}
                </div>

                {/* Player info */}
                <div className="mm-profile-name-container" style={{ display: 'flex', alignItems: 'center', gap: '8px', justifyContent: 'center', margin: '4px 0 12px 0' }}>
                  <div className="mm-profile-name" style={{ margin: 0 }}>{playerName || stats.name || 'Player'}</div>
                  <button 
                    className="mm-profile-edit-btn" 
                    onClick={() => navigate('edit-profile')} 
                    title="Edit Profile"
                    style={{ background: 'none', border: 'none', color: 'var(--color-cyan)', cursor: 'pointer', fontSize: '1rem', padding: '4px', display: 'flex', alignItems: 'center', transition: 'transform 0.15s ease' }}
                  >
                    <GameIcon name="edit" size={14} />
                  </button>
                </div>
                <div className="mm-profile-mmr" style={{ marginBottom: '14px', textTransform: 'uppercase', letterSpacing: '0.5px', color: tier.color, textShadow: tier.glow, fontWeight: 800 }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', justifyContent: 'center' }}>
                    <GameIcon name={tier.icon} size={14} color={tier.color} />
                    <span>{tier.title}</span>
                  </span>
                </div>



                {/* Stats row */}
                <div className="mm-stats-row">
                  <div className="mm-stat-chip">
                    <span className="mm-stat-val">{stats.gamesPlayedTotal}</span>
                    <span className="mm-stat-key">Games</span>
                  </div>
                  <div className="mm-stat-chip">
                    <span className="mm-stat-val" style={{ color: '#34d399' }}>
                      {stats.gamesPlayedTotal > 0 ? Math.round((stats.winsTotal / stats.gamesPlayedTotal) * 100) : 0}%
                    </span>
                    <span className="mm-stat-key">Win Rate</span>
                  </div>
                  {stats.winStreakCurrent >= 2 && (
                    <div className="mm-stat-chip">
                      <span className="mm-stat-val" style={{ color: '#f97316', display: 'inline-flex', alignItems: 'center', gap: '3px', justifyContent: 'center' }}><GameIcon name="flame" size={14} />{stats.winStreakCurrent}</span>
                      <span className="mm-stat-key">Streak</span>
                    </div>
                  )}
                </div>

                {/* Me Menu List */}
                <div className="mm-me-menu-list">
                  <button 
                    className="mm-me-menu-item" 
                    onClick={() => navigate('edit-profile')}
                  >
                    <span className="mm-me-menu-icon"><GameIcon name="edit" size={18} /></span>
                    <span className="mm-me-menu-label">Edit Profile</span>
                    <span className="mm-me-menu-arrow">›</span>
                  </button>

                  <button 
                    className="mm-me-menu-item" 
                    onClick={() => navigate('stats')}
                  >
                    <span className="mm-me-menu-icon"><GameIcon name="stats" size={18} /></span>
                    <span className="mm-me-menu-label">Stats</span>
                    <span className="mm-me-menu-arrow">›</span>
                  </button>

                  <button 
                    className="mm-me-menu-item" 
                    onClick={() => navigate('history')}
                  >
                    <span className="mm-me-menu-icon"><GameIcon name="history" size={18} /></span>
                    <span className="mm-me-menu-label">Match History</span>
                    <span className="mm-me-menu-arrow">›</span>
                  </button>

                  <button 
                    className="mm-me-menu-item" 
                    onClick={() => navigate('rules')}
                  >
                    <span className="mm-me-menu-icon"><GameIcon name="scroll" size={18} /></span>
                    <span className="mm-me-menu-label">Game Rules</span>
                    <span className="mm-me-menu-arrow">›</span>
                  </button>
                </div>
              </aside>

              {/* Right panel: Game actions */}
              <main className={`mm-actions-panel ${activeTab === 'main' ? 'mobile-visible' : 'mobile-hidden'}`}>

                {/* Logo */}
                <div className="mm-logo-block">
                  <div className="mm-logo-cards">
                    <div className="mm-logo-card c1"><GameIcon name="cards" size="0.85em" /></div>
                    <div className="mm-logo-card c2">5</div>
                    <div className="mm-logo-card c3"><GameIcon name="cards" size="0.85em" /></div>
                  </div>
                  <h1 className="mm-title">5 Cards</h1>
                  <p className="mm-tagline">Traditional Indian Card Game</p>
                </div>

                {/* Action buttons */}
                <div className="mm-action-grid">
                  <button className="mm-action-btn primary" onClick={() => navigate('offline')}>
                    <span className="mm-action-icon"><GameIcon name="bot" size={26} /></span>
                    <div className="mm-action-text">
                      <span className="mm-action-title">Play vs AI</span>
                      <span className="mm-action-desc">Single player vs bots</span>
                    </div>
                    <span className="mm-action-arrow">›</span>
                  </button>

                  <button className="mm-action-btn secondary" onClick={() => navigate('multiplayer')}>
                    <span className="mm-action-icon"><GameIcon name="globe" size={26} /></span>
                    <div className="mm-action-text">
                      <span className="mm-action-title">Multiplayer</span>
                      <span className="mm-action-desc">Global match or private room</span>
                    </div>
                    <span className="mm-action-arrow">›</span>
                  </button>

                  <button className="mm-action-btn ghost" onClick={onShowTutorial}>
                    <span className="mm-action-icon"><GameIcon name="book" size={26} /></span>
                    <div className="mm-action-text">
                      <span className="mm-action-title">How to Play</span>
                      <span className="mm-action-desc">Learn the rules</span>
                    </div>
                    <span className="mm-action-arrow">›</span>
                  </button>
                </div>
              </main>
            </div>

          </>
        )}

        {/* ── OFFLINE SETUP ─────────────────────────────────── */}
        {view === 'offline' && (
          <div className="mm-form-panel glass-panel">
            <button className="mm-back-btn" onClick={() => navigate('main')}>← Back</button>
            <div className="mm-form-header">
              <span className="mm-form-icon"><GameIcon name="bot" size={34} /></span>
              <h2 className="mm-form-title">Play vs AI</h2>
              <p className="mm-form-desc">Set up your offline game</p>
            </div>

            <div className="mm-form-body">
              <div className="mm-field">
                <label className="mm-field-label">Your Name</label>
                <input
                  className="mm-input"
                  type="text"
                  value={playerName}
                  onChange={e => {
                    const newName = e.target.value;
                    setPlayerName(newName);
                    localStorage.setItem('tickPlayerName', newName);
                    setStats(prev => ({ ...prev, name: newName }));
                  }}
                  placeholder="Enter your name"
                  maxLength={20}
                />
              </div>

              <PickerRow label="AI Opponents">
                {[1, 2, 3, 4, 5].map(n => (
                  <button
                    key={n}
                    className={`mm-chip ${aiCount === n ? 'active' : ''}`}
                    onClick={() => setAiCount(n)}
                  >
                    {n}
                  </button>
                ))}
              </PickerRow>

              <PickerRow label="AI Difficulty">
                {(['EASY', 'MEDIUM', 'HARD'] as const).map(lvl => (
                  <button
                    key={lvl}
                    className={`mm-chip ${aiLevel === lvl ? 'active' : ''}`}
                    onClick={() => {
                      hapticSelection();
                      setAiLevel(lvl);
                    }}
                  >
                    {lvl === 'EASY' ? 'Easy' : lvl === 'MEDIUM' ? 'Medium' : 'Hard'}
                  </button>
                ))}
              </PickerRow>

              <PickerRow label="Rounds">
                {([3, 5, 10, 20] as const).map(r => (
                  <button
                    key={r}
                    className={`mm-chip ${maxRounds === r ? 'active' : ''}`}
                    onClick={() => setMaxRounds(r)}
                  >
                    {r}{r === 3 ? <> <GameIcon name="bolt" size={13} /></> : null}
                  </button>
                ))}
              </PickerRow>
            </div>

            <button className="mm-cta-btn" onClick={handleStartOffline} disabled={!playerName.trim()}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', justifyContent: 'center' }}>
                <span>Start Game</span>
                <GameIcon name="rocket" size={16} />
              </span>
            </button>
          </div>
        )}

        {/* ── MULTIPLAYER HUB ───────────────────────────────── */}
        {view === 'multiplayer' && (
          <Suspense fallback={null}>
            <MultiplayerModal
              playerName={playerName}
              playerId={playerId}
              apiBase={apiBase}
              wsUrl={wsUrl}
              onFindMatchSuccess={(gameId) => {
                if (onFindMatchSuccess) onFindMatchSuccess(gameId, playerName);
              }}
              onCreateRoom={() => navigate('online-create')}
              onJoinRoom={() => navigate('online-join')}
              onBack={() => navigate('main')}
            />
          </Suspense>
        )}

        {/* ── CREATE ROOM ───────────────────────────────────── */}
        {view === 'online-create' && (
          <div className="mm-form-panel glass-panel">
            <button className="mm-back-btn" onClick={() => navigate('multiplayer')}>← Back</button>
            <div className="mm-form-header">
              <span className="mm-form-icon"><GameIcon name="home" size={34} /></span>
              <h2 className="mm-form-title">Create Room</h2>
              <p className="mm-form-desc">Choose your game settings</p>
            </div>

            <div className="mm-form-body">
              <PickerRow label="Rounds">
                {([3, 10, 20, 30] as const).map(r => (
                  <button
                    key={r}
                    className={`mm-chip ${maxRounds === r ? 'active' : ''}`}
                    onClick={() => setMaxRounds(r)}
                  >
                    {r}{r === 3 ? <> <GameIcon name="bolt" size={13} /></> : null}
                  </button>
                ))}
              </PickerRow>
            </div>

            <button className="mm-cta-btn" onClick={handleCreateOnline}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', justifyContent: 'center' }}>
                <span>Create &amp; Join Lobby</span>
                <GameIcon name="gamepad" size={17} />
              </span>
            </button>
          </div>
        )}

        {/* ── JOIN ROOM ─────────────────────────────────────── */}
        {view === 'online-join' && (
          <div className="mm-form-panel glass-panel">
            <button className="mm-back-btn" onClick={() => navigate('multiplayer')}>← Back</button>
            <div className="mm-form-header">
              <span className="mm-form-icon"><GameIcon name="key" size={34} /></span>
              <h2 className="mm-form-title">Join Room</h2>
              <p className="mm-form-desc">Enter the 6-character room code</p>
            </div>

            <div className="mm-form-body">
              <div className="mm-field">
                <label className="mm-field-label">Room Code</label>
                <input
                  className="mm-input mm-room-code-input"
                  type="text"
                  value={roomId}
                  onChange={e => setRoomId(e.target.value.toUpperCase())}
                  placeholder="ABCDEF"
                  maxLength={6}
                />
              </div>
            </div>

            <div className="mm-spectate-buttons-container" style={{ display: 'flex', gap: '12px', width: '100%', marginTop: '16px' }}>
              <button className="mm-cta-btn mm-btn-spectate" style={{ flex: 1, margin: 0, backgroundColor: 'rgba(0,255,240,0.05)', border: '2px solid var(--color-cyan)', color: 'var(--color-cyan)', boxShadow: '0 0 10px rgba(0,255,240,0.1)' }} onClick={handleSpectateOnline} disabled={roomId.length < 4}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                  <span>Spectate</span>
                  <GameIcon name="eye" size={16} />
                </span>
              </button>
              <button className="mm-cta-btn" style={{ flex: 1, margin: 0 }} onClick={handleJoinOnline} disabled={roomId.length < 4}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                  <span>Join Room</span>
                  <GameIcon name="rocket" size={16} />
                </span>
              </button>
            </div>

          </div>
        )}

        {view === 'settings' && (
          <div className="mm-form-panel glass-panel">
            <button className="mm-back-btn" onClick={() => navigate('main')}>← Back</button>
            <div className="mm-form-header" style={{ marginBottom: '20px' }}>
              <span className="mm-form-icon"><GameIcon name="settings" size={34} /></span>
              <h2 className="mm-form-title">Settings</h2>
            </div>

            <div className="mm-settings-list">
              <div className="mm-setting-row">
                <div className="mm-setting-info">
                  <span className="mm-setting-name" style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}><GameIcon name="sound" size={16} /> Sound Effects</span>
                </div>
                <Toggle id="snd" checked={soundEnabled} onChange={(v) => { setSoundEnabled(v); savePersistentItem('soundEnabled', v ? 'true' : 'false'); }} />
              </div>
              <div className="mm-setting-row">
                <div className="mm-setting-info">
                  <span className="mm-setting-name" style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}><GameIcon name="vibrate" size={16} /> Vibration</span>
                </div>
                <Toggle id="vib" checked={vibrationEnabled} onChange={(v) => { setVibrationEnabled(v); savePersistentItem('vibrationEnabled', v ? 'true' : 'false'); }} />
              </div>
              <div className="mm-setting-row">
                <div className="mm-setting-info">
                  <span className="mm-setting-name" style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}><GameIcon name="battery" size={16} /> Battery Saver</span>
                  <span className="mm-setting-hint">Reduces animations</span>
                </div>
                <Toggle id="bat" checked={batterySaverEnabled} onChange={(v) => { setBatterySaverEnabled(v); savePersistentItem('batterySaverEnabled', v ? 'true' : 'false'); document.body.classList.toggle('battery-saver', v); }} />
              </div>
              <div className="mm-setting-row">
                <div className="mm-setting-info">
                  <span className="mm-setting-name" style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}><GameIcon name="sparkles" size={16} /> Card Glow Effects</span>
                  <span className="mm-setting-hint">Glow for Jokers and matches</span>
                </div>
                <Toggle id="glw" checked={cardGlowEnabled} onChange={(v) => { setCardGlowEnabled(v); savePersistentItem('cardGlowEnabled', v ? 'true' : 'false'); localStorage.setItem('cardGlowEnabled', v ? 'true' : 'false'); }} />
              </div>
              <div className="mm-setting-row">
                <div className="mm-setting-info">
                  <span className="mm-setting-name" style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}><GameIcon name="book" size={16} /> Tutorial</span>
                </div>
                <button className="mm-mini-btn" onClick={onShowTutorial}>Show Guide</button>
              </div>
              <div className="mm-setting-row">
                <div className="mm-setting-info">
                  <span className="mm-setting-name" style={{ display: 'inline-flex', alignItems: 'center', gap: '7px' }}><GameIcon name="lock" size={16} /> Privacy Policy</span>
                  <span className="mm-setting-hint">Data, permissions &amp; security</span>
                </div>
                <button className="mm-mini-btn" onClick={() => navigate('privacy')}>View</button>
              </div>
            </div>

            <button className="mm-cta-btn" style={{ marginTop: '24px' }} onClick={handleSaveSettings}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
                <span>Save Settings</span>
                <GameIcon name="check" size={16} />
              </span>
            </button>
          </div>
        )}

        {/* ── PRIVACY POLICY ──────────────────────────── */}
        {view === 'privacy' && (
          <div className="mm-rules-panel glass-panel" style={{ width: 'min(600px, 96vw)', maxHeight: 'calc(100dvh - 40px)', flex: 'none', margin: 'auto' }}>
            <button className="mm-back-btn" onClick={() => navigate('settings')} style={{ marginBottom: '16px' }}>← Back</button>
            <h3 className="mm-rules-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><GameIcon name="lock" size={20} /> Privacy Policy</h3>
            <div className="mm-rules-scroll">
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="shield" size={16} /> Overview</div>
                <p>Five Cards (<code>com.yuvina.app</code>) respects your privacy. This policy explains what gameplay data and device permissions the app uses.</p>
              </div>
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="user" size={16} /> Profile &amp; Game Statistics</div>
                <p>Your chosen display name, generated player ID, match history, win streaks, daily progress, and cosmetic unlocks are stored locally on your device and synced over HTTPS to preserve your statistics.</p>
              </div>
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="globe" size={16} /> Multiplayer &amp; Chat</div>
                <p>When playing online, room codes, card actions, emoji reactions, and in-game chat messages are transmitted over encrypted WebSocket/HTTPS connections only to coordinate active matches.</p>
              </div>
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="megaphone" size={16} /> Voice Chat (Microphone)</div>
                <p>Microphone access is strictly optional and used only for peer-to-peer WebRTC voice chat when you enable or unmute voice inside a multiplayer match. Audio is never recorded or stored on our servers.</p>
              </div>
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="bell" size={16} /> Notifications &amp; Advertising</div>
                <p>Optional daily play reminders are scheduled locally on your device. Five Cards uses Google AdMob for optional rewarded coin videos and light post-match ads, which may use your device's Advertising ID in accordance with Google's privacy policy. We never sell your data.</p>
              </div>
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="trash" size={16} /> Your Control</div>
                <p>You can clear local statistics and match history anytime in <strong>Me → Statistics → Reset Statistics</strong>, or uninstall the app to remove all local data.</p>
              </div>
            </div>
          </div>
        )}

        {/* ── GAME RULES ──────────────────────────────── */}
        {view === 'rules' && (
          <div className="mm-rules-panel glass-panel" style={{ width: 'min(600px, 96vw)', maxHeight: 'calc(100vh - 40px)', flex: 'none', margin: 'auto' }}>
            <button className="mm-back-btn" onClick={() => navigate('main')} style={{ marginBottom: '16px' }}>← Back</button>
            <h3 className="mm-rules-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><GameIcon name="scroll" size={20} /> Game Rules</h3>
            <div className="mm-rules-scroll">
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="target" size={16} /> Objective</div>
                <p>Minimize the points in your hand. The player with the lowest total score at the end of all rounds wins.</p>
              </div>
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="joker" size={16} /> Joker System</div>
                <p>A card is revealed at the start of each round — its rank becomes the <strong>Joker Rank</strong>. All cards of that rank + 2 printed Jokers are worth <strong>0 points</strong>.</p>
              </div>
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="cards" size={16} /> Card Values</div>
                <p>Jokers = 0 pts · Aces = 1 pt · Numbers 2-10 = face value · J/Q/K = 11/12/13 pts</p>
              </div>
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="refresh" size={16} /> Turn Actions</div>
                <p>On your turn: either declare "5 Cards" (Tick) at the start, or discard one or more cards of the same rank and draw one from the pile.</p>
              </div>
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="bolt" size={16} /> Matching Rule</div>
                <p>If your discarded card's rank matches the top of the discard pile, you skip drawing — your hand shrinks!</p>
              </div>
              <div className="mm-rule-block">
                <div className="mm-rule-heading" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="megaphone" size={16} /> Declaring Tick</div>
                <p><strong>Correct:</strong> Lowest hand = 0 pts. <strong>Wrong:</strong> 80-point penalty for you, 0 pts for the actual lowest player.</p>
              </div>
            </div>
          </div>
        )}

        {/* ── STATS VIEW ─────────────────────────────────────── */}
        {view === 'stats' && (
          <div className="mm-stats-page">
            {/* Sticky Header */}
            <div className="mm-stats-page-header">
              <button className="mm-back-btn mm-stats-back" onClick={() => navigate('main')}>← Back</button>
              <div className="mm-stats-page-title-wrap">
                <span className="mm-stats-page-icon"><GameIcon name="stats" size={22} /></span>
                <h2 className="mm-stats-page-title">Statistics</h2>
              </div>
              <div style={{ width: 60 }} />
            </div>

            {/* Scrollable Body */}
            <div className="mm-stats-body">

              {/* Hero Stats Bar */}
              <div className="mm-stats-hero-bar">
                <div className="mm-stats-hero-item">
                  <span className="mm-stats-hero-val">{stats.gamesPlayedTotal}</span>
                  <span className="mm-stats-hero-key">Matches</span>
                </div>
                <div className="mm-stats-hero-divider" />
                <div className="mm-stats-hero-item">
                  <span className="mm-stats-hero-val" style={{ color: '#22d3ee' }}>
                    {stats.gamesPlayedTotal > 0 ? Math.round((stats.winsTotal / stats.gamesPlayedTotal) * 100) : 0}%
                  </span>
                  <span className="mm-stats-hero-key">Win Rate</span>
                </div>
                <div className="mm-stats-hero-divider" />
                <div className="mm-stats-hero-item">
                  <span className="mm-stats-hero-val" style={{ color: '#fbbf24' }}>{stats.winsTotal}</span>
                  <span className="mm-stats-hero-key">Victories</span>
                </div>
                <div className="mm-stats-hero-divider" />
                <div className="mm-stats-hero-item">
                  <span className="mm-stats-hero-val" style={{ color: '#fb923c' }}>{stats.winStreakBest}</span>
                  <span className="mm-stats-hero-key">Best Streak</span>
                </div>
              </div>

              {/* Win Rate Sparkline */}
              <div className="mm-stats-section-card">
                <div className="mm-stats-section-label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="chart-up" size={15} /> Performance Trend</div>
                <WinRateSparkline />
              </div>

              {/* Mode Split */}
              <div className="mm-stats-section-label-standalone" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="gamepad" size={15} /> Mode Statistics</div>
              <div className="mm-stats-mode-row">
                <div className="mm-stats-mode-card">
                  <div className="mm-stats-mode-header">
                    <span className="mm-stats-mode-icon"><GameIcon name="bot" size={20} /></span>
                    <span className="mm-stats-mode-name">Vs AI</span>
                  </div>
                  <div className="mm-stats-mode-rows">
                    <div className="mm-stats-mode-row-item"><span>Played</span><strong>{stats.gamesPlayedOffline}</strong></div>
                    <div className="mm-stats-mode-row-item"><span>Wins</span><strong>{stats.winsOffline}</strong></div>
                    <div className="mm-stats-mode-row-item"><span>Win Rate</span><strong style={{ color: '#34d399' }}>{stats.gamesPlayedOffline > 0 ? Math.round((stats.winsOffline / stats.gamesPlayedOffline) * 100) : 0}%</strong></div>
                  </div>
                </div>
                <div className="mm-stats-mode-card">
                  <div className="mm-stats-mode-header">
                    <span className="mm-stats-mode-icon"><GameIcon name="globe" size={20} /></span>
                    <span className="mm-stats-mode-name">Multiplayer</span>
                  </div>
                  <div className="mm-stats-mode-rows">
                    <div className="mm-stats-mode-row-item"><span>Played</span><strong>{stats.gamesPlayedOnline}</strong></div>
                    <div className="mm-stats-mode-row-item"><span>Wins</span><strong>{stats.winsOnline}</strong></div>
                    <div className="mm-stats-mode-row-item"><span>Win Rate</span><strong style={{ color: '#34d399' }}>{stats.gamesPlayedOnline > 0 ? Math.round((stats.winsOnline / stats.gamesPlayedOnline) * 100) : 0}%</strong></div>
                  </div>
                </div>
              </div>

              {/* Declare Accuracy */}
              <div className="mm-stats-section-card">
                <div className="mm-stats-section-label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="target" size={15} /> Declare (Tick) Accuracy</div>
                <div className="mm-stats-accuracy-box">
                  <div className="mm-stats-accuracy-chart-wrap">
                    <div className="mm-stats-accuracy-val">
                      {(() => {
                        const total = stats.declaresCorrect + stats.declaresWrong;
                        return total > 0 ? `${Math.round((stats.declaresCorrect / total) * 100)}%` : '0%';
                      })()}
                    </div>
                    <span className="mm-stats-accuracy-label">Accuracy</span>
                  </div>
                  <div className="mm-stats-accuracy-details">
                    <div className="mm-stats-detail-row">
                      <span className="dot-correct">●</span>
                      <span>Correct Declares</span>
                      <strong>{stats.declaresCorrect}</strong>
                    </div>
                    <div className="mm-stats-detail-row">
                      <span className="dot-wrong">●</span>
                      <span>Wrong Declares</span>
                      <strong>{stats.declaresWrong}</strong>
                    </div>
                    <div className="mm-stats-detail-row">
                      <span>Total Declares</span>
                      <strong>{stats.declaresCorrect + stats.declaresWrong}</strong>
                    </div>
                  </div>
                </div>
              </div>

              {/* Scoring Records */}
              <div className="mm-stats-section-label-standalone" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><GameIcon name="trophy" size={15} /> Scoring &amp; Records</div>
              <div className="mm-stats-records-grid">
                <div className="mm-stats-record-tile">
                  <span className="mm-stats-record-icon"><GameIcon name="chart-down" size={22} /></span>
                  <span className="mm-stats-record-val cyan">{stats.roundsPlayed > 0 ? stats.lowestRoundScore : '—'}</span>
                  <span className="mm-stats-record-key">Lowest Round</span>
                </div>
                <div className="mm-stats-record-tile">
                  <span className="mm-stats-record-icon"><GameIcon name="chart-up" size={22} /></span>
                  <span className="mm-stats-record-val orange">{stats.roundsPlayed > 0 ? stats.highestRoundScore : '—'}</span>
                  <span className="mm-stats-record-key">Highest Round</span>
                </div>
                <div className="mm-stats-record-tile">
                  <span className="mm-stats-record-icon"><GameIcon name="scale" size={22} /></span>
                  <span className="mm-stats-record-val gold">
                    {stats.roundsPlayed > 0 ? (stats.totalPointsScored / stats.roundsPlayed).toFixed(1) : '—'}
                  </span>
                  <span className="mm-stats-record-key">Avg Round</span>
                </div>
                <div className="mm-stats-record-tile">
                  <span className="mm-stats-record-icon"><GameIcon name="refresh" size={22} /></span>
                  <span className="mm-stats-record-val">{stats.roundsPlayed}</span>
                  <span className="mm-stats-record-key">Total Rounds</span>
                </div>
              </div>

              {/* Reset */}
              <div className="mm-stats-reset-wrap">
                <button
                  className="mm-reset-btn"
                  onClick={() => {
                    hapticTap();
                    setShowResetConfirm(true);
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}><GameIcon name="trash" size={15} /> Reset Statistics</span>
                </button>
              </div>

            </div>{/* end mm-stats-body */}
          </div>
        )}

        {/* ── HISTORY VIEW ─────────────────────────────────────── */}
        {view === 'history' && (
          <div className="mm-stats-layout mm-history-layout">
            {/* Left Column: Summary */}
            <div className="mm-form-panel glass-panel mm-stats-left">
              <button className="mm-back-btn" onClick={() => navigate('main')}>← Back</button>
              <div className="mm-form-header" style={{ marginBottom: '20px' }}>
                <span className="mm-form-icon"><GameIcon name="history" size={34} /></span>
                <h2 className="mm-form-title">History</h2>
                <p className="mm-form-desc">Recent battle logs</p>
              </div>

              {/* Stats overview list */}
              <div className="mm-stats-overview-list">
                <div className="mm-stats-summary-card">
                  <span className="mm-stats-summary-val">{stats.gamesPlayedTotal}</span>
                  <span className="mm-stats-summary-key">Matches Saved</span>
                </div>
                <div className="mm-stats-summary-card">
                  <span className="mm-stats-summary-val" style={{ color: '#22d3ee' }}>
                    {stats.winsTotal}
                  </span>
                  <span className="mm-stats-summary-key">Total Victories</span>
                </div>
                <div className="mm-stats-summary-card">
                  <span className="mm-stats-summary-val" style={{ color: '#34d399' }}>
                    {stats.gamesPlayedTotal > 0 ? Math.round((stats.winsTotal / stats.gamesPlayedTotal) * 100) : 0}%
                  </span>
                  <span className="mm-stats-summary-key">Win Rate</span>
                </div>
              </div>
            </div>

            {/* Right Column: List of matches */}
            <div className="mm-stats-right glass-panel">
              <h3 className="mm-stats-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}><GameIcon name="scroll" size={18} /> Match History Log</h3>
              <div className="mm-stats-scroll">
                {(() => {
                  const historyList = getMatchHistory();
                  if (historyList.length === 0) {
                    return (
                      <div className="glass-panel" style={{ padding: '30px', textAlign: 'center', background: 'rgba(255,255,255,0.01)', border: '1px dashed rgba(255,255,255,0.1)' }}>
                        <span style={{ display: 'flex', justifyContent: 'center', marginBottom: '12px' }}><GameIcon name="cards" size={38} /></span>
                        <h4 style={{ fontSize: '1.1rem', fontWeight: 700, marginBottom: '6px', color: 'var(--color-text)' }}>No Matches Logged</h4>
                        <p style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', maxWidth: '280px', margin: '0 auto' }}>
                          Play a game against AI bots or online opponents to see your results tracked here!
                        </p>
                      </div>
                    );
                  }

                  return historyList.map((entry) => {
                    const matchDate = new Date(entry.date);
                    const formattedDate = matchDate.toLocaleString(undefined, {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit'
                    });

                    return (
                      <div 
                        key={entry.gameId} 
                        className="glass-panel mm-history-card" 
                        style={{ 
                          background: entry.isWin ? 'linear-gradient(135deg, rgba(52, 211, 153, 0.04) 0%, rgba(4, 12, 8, 0.4) 100%)' : 'rgba(255, 255, 255, 0.02)',
                          border: entry.isWin ? '1px solid rgba(52, 211, 153, 0.15)' : '1px solid rgba(255, 255, 255, 0.06)'
                        }}
                      >
                        {/* Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span 
                              style={{ 
                                padding: '3px 8px', 
                                borderRadius: '6px', 
                                fontSize: '0.7rem', 
                                fontWeight: 800,
                                textTransform: 'uppercase',
                                background: entry.isWin ? 'rgba(52, 211, 153, 0.12)' : 'rgba(255, 255, 255, 0.06)',
                                color: entry.isWin ? 'var(--color-green)' : 'var(--color-text-muted)',
                                border: entry.isWin ? '1px solid rgba(52, 211, 153, 0.2)' : '1px solid rgba(255,255,255,0.06)'
                              }}
                            >
                              {entry.isWin ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><GameIcon name="trophy" size={12} /> Win (#1)</span> : `#${entry.placement} Place`}
                            </span>
                            <span style={{ fontSize: '0.8rem', color: 'rgba(255,255,255,0.35)', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              {entry.isMultiplayer ? <><GameIcon name="globe" size={13} /> Multiplayer</> : <><GameIcon name="bot" size={13} /> vs Bot</>}
                            </span>
                          </div>
                          <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                            {formattedDate}
                          </span>
                        </div>

                        {/* Stats Summary */}
                        <div className="mm-history-card-stats">
                          <div>
                            <span style={{ display: 'block', fontSize: '0.65rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Your Score</span>
                            <strong style={{ fontSize: '1.1rem', color: entry.isWin ? 'var(--color-gold)' : 'var(--color-text)' }}>
                              {entry.playerScore} pts
                            </strong>
                          </div>
                          <div>
                            <span style={{ display: 'block', fontSize: '0.65rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Winner</span>
                            <strong style={{ fontSize: '1.1rem', color: 'var(--color-cyan)' }}>
                              {entry.isWin ? 'You' : entry.winnerName}
                            </strong>
                          </div>
                          <div>
                            <span style={{ display: 'block', fontSize: '0.65rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Winner Score</span>
                            <strong style={{ fontSize: '1.1rem', color: 'var(--color-text)' }}>
                              {entry.winnerScore} pts
                            </strong>
                          </div>
                          <div>
                            <span style={{ display: 'block', fontSize: '0.65rem', color: 'var(--color-text-muted)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Rounds Played</span>
                            <strong style={{ fontSize: '1.1rem', color: 'var(--color-text)' }}>
                              {entry.roundsCount || '-'}
                            </strong>
                          </div>
                        </div>

                        {/* Round-wise Scores */}
                        {entry.roundScores && entry.roundScores.length > 0 && (
                          <div style={{ marginBottom: '10px' }}>
                            <span style={{ display: 'block', fontSize: '0.65rem', color: 'rgba(255,255,255,0.3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Round-wise Scores</span>
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                              {entry.roundScores.map((score, rIdx) => (
                                <span 
                                  key={rIdx} 
                                  style={{ 
                                    fontSize: '0.72rem', 
                                    padding: '3px 8px', 
                                    borderRadius: '6px', 
                                    background: score === 0 ? 'rgba(52, 211, 153, 0.1)' : 'rgba(255, 255, 255, 0.03)', 
                                    border: score === 0 ? '1px solid rgba(52, 211, 153, 0.2)' : '1px solid rgba(255, 255, 255, 0.05)',
                                    color: score === 0 ? 'var(--color-green)' : 'var(--color-text)'
                                  }}
                                >
                                  R{rIdx + 1}: <strong>{score}</strong>
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Opponents/Lobby summary */}
                        {entry.opponents && entry.opponents.length > 0 && (
                          <div>
                            <span style={{ display: 'block', fontSize: '0.65rem', color: 'rgba(255,255,255,0.3)', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '6px' }}>Lobby Players</span>
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                              {entry.opponents.map((opp, oIdx) => (
                                <span 
                                  key={oIdx} 
                                  style={{ 
                                    fontSize: '0.72rem', 
                                    padding: '3px 8px', 
                                    borderRadius: '6px', 
                                    background: 'rgba(255,255,255,0.03)', 
                                    border: '1px solid rgba(255,255,255,0.05)',
                                    color: 'var(--color-text-muted)'
                                  }}
                                >
                                  {opp.name}: <strong>{opp.score} pts</strong>
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          </div>
        )}

        {/* ── DAILY VIEW ─────────────────────────────────────── */}
        {view === 'daily' && (
          <Suspense fallback={null}>
            <DailyPanel
              onBack={() => navigate('main')}
              onStateChange={refreshMainMenuState}
            />
          </Suspense>
        )}

        {/* ── SHOP VIEW ───────────────────────────────────────── */}
        {view === 'shop' && (
          <Suspense fallback={null}>
            <ShopPanel
              onBack={() => navigate('main')}
              onStateChange={refreshMainMenuState}
            />
          </Suspense>
        )}

        {/* ── EDIT PROFILE VIEW ──────────────────────────────── */}
        {view === 'edit-profile' && (() => {
          const dailySnapshot = getDailyState();
          const unlockedPics = dailySnapshot.unlockedAvatarPics || ['none', 'cat'];
          const weeklyMythic = getCurrentMythicWeeklySet();
          const cardBacksWithMythic = CARD_BACKS.some(c => c.id === weeklyMythic.cardBack.id)
            ? CARD_BACKS
            : [...CARD_BACKS, { ...weeklyMythic.cardBack, price: 0 }];
          const feltsWithMythic = TABLE_FELTS.some(f => f.id === weeklyMythic.tableFelt.id)
            ? TABLE_FELTS
            : [...TABLE_FELTS, weeklyMythic.tableFelt];
          return (
          <div className="mm-form-panel glass-panel" style={{ width: 'min(500px, 96vw)', maxHeight: 'calc(100vh - 70px)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <button className="mm-back-btn" onClick={() => navigate('main')}>← Back</button>
            <div className="mm-form-header" style={{ marginBottom: '16px' }}>
              <span className="mm-form-icon"><GameIcon name="edit" size={34} /></span>
              <h2 className="mm-form-title">Edit Profile</h2>
              <p className="mm-form-desc">Customize your profile card & card themes</p>
            </div>

            <div className="mm-edit-profile-scroll" style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden', display: 'flex', flexDirection: 'column', gap: '20px' }}>
              {/* Initials & Frame Live Preview */}
              <div className="mm-edit-profile-preview" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px', margin: '10px 0' }}>
                <div className="mm-avatar-ring" style={{ width: '70px', height: '70px', borderRadius: '50%', border: '3px solid var(--color-cyan)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                  <span className="mm-avatar-crest" style={{ fontSize: '1.6rem', fontWeight: 900, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', width: '100%', height: '100%' }}>
                    <AvatarImage picId={tempAvatarPic} name={tempPlayerName} className="mm-avatar-img" />
                  </span>
                </div>
                <div style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>Crest Preview</div>
              </div>

              {/* Player Name Input */}
              <div className="mm-field">
                <label className="mm-field-label">Player Name</label>
                <input
                  className="mm-input"
                  type="text"
                  value={tempPlayerName}
                  onChange={e => setTempPlayerName(e.target.value)}
                  placeholder="Enter player name"
                  maxLength={18}
                />
              </div>

              {/* Profile Picture Grid */}
              <div className="mm-field">
                <label className="mm-field-label">Profile Picture</label>
                <div className="profile-edit-grid">
                  {CARTOON_AVATARS.map((item) => {
                    const isUnlocked = unlockedPics.includes(item.id);
                    const isSelected = tempAvatarPic === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`profile-edit-item ${isSelected ? 'selected' : ''} ${!isUnlocked ? 'locked' : ''}`}
                        onClick={() => {
                          if (isUnlocked) {
                            setTempAvatarPic(item.id);
                            soundEffects.playClick();
                          }
                        }}
                      >
                        <div className="preview-circle-pic" style={{ width: '48px', height: '48px', borderRadius: '50%', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'rgba(255,255,255,0.05)', border: isSelected ? '2px solid var(--color-cyan)' : '2px solid transparent', position: 'relative' }}>
                          <AvatarImage picId={item.id} name={tempPlayerName} className="mm-avatar-img" />
                        </div>
                        <span className="item-label">{item.name}</span>
                      </div>
                    );
                  })}
                </div>
              </div>



               {/* Card Backs Grid */}
              <div className="mm-field">
                <label className="mm-field-label">Card Backs</label>
                <div className="profile-edit-grid">
                  {cardBacksWithMythic.map((item) => {
                    const isUnlocked = isCardBackAccessible(dailySnapshot, item.id);
                    const isTrial = !dailySnapshot.unlockedCardBacks.includes(item.id) && getCardBackTrialRemainingMs(dailySnapshot, item.id) > 0;
                    const isSelected = tempCardBack === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`profile-edit-item ${isSelected ? 'selected' : ''} ${!isUnlocked ? 'locked' : ''}`}
                        onClick={() => {
                          if (isUnlocked) {
                            setTempCardBack(item.id);
                            soundEffects.playClick();
                          }
                        }}
                      >
                        <div className={`preview-card-back card-back-${item.id}`}>
                          <div className="card-back-pattern">
                            <span style={{ fontSize: '0.55rem', fontWeight: 900 }}>5T</span>
                          </div>
                        </div>
                        <span className="item-label">{isTrial ? `${item.name} (24h)` : item.name}</span>
                        {!isUnlocked && <span className="lock-icon"><GameIcon name="lock" size={13} /></span>}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Table Felts Grid */}
              <div className="mm-field">
                <label className="mm-field-label">Table Felts</label>
                <div className="profile-edit-grid">
                  {feltsWithMythic.map((item) => {
                    const isUnlocked = isTableFeltAccessible(dailySnapshot, item.id);
                    const isTrialFelt = !(dailySnapshot.unlockedTableFelts || ['emerald_green']).includes(item.id) && getTableFeltTrialRemainingMs(dailySnapshot, item.id) > 0;
                    const isSelected = tempTableFelt === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`profile-edit-item ${isSelected ? 'selected' : ''} ${!isUnlocked ? 'locked' : ''}`}
                        onClick={() => {
                          if (isUnlocked) {
                            setTempTableFelt(item.id);
                            soundEffects.playClick();
                          }
                        }}
                      >
                        <div 
                          className="preview-felt" 
                          style={{ 
                            width: '48px', 
                            height: '32px', 
                            borderRadius: '6px', 
                            border: isSelected ? '2px solid var(--color-cyan)' : '2px solid rgba(255,255,255,0.15)',
                            position: 'relative',
                            overflow: 'hidden',
                            background: item.id === 'emerald_green' ? 'radial-gradient(circle at center, #0c2b1e 0%, #030f0a 100%)' :
                                        item.id === 'royal_blue' ? 'radial-gradient(circle at center, #081d3d 0%, #020712 100%)' :
                                        item.id === 'cyber_purple' ? 'radial-gradient(circle at center, #23083e 0%, #07010f 100%)' :
                                        weeklyMythic.tableFelt.previewGradient
                          }}
                        >
                          <div style={{ position: 'absolute', inset: 0, opacity: 0.05, backgroundImage: 'radial-gradient(#ffffff 25%, transparent 25%), radial-gradient(#ffffff 25%, transparent 25%)', backgroundSize: '4px 4px', backgroundPosition: '0 0, 2px 2px', pointerEvents: 'none' }} />
                        </div>
                        <span className="item-label">{isTrialFelt ? `${item.name} (24h)` : item.name}</span>
                        {!isUnlocked && <span className="lock-icon"><GameIcon name="lock" size={13} /></span>}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
              <button 
                className="btn-secondary" 
                style={{ flex: 1, margin: 0, padding: '12px 0' }} 
                onClick={() => navigate('main')}
              >
                Cancel
              </button>
              <button 
                className="btn-primary" 
                style={{ flex: 1, margin: 0, padding: '12px 0' }} 
                onClick={handleSaveProfile}
                disabled={!tempPlayerName.trim()}
              >
                Save Profile
              </button>
            </div>
          </div>
          );
        })()}

      </div>

      {/* In-app Reset Statistics Confirmation Sheet */}
      {showResetConfirm && (
        <div className="modal-overlay" onClick={() => setShowResetConfirm(false)}>
          <div className="modal-content glass-panel app-sheet-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '340px', textAlign: 'center', padding: '24px' }}>
            <h2 style={{ marginBottom: '12px', fontSize: '1.3rem' }}>Reset Statistics?</h2>
            <p style={{ marginBottom: '22px', color: 'var(--color-text-muted)', fontSize: '0.95rem', lineHeight: 1.5 }}>
              Are you sure you want to reset all your statistics and match history? This cannot be undone.
            </p>
            <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
              <button
                className="btn-secondary"
                onClick={() => setShowResetConfirm(false)}
                style={{ flex: 1, padding: '14px 20px', fontSize: '1rem' }}
              >
                Cancel
              </button>
              <button
                className="btn-danger"
                onClick={() => {
                  hapticTap();
                  resetLocalStats();
                  setStats(getLocalStats());
                  setShowResetConfirm(false);
                }}
                style={{ flex: 1, padding: '14px 20px', fontSize: '1rem' }}
              >
                Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {(view === 'main' || view === 'daily' || view === 'shop') && (
        <div className="mm-footer-tabs">
          <button 
            className={`mm-tab-btn ${activeTab === 'main' && view === 'main' ? 'active' : ''}`}
            onClick={() => {
              hapticSelection();
              setActiveTab('main');
              navigate('main');
            }}
          >
            <span className="mm-tab-icon">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block' }}>
                <path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                <polyline points="9 22 9 12 15 12 15 22" />
              </svg>
            </span>
            <span className="mm-tab-label">Main</span>
          </button>

          <button 
            className={`mm-tab-btn ${view === 'daily' ? 'active' : ''}`}
            onClick={() => {
              hapticSelection();
              navigate('daily');
            }}
            style={{ position: 'relative' }}
          >
            <span className="mm-tab-icon" style={{ position: 'relative', display: 'inline-flex' }}>
              {hasDailyNotif && <span className="mm-tab-badge" />}
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block' }}>
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
                <line x1="8" y1="14" x2="8" y2="14" strokeWidth="2.5" strokeLinecap="round" />
                <line x1="12" y1="14" x2="12" y2="14" strokeWidth="2.5" strokeLinecap="round" />
                <line x1="16" y1="14" x2="16" y2="14" strokeWidth="2.5" strokeLinecap="round" />
              </svg>
            </span>
            <span className="mm-tab-label">Daily</span>
          </button>

          <button 
            className={`mm-tab-btn ${view === 'shop' ? 'active' : ''}`}
            onClick={() => {
              hapticSelection();
              navigate('shop');
            }}
          >
            <span className="mm-tab-icon">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block' }}>
                <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
                <line x1="3" y1="6" x2="21" y2="6" />
                <path d="M16 10a4 4 0 0 1-8 0" />
              </svg>
            </span>
            <span className="mm-tab-label">Shop</span>
          </button>

          <button 
            className={`mm-tab-btn ${activeTab === 'me' && view === 'main' ? 'active' : ''}`}
            onClick={() => {
              hapticSelection();
              setActiveTab('me');
              navigate('main');
            }}
          >
            <span className="mm-tab-icon">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block' }}>
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
            </span>
            <span className="mm-tab-label">Me</span>
          </button>
        </div>
      )}
    </div>
  );
};
