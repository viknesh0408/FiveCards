import { savePersistentItem } from './persistentStorage';

// ─── Types ─────────────────────────────────────────────────────────────────

export type MissionType = 'wins' | 'correctTicks' | 'gamesPlayed' | 'top2Finishes' | 'lowScoreWin';
export type RewardType = 'coins' | 'avatar' | 'cardBack' | 'premium' | 'bonus' | 'avatarPic';

export interface DailyMission {
  id: string;
  label: string;
  description: string;
  icon: string;
  goal: number;
  progress: number;
  claimed: boolean;
  type: MissionType;
}

export interface DailyReward {
  day: number;
  icon: string;
  label: string;
  shortLabel?: string;
  description: string;
  type: RewardType;
  coinValue: number;
  itemId?: string;
  convertedToCoins?: boolean;
  unlockType?: 'cardBack' | 'avatarPic';
  unlockItemId?: string;
}

export interface DailyState {
  streakDay: number;              // Current streak day (1–7, wraps after 7)
  lastLoginDate: string;          // 'YYYY-MM-DD'
  lastClaimedDate?: string;       // 'YYYY-MM-DD'
  todayRewardClaimed: boolean;
  todayRewardDoubledDate?: string;// 'YYYY-MM-DD' when 2x AdMob bonus was claimed
  missions: DailyMission[];
  missionsDate: string;           // Date missions were generated for
  coins: number;                  // Running coin balance
  lastProcessedGameId?: string;   // Guard against double-counting a game
  brokenStreakBackup?: { previousStreak: number; brokenDate: string } | null;
  unlockedCardBacks: string[];
  trialCardBacks?: Record<string, number>; // cardBackId -> epoch ms expiry
  unlockedAvatars: string[];
  unlockedAvatarPics: string[];
  selectedCardBack: string;
  selectedAvatar: string;
  unlockedTableFelts?: string[];
  trialTableFelts?: Record<string, number>; // tableFeltId -> epoch ms expiry
  selectedTableFelt?: string;
  avatarMigrationV1Done?: boolean;
}

// ─── Reward Schedule ───────────────────────────────────────────────────────

export const DAILY_REWARDS: DailyReward[] = [
  {
    day: 1,
    icon: 'coin',
    label: '100 Coins',
    shortLabel: '100',
    description: 'A small start to your daily streak',
    type: 'coins',
    coinValue: 100,
  },
  {
    day: 2,
    icon: 'coin',
    label: '150 Coins',
    shortLabel: '150',
    description: 'Bonus login coins pack!',
    type: 'coins',
    coinValue: 150,
  },
  {
    day: 3,
    icon: 'cards',
    label: 'Holographic Card Back',
    shortLabel: 'Card Back',
    description: 'Exclusive holographic card back theme',
    type: 'cardBack',
    coinValue: 75,
    itemId: 'holographic',
  },
  {
    day: 4,
    icon: 'coin',
    label: '200 Coins',
    shortLabel: '200',
    description: 'Mid-week bonus reward',
    type: 'coins',
    coinValue: 200,
  },
  {
    day: 5,
    icon: 'user',
    label: 'Fox Avatar',
    shortLabel: 'Fox',
    description: 'Unlocks the rare Fox profile avatar!',
    type: 'avatarPic',
    coinValue: 150,
    itemId: 'fox',
  },
  {
    day: 6,
    icon: 'coin',
    label: '300 Coins',
    shortLabel: '300',
    description: "Almost there — big reward tomorrow!",
    type: 'coins',
    coinValue: 300,
  },
  {
    day: 7,
    icon: 'gift',
    label: 'Premium Pack',
    shortLabel: 'Gold Pack',
    description: 'Golden Card Back + 500 coins!',
    type: 'premium',
    coinValue: 500,
  },
];

// ─── Mission Pool ──────────────────────────────────────────────────────────

interface MissionTemplate {
  type: MissionType;
  icon: string;
  goals: number[];
  labelFn: (n: number) => string;
  descFn: (n: number) => string;
}

const MISSION_TEMPLATES: MissionTemplate[] = [
  {
    type: 'gamesPlayed',
    icon: 'gamepad',
    goals: [2, 3, 4, 5],
    labelFn: (n) => `Play ${n} Games`,
    descFn: (n) => `Complete ${n} full games today`,
  },
  {
    type: 'wins',
    icon: 'trophy',
    goals: [1, 2, 3],
    labelFn: (n) => `Win ${n} Game${n > 1 ? 's' : ''}`,
    descFn: (n) => `Finish in 1st place ${n} time${n > 1 ? 's' : ''} today`,
  },
  {
    type: 'correctTicks',
    icon: 'bell',
    goals: [1, 2, 3],
    labelFn: (n) => `${n} Correct Tick${n > 1 ? 's' : ''}`,
    descFn: (n) => `Make ${n} correct Tick declaration${n > 1 ? 's' : ''}`,
  },
  {
    type: 'top2Finishes',
    icon: 'medal-silver',
    goals: [1, 2, 3],
    labelFn: (n) => `Top 2 Finish ×${n}`,
    descFn: (n) => `Finish in top 2 players ${n} time${n > 1 ? 's' : ''}`,
  },
  {
    type: 'lowScoreWin',
    icon: 'sparkles',
    goals: [5, 10, 15],
    labelFn: () => 'Low-Score Victory',
    descFn: (n) => `Win a game with total score ≤ ${n} pts`,
  },
  {
    type: 'gamesPlayed',
    icon: 'target',
    goals: [3, 5, 7],
    labelFn: (n) => `Marathon: ${n} Games`,
    descFn: (n) => `Play ${n} games in a single day`,
  },
  {
    type: 'wins',
    icon: 'flame',
    goals: [2, 3],
    labelFn: (n) => `Hot Streak: Win ${n}`,
    descFn: (n) => `Win ${n} games today`,
  },
  {
    type: 'top2Finishes',
    icon: 'medal-bronze',
    goals: [2, 3],
    labelFn: (n) => `Podium Finishes ×${n}`,
    descFn: (n) => `Land in top 2 position ${n} times`,
  },
];

// ─── Helpers ───────────────────────────────────────────────────────────────

function getTodayStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getYesterdayStr(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Deterministic pseudo-random generator seeded by a number. */
function seededRand(seed: number): () => number {
  let s = seed;
  return () => {
    s = ((s * 9301 + 49297) % 233280);
    return s / 233280;
  };
}

function dateToSeed(dateStr: string): number {
  return parseInt(dateStr.replace(/-/g, ''), 10);
}

/** Generate exactly 3 daily missions seeded by the given date string. */
function generateMissions(dateStr: string): DailyMission[] {
  const rand = seededRand(dateToSeed(dateStr));

  // Fisher-Yates shuffle with seeded random
  const indices = MISSION_TEMPLATES.map((_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  // Pick 3 with distinct types
  const picked: MissionTemplate[] = [];
  const usedTypes = new Set<MissionType>();
  for (const idx of indices) {
    if (picked.length >= 3) break;
    const tmpl = MISSION_TEMPLATES[idx];
    if (!usedTypes.has(tmpl.type)) {
      picked.push(tmpl);
      usedTypes.add(tmpl.type);
    }
  }
  // Fallback: fill to 3 if needed (edge-case)
  for (const idx of indices) {
    if (picked.length >= 3) break;
    if (!picked.includes(MISSION_TEMPLATES[idx])) picked.push(MISSION_TEMPLATES[idx]);
  }

  return picked.slice(0, 3).map((tmpl, i) => {
    const goalIdx = Math.floor(rand() * tmpl.goals.length);
    const goal = tmpl.goals[goalIdx];
    return {
      id: `m_${i}`,
      label: tmpl.labelFn(goal),
      description: tmpl.descFn(goal),
      icon: tmpl.icon,
      goal,
      progress: 0,
      claimed: false,
      type: tmpl.type,
    };
  });
}

// ─── State I/O ─────────────────────────────────────────────────────────────

const DAILY_KEY = 'daily_state';

function createDefault(): DailyState {
  return {
    streakDay: 0,
    lastLoginDate: '',
    todayRewardClaimed: false,
    missions: [],
    missionsDate: '',
    coins: 0,
    unlockedCardBacks: ['classic'],
    trialCardBacks: {},
    unlockedAvatars: ['none'],
    unlockedAvatarPics: ['none', 'cat'],
    selectedCardBack: 'classic',
    selectedAvatar: 'none',
    unlockedTableFelts: ['emerald_green'],
    trialTableFelts: {},
    selectedTableFelt: 'emerald_green',
    brokenStreakBackup: null,
  };
}

function loadState(): DailyState {
  try {
    const raw = localStorage.getItem(DAILY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const state = { ...createDefault(), ...parsed };
      if (!state.unlockedCardBacks || state.unlockedCardBacks.length === 0) {
        state.unlockedCardBacks = ['classic'];
      }
      if (!state.unlockedAvatars || state.unlockedAvatars.length === 0) {
        state.unlockedAvatars = ['none'];
      }
      if (!state.unlockedAvatarPics || state.unlockedAvatarPics.length === 0) {
        state.unlockedAvatarPics = ['none', 'cat'];
      }
      // One-time migration: lock legacy pre-reward cartoon defaults without wiping earned Week 5 avatars
      if (
        !state.avatarMigrationV1Done &&
        state.unlockedAvatarPics &&
        state.unlockedAvatarPics.length === 7 &&
        state.unlockedAvatarPics.includes('fox') &&
        state.unlockedAvatarPics.includes('unicorn') &&
        state.streakDay < 33
      ) {
        state.unlockedAvatarPics = ['none', 'cat'];
      }
      state.avatarMigrationV1Done = true;
      if (!state.unlockedTableFelts || state.unlockedTableFelts.length === 0) {
        state.unlockedTableFelts = ['emerald_green'];
      }
      if (!state.trialCardBacks || typeof state.trialCardBacks !== 'object') {
        state.trialCardBacks = {};
      }
      if (!state.trialTableFelts || typeof state.trialTableFelts !== 'object') {
        state.trialTableFelts = {};
      }

      // Prune expired 1-day trials and revert expired equipped trials cleanly
      const now = Date.now();
      let prunedTrial = false;
      const activeTrials: Record<string, number> = {};
      for (const [id, expiresAt] of Object.entries(state.trialCardBacks)) {
        if (typeof expiresAt === 'number' && expiresAt > now && !state.unlockedCardBacks.includes(id)) {
          activeTrials[id] = expiresAt;
        } else {
          prunedTrial = true;
        }
      }
      state.trialCardBacks = activeTrials;

      const activeFeltTrials: Record<string, number> = {};
      for (const [id, expiresAt] of Object.entries(state.trialTableFelts)) {
        if (typeof expiresAt === 'number' && expiresAt > now && !state.unlockedTableFelts.includes(id)) {
          activeFeltTrials[id] = expiresAt;
        } else {
          prunedTrial = true;
        }
      }
      state.trialTableFelts = activeFeltTrials;

      if (!state.selectedCardBack) state.selectedCardBack = 'classic';
      if (!state.unlockedCardBacks.includes(state.selectedCardBack) && !activeTrials[state.selectedCardBack]) {
        state.selectedCardBack = 'classic';
        prunedTrial = true;
      }
      if (!state.selectedAvatar) state.selectedAvatar = 'none';
      if (!state.selectedTableFelt) state.selectedTableFelt = 'emerald_green';
      if (!state.unlockedTableFelts.includes(state.selectedTableFelt) && !activeFeltTrials[state.selectedTableFelt]) {
        state.selectedTableFelt = 'emerald_green';
        prunedTrial = true;
      }

      if (prunedTrial) {
        saveState(state);
      }
      return state;
    }
  } catch { /* ignore */ }
  return createDefault();
}

function saveState(state: DailyState): void {
  const raw = JSON.stringify(state);
  localStorage.setItem(DAILY_KEY, raw);
  savePersistentItem(DAILY_KEY, raw);
  
  // Cache active selections for fast components reading (no JSON parsing on hot render paths)
  localStorage.setItem('selected_card_back', state.selectedCardBack);
  localStorage.setItem('selected_avatar', state.selectedAvatar);
  localStorage.setItem('selected_table_felt', state.selectedTableFelt || 'emerald_green');
}

// ─── Public API ────────────────────────────────────────────────────────────

/**
 * Initialize / refresh daily state.
 * - Increments or resets the streak depending on login history.
 * - Generates fresh missions for the current day if not yet done.
 * Call this on app start and when opening the Daily panel.
 */
export function initDailyState(): DailyState {
  const state = loadState();
  const today = getTodayStr();
  let dirty = false;

  if (state.streakDay < 1) {
    state.streakDay = 1;
    dirty = true;
  }

  if (state.lastLoginDate !== today) {
    const yesterday = getYesterdayStr();
    if (state.lastLoginDate === '') {
      // First ever login
      state.streakDay = 1;
    } else if (state.lastLoginDate === yesterday) {
      // Only advance to next day if yesterday's reward was claimed; otherwise let player claim missed day
      if (state.todayRewardClaimed || state.lastClaimedDate === yesterday) {
        state.streakDay = Math.max(1, state.streakDay) + 1;
      } else {
        state.streakDay = Math.max(1, state.streakDay);
      }
    } else {
      // Streak broken (gap >= 2 days) — preserve previous streak for same-day ad rescue before resetting to Day 1
      const prevStreak = state.streakDay || 1;
      if (prevStreak >= 2) {
        state.brokenStreakBackup = { previousStreak: prevStreak, brokenDate: today };
      } else {
        state.brokenStreakBackup = null;
      }
      state.streakDay = 1;
    }
    state.lastLoginDate = today;
    state.todayRewardClaimed = state.lastClaimedDate === today;
    dirty = true;
  }

  if (state.brokenStreakBackup && state.brokenStreakBackup.brokenDate !== today) {
    state.brokenStreakBackup = null;
    dirty = true;
  }

  // Regenerate missions for a new day
  if (state.missionsDate !== today || state.missions.length === 0) {
    state.missions = generateMissions(today);
    state.missionsDate = today;
    dirty = true;
  }

  if (dirty) {
    saveState(state);
  }
  return state;
}

/** Human-readable countdown until next local midnight reset (e.g., "9h 42m"). */
export function getTimeUntilMidnightText(): string {
  const now = new Date();
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
  const diffMs = Math.max(0, nextMidnight.getTime() - now.getTime());
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${Math.max(1, minutes)}m`;
}

/** Read current daily state without updating streak. */
export function getDailyState(): DailyState {
  return loadState();
}

/** Get the list of rewards for the cycle the player is on. Dynamic compensation if already owned. */
export function getDailyRewardsForState(state: DailyState): DailyReward[] {
  const safeStreakDay = Math.max(1, state.streakDay || 1);
  const cycleNum = Math.floor((safeStreakDay - 1) / 7) + 1;
  const activeCycle = ((cycleNum - 1) % 7) + 1;

  // Let's determine the profile picture to unlock on Day 5 based on activeCycle
  let day5PicId = 'fox';
  let day5PicName = 'Fox Avatar';
  let day5PicIcon = 'user';
  let day5PicDesc = 'Unlocks the rare Fox profile picture!';

  if (activeCycle === 1) {
    day5PicId = 'fox';
    day5PicName = 'Fox Avatar';
    day5PicIcon = 'user';
    day5PicDesc = 'Unlocks the rare Fox profile picture!';
  } else if (activeCycle === 2) {
    day5PicId = 'monkey';
    day5PicName = 'Monkey Avatar';
    day5PicIcon = 'user';
    day5PicDesc = 'Unlocks the mischievous Monkey profile picture!';
  } else if (activeCycle === 3) {
    day5PicId = 'panda';
    day5PicName = 'Panda Avatar';
    day5PicIcon = 'user';
    day5PicDesc = 'Unlocks the cute Panda profile picture!';
  } else if (activeCycle === 4) {
    day5PicId = 'robot';
    day5PicName = 'Robot Avatar';
    day5PicIcon = 'bot';
    day5PicDesc = 'Unlocks the cybernetic Robot profile picture!';
  } else if (activeCycle === 5) {
    day5PicId = 'unicorn';
    day5PicName = 'Unicorn Avatar';
    day5PicIcon = 'sparkles';
    day5PicDesc = 'Unlocks the magical Unicorn profile picture!';
  } else if (activeCycle === 6) {
    day5PicId = 'dragon';
    day5PicName = 'Dragon Avatar';
    day5PicIcon = 'flame';
    day5PicDesc = 'Unlocks the legendary Dragon profile picture!';
  } else if (activeCycle === 7) {
    day5PicId = 'alien';
    day5PicName = 'Alien Avatar';
    day5PicIcon = 'galaxy';
    day5PicDesc = 'Unlocks the cosmic Alien profile picture!';
  }

  // Day 2 Coins (Frame replacement)
  const day2Coins = 100 + activeCycle * 50;

  // Day 3 Card Back
  let day3BackId = 'holographic';
  let day3BackName = 'Holographic Card Back';
  let day3BackIcon = 'cards';
  let day3BackDesc = 'Exclusive holographic card back theme';
  let day3Coins = 75;

  if (activeCycle === 1) {
    day3BackId = 'holographic';
    day3BackName = 'Holographic Card Back';
  } else if (activeCycle === 2) {
    day3BackId = 'emerald';
    day3BackName = 'Emerald Card Back';
    day3BackIcon = 'clover';
    day3BackDesc = 'Elegant emerald marble card back theme';
    day3Coins = 125;
  } else if (activeCycle === 3) {
    day3BackId = 'amethyst';
    day3BackName = 'Amethyst Card Back';
    day3BackIcon = 'diamond';
    day3BackDesc = 'Deep purple crystalline card back theme';
    day3Coins = 175;
  } else if (activeCycle === 4) {
    day3BackId = 'ruby';
    day3BackName = 'Ruby Card Back';
    day3BackIcon = 'diamond';
    day3BackDesc = 'Crimson red metallic card back theme';
    day3Coins = 225;
  } else if (activeCycle === 5) {
    day3BackId = 'sapphire';
    day3BackName = 'Sapphire Card Back';
    day3BackIcon = 'globe';
    day3BackDesc = 'Royal blue waves card back theme';
    day3Coins = 275;
  } else if (activeCycle === 6) {
    day3BackId = 'steampunk';
    day3BackName = 'Steampunk Card Back';
    day3BackIcon = 'settings';
    day3BackDesc = 'Ornate bronze gears card back theme';
    day3Coins = 325;
  } else if (activeCycle === 7) {
    day3BackId = 'prism';
    day3BackName = 'Prism Card Back';
    day3BackIcon = 'diamond';
    day3BackDesc = 'Prismatic color shifting card back theme';
    day3Coins = 375;
  }

  // Day 7 Premium Packs (all 7 cycles unlock a distinct card back)
  let day7Label = 'Premium Pack';
  let day7Desc = 'Golden Card Back + 500 coins!';
  let day7Icon = 'gift';
  let day7Coins = 500;
  let day7CardBackId = 'gold';

  if (activeCycle === 1) {
    day7Label = 'Premium Pack';
    day7Desc = 'Golden Card Back + 500 coins!';
    day7CardBackId = 'gold';
  } else if (activeCycle === 2) {
    day7Label = 'Mega Pack';
    day7Desc = 'Obsidian Card Back + 1000 coins!';
    day7Icon = 'diamond';
    day7Coins = 1000;
    day7CardBackId = 'obsidian';
  } else if (activeCycle === 3) {
    day7Label = 'Matrix Pack';
    day7Desc = 'Matrix Code Card Back + 1500 coins!';
    day7Icon = 'crown';
    day7Coins = 1500;
    day7CardBackId = 'matrix';
  } else if (activeCycle === 4) {
    day7Label = 'Cyber Pack';
    day7Desc = 'Cyberpunk Card Back + 2000 coins!';
    day7Icon = 'bot';
    day7Coins = 2000;
    day7CardBackId = 'cyberpunk';
  } else if (activeCycle === 5) {
    day7Label = 'Lava Pack';
    day7Desc = 'Volcanic Lava Card Back + 2500 coins!';
    day7Icon = 'flame';
    day7Coins = 2500;
    day7CardBackId = 'lava';
  } else if (activeCycle === 6) {
    day7Label = 'Cosmic Pack';
    day7Desc = 'Cosmic Nebula Card Back + 3000 coins!';
    day7Icon = 'galaxy';
    day7Coins = 3000;
    day7CardBackId = 'cosmic';
  } else if (activeCycle === 7) {
    day7Label = 'Dragon Emperor Pack';
    day7Desc = 'Dragon Scale Card Back + 5000 coins!';
    day7Icon = 'crown';
    day7Coins = 5000;
    day7CardBackId = 'dragon_scale';
  }

  // Generate the 7 rewards for this week
  const baseRewards: DailyReward[] = [
    {
      day: 1,
      icon: 'coin',
      label: `${50 + activeCycle * 50} Coins`,
      shortLabel: `${50 + activeCycle * 50}`,
      description: `A start to your week ${activeCycle} daily streak`,
      type: 'coins',
      coinValue: 50 + activeCycle * 50,
    },
    {
      day: 2,
      icon: 'coin',
      label: `${day2Coins} Coins`,
      shortLabel: `${day2Coins}`,
      description: `Streak day 2 login bonus!`,
      type: 'coins',
      coinValue: day2Coins,
    },
    {
      day: 3,
      icon: day3BackIcon,
      label: day3BackName,
      shortLabel: 'Card Back',
      description: day3BackDesc,
      type: 'cardBack',
      coinValue: day3Coins,
      itemId: day3BackId,
      unlockType: 'cardBack',
      unlockItemId: day3BackId,
    },
    {
      day: 4,
      icon: 'coin',
      label: '200 Coins',
      shortLabel: '200',
      description: 'Mid-week bonus reward',
      type: 'coins',
      coinValue: 200,
    },
    {
      day: 5,
      icon: day5PicIcon,
      label: day5PicName,
      shortLabel: day5PicName.split(' ')[0],
      description: day5PicDesc,
      type: 'avatarPic',
      coinValue: 100 + activeCycle * 50,
      itemId: day5PicId,
      unlockType: 'avatarPic',
      unlockItemId: day5PicId,
    },
    {
      day: 6,
      icon: 'coin',
      label: '300 Coins',
      shortLabel: '300',
      description: 'Almost there — big reward tomorrow!',
      type: 'coins',
      coinValue: 300,
    },
    {
      day: 7,
      icon: day7Icon,
      label: day7Label,
      shortLabel: 'Big Pack',
      description: day7Desc,
      type: 'premium',
      coinValue: day7Coins,
      itemId: day7CardBackId,
      unlockType: 'cardBack',
      unlockItemId: day7CardBackId,
    },
  ];

  return baseRewards.map(reward => {
    let owned = false;
    let fallbackCoins = 0;
    let fallbackLabel = '';

    if (reward.type === 'premium') {
      if (state.unlockedCardBacks.includes(day7CardBackId)) {
        owned = true;
        fallbackCoins = 1500;
        fallbackLabel = `${fallbackCoins} Bonus Coins`;
      }
    } else if (reward.itemId) {
      if (reward.type === 'avatar' && state.unlockedAvatars.includes(reward.itemId)) {
        owned = true;
        fallbackCoins = 500;
        fallbackLabel = `${fallbackCoins} Bonus Coins`;
      } else if (reward.type === 'cardBack' && state.unlockedCardBacks.includes(reward.itemId)) {
        owned = true;
        fallbackCoins = 750;
        fallbackLabel = `${fallbackCoins} Bonus Coins`;
      } else if (reward.type === 'avatarPic' && state.unlockedAvatarPics.includes(reward.itemId)) {
        owned = true;
        fallbackCoins = 500;
        fallbackLabel = `${fallbackCoins} Bonus Coins`;
      }
    }

    if (owned) {
      return {
        ...reward,
        label: `${fallbackLabel} (Owned)`,
        shortLabel: `${reward.coinValue + fallbackCoins}`,
        description: `You already own the ${reward.label}! Converted to bonus coins.`,
        icon: 'coin',
        coinValue: reward.coinValue + fallbackCoins,
        convertedToCoins: true,
        unlockType: undefined,
        unlockItemId: undefined,
      };
    }

    return reward;
  });
}

/** Claim today's login reward. Returns updated state. */
export function claimDailyReward(): DailyState {
  let state = initDailyState();
  if (state.todayRewardClaimed) return state;

  const today = getTodayStr();
  const safeStreakDay = Math.max(1, state.streakDay || 1);
  const cycleRewards = getDailyRewardsForState(state);
  const rewardIdx = (safeStreakDay - 1) % cycleRewards.length;
  const reward = cycleRewards[rewardIdx];

  const nextUnlockedCardBacks = [...state.unlockedCardBacks];
  const nextUnlockedAvatars = [...state.unlockedAvatars];
  const nextUnlockedAvatarPics = [...(state.unlockedAvatarPics || ['none', 'cat'])];

  if (!reward.convertedToCoins) {
    if (reward.type === 'avatar' && reward.itemId) {
      if (!nextUnlockedAvatars.includes(reward.itemId)) {
        nextUnlockedAvatars.push(reward.itemId);
      }
    } else if ((reward.type === 'cardBack' || reward.type === 'premium') && reward.itemId) {
      if (!nextUnlockedCardBacks.includes(reward.itemId)) {
        nextUnlockedCardBacks.push(reward.itemId);
      }
    } else if (reward.type === 'avatarPic' && reward.itemId) {
      if (!nextUnlockedAvatarPics.includes(reward.itemId)) {
        nextUnlockedAvatarPics.push(reward.itemId);
      }
    }
  }

  state = {
    ...state,
    streakDay: safeStreakDay,
    lastLoginDate: today,
    lastClaimedDate: today,
    todayRewardClaimed: true,
    brokenStreakBackup: null,
    coins: state.coins + reward.coinValue,
    unlockedCardBacks: nextUnlockedCardBacks,
    unlockedAvatars: nextUnlockedAvatars,
    unlockedAvatarPics: nextUnlockedAvatarPics,
  };
  saveState(state);
  return state;
}

/** Claim a completed mission by id. Returns updated state. */
export function claimMission(missionId: string): DailyState {
  let state = loadState();
  const mission = state.missions.find(m => m.id === missionId);
  if (!mission || mission.progress < mission.goal || mission.claimed) return state;

  state = {
    ...state,
    missions: state.missions.map(m => m.id === missionId ? { ...m, claimed: true } : m),
    coins: state.coins + 75,
  };
  saveState(state);
  return state;
}

/**
 * Update mission progress after a completed game.
 * Pass the gameId to guard against double-counting the same game.
 */
export function recordGameResult(
  data: {
    isWin: boolean;
    isTop2: boolean;
    correctTicks: number;
    winScore?: number;
  },
  gameId?: string
): void {
  // Ensure daily rollover & today's missions exist even if user never opened DailyPanel today
  let state = initDailyState();
  const today = getTodayStr();

  // Guard: don't process the same game twice for daily missions
  if (gameId && state.lastProcessedGameId === gameId) return;
  if (state.missionsDate !== today) return;

  state = {
    ...state,
    missions: state.missions.map(m => {
      if (m.claimed || m.progress >= m.goal) return m;

      let delta = 0;
      switch (m.type) {
        case 'gamesPlayed':
          delta = 1;
          break;
        case 'wins':
          delta = data.isWin ? 1 : 0;
          break;
        case 'correctTicks':
          delta = data.correctTicks;
          break;
        case 'top2Finishes':
          delta = data.isTop2 ? 1 : 0;
          break;
        case 'lowScoreWin':
          if (data.isWin && data.winScore !== undefined && data.winScore <= m.goal) {
            return { ...m, progress: m.goal }; // instantly complete
          }
          return m;
      }

      return { ...m, progress: Math.min(m.progress + delta, m.goal) };
    }),
    ...(gameId ? { lastProcessedGameId: gameId } : {}),
  };

  saveState(state);
}

/** Returns true if there are unclaimed login rewards or completed-but-unclaimed missions. */
export function hasUnclaimedDaily(): boolean {
  const state = loadState();
  const today = getTodayStr();
  // Show badge if it's a new day (streak not yet logged)
  if (state.lastLoginDate !== today) return true;
  if (!state.todayRewardClaimed) return true;
  return state.missions.some(m => m.progress >= m.goal && !m.claimed);
}

/** Get the DailyReward definition for the given streak day. */
export function getDailyRewardForDay(streakDay: number, state: DailyState): DailyReward {
  const safeStreakDay = Math.max(1, streakDay || 1);
  const cycleRewards = getDailyRewardsForState(state);
  const idx = (safeStreakDay - 1) % cycleRewards.length;
  return cycleRewards[idx];
}

/** Purchase a shop item. Returns updated state. */
export function purchaseShopItem(itemType: 'cardBack' | 'avatar' | 'tableFelt' | 'avatarPic', itemId: string, price: number): DailyState {
  const state = loadState();
  if (state.coins < price) return state;
  
  if (itemType === 'cardBack') {
    if (state.unlockedCardBacks.includes(itemId)) return state;
    state.unlockedCardBacks = [...state.unlockedCardBacks, itemId];
    if (state.trialCardBacks && itemId in state.trialCardBacks) {
      const nextTrials = { ...state.trialCardBacks };
      delete nextTrials[itemId];
      state.trialCardBacks = nextTrials;
    }
  } else if (itemType === 'avatar') {
    if (state.unlockedAvatars.includes(itemId)) return state;
    state.unlockedAvatars = [...state.unlockedAvatars, itemId];
  } else if (itemType === 'avatarPic') {
    if (!state.unlockedAvatarPics) state.unlockedAvatarPics = ['none', 'cat'];
    if (state.unlockedAvatarPics.includes(itemId)) return state;
    state.unlockedAvatarPics = [...state.unlockedAvatarPics, itemId];
  } else if (itemType === 'tableFelt') {
    if (!state.unlockedTableFelts) state.unlockedTableFelts = ['emerald_green'];
    if (state.unlockedTableFelts.includes(itemId)) return state;
    state.unlockedTableFelts = [...state.unlockedTableFelts, itemId];
  }
  
  state.coins -= price;
  saveState(state);
  return state;
}

/** Equip a purchased shop item. Returns updated state. */
export function equipShopItem(itemType: 'cardBack' | 'avatar' | 'tableFelt' | 'avatarPic', itemId: string): DailyState {
  const state = loadState();
  
  if (itemType === 'cardBack') {
    if (!isCardBackAccessible(state, itemId)) return state;
    state.selectedCardBack = itemId;
  } else if (itemType === 'avatar') {
    if (!state.unlockedAvatars.includes(itemId)) return state;
    state.selectedAvatar = itemId;
  } else if (itemType === 'avatarPic') {
    if (!state.unlockedAvatarPics) state.unlockedAvatarPics = ['none', 'cat'];
    if (!state.unlockedAvatarPics.includes(itemId)) return state;
    localStorage.setItem('selected_avatar_pic', itemId);
  } else if (itemType === 'tableFelt') {
    if (!state.unlockedTableFelts) state.unlockedTableFelts = ['emerald_green'];
    if (!isTableFeltAccessible(state, itemId)) return state;
    state.selectedTableFelt = itemId;
  }
  
  saveState(state);
  return state;
}

/** Add bonus coins (e.g. from rewarded ads or promo bonuses). */
export function grantBonusCoins(amount: number): DailyState {
  const safeAmount = Math.max(0, Math.floor(amount));
  const state = initDailyState();
  if (safeAmount === 0) return state;
  const updated: DailyState = {
    ...state,
    coins: state.coins + safeAmount,
  };
  saveState(updated);
  return updated;
}

/** Doubles today's login coin reward once per day after watching a rewarded ad. */
export function claimDoubleDailyReward(bonusCoins: number): DailyState {
  const safeBonus = Math.max(0, Math.floor(bonusCoins));
  const state = initDailyState();
  const today = getTodayStr();
  if (!state.todayRewardClaimed || state.todayRewardDoubledDate === today || safeBonus === 0) {
    return state;
  }
  const updated: DailyState = {
    ...state,
    coins: state.coins + safeBonus,
    todayRewardDoubledDate: today,
  };
  saveState(updated);
  return updated;
}

export function getTodayDateKey(): string {
  return getTodayStr();
}

export const ONE_DAY_TRIAL_MS = 24 * 60 * 60 * 1000;

export function getCardBackTrialRemainingMs(state: DailyState, itemId: string, now = Date.now()): number {
  if (state.unlockedCardBacks.includes(itemId)) return 0;
  const expiresAt = state.trialCardBacks?.[itemId] ?? 0;
  return expiresAt > now ? expiresAt - now : 0;
}

export function isCardBackAccessible(state: DailyState, itemId: string, now = Date.now()): boolean {
  return state.unlockedCardBacks.includes(itemId) || getCardBackTrialRemainingMs(state, itemId, now) > 0;
}

export function formatTrialRemaining(ms: number): string {
  const totalMinutes = Math.max(1, Math.ceil(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
}

/** Unlocks a specific card back for 1 day (24 hours) via rewarded ad and equips it immediately. */
export function grantCardBackTrial(itemId: string, durationMs = ONE_DAY_TRIAL_MS): DailyState {
  const state = loadState();
  if (state.unlockedCardBacks.includes(itemId)) {
    state.selectedCardBack = itemId;
    saveState(state);
    return state;
  }
  const expiresAt = Date.now() + Math.max(60_000, durationMs);
  const updated: DailyState = {
    ...state,
    trialCardBacks: {
      ...(state.trialCardBacks || {}),
      [itemId]: expiresAt,
    },
    selectedCardBack: itemId,
  };
  saveState(updated);
  return updated;
}

/** Restores a freshly broken streak (+1 day) after watching a rewarded ad. */
export function restoreBrokenStreak(): DailyState {
  const state = loadState();
  const today = getTodayStr();
  const backup = state.brokenStreakBackup;
  if (!backup || backup.brokenDate !== today || backup.previousStreak < 2) {
    return state;
  }
  const updated: DailyState = {
    ...state,
    streakDay: backup.previousStreak + 1,
    brokenStreakBackup: null,
  };
  saveState(updated);
  return updated;
}

export interface MythicWeeklySet {
  weekIndex: number;
  cardBack: { id: string; name: string; description: string };
  tableFelt: { id: string; name: string; description: string; previewGradient: string };
}

export const MYTHIC_WEEKLY_SETS: MythicWeeklySet[] = [
  {
    weekIndex: 0,
    cardBack: {
      id: 'mythic_solar',
      name: 'Solar Phoenix',
      description: 'Mythic molten gold crest & ember aura (24h Ad Exclusive)',
    },
    tableFelt: {
      id: 'mythic_imperial',
      name: 'Imperial Gold',
      description: 'Mythic onyx & burnished gold velvet felt (24h Ad Exclusive)',
      previewGradient: 'radial-gradient(circle at center, #2d2107 0%, #090602 100%)',
    },
  },
  {
    weekIndex: 1,
    cardBack: {
      id: 'mythic_aurora',
      name: 'Celestial Aurora',
      description: 'Mythic shimmering northern-lights prism back (24h Ad Exclusive)',
    },
    tableFelt: {
      id: 'mythic_abyss',
      name: 'Abyssal Aurora',
      description: 'Mythic deep ocean teal & cosmic indigo felt (24h Ad Exclusive)',
      previewGradient: 'radial-gradient(circle at center, #062f3b 0%, #020814 100%)',
    },
  },
  {
    weekIndex: 2,
    cardBack: {
      id: 'mythic_imperial',
      name: 'Royal Sovereign',
      description: 'Mythic midnight onyx & diamond filigree back (24h Ad Exclusive)',
    },
    tableFelt: {
      id: 'mythic_crimson',
      name: 'Crimson Manor',
      description: 'Mythic deep ruby velvet felt backdrop (24h Ad Exclusive)',
      previewGradient: 'radial-gradient(circle at center, #3b0812 0%, #0d0205 100%)',
    },
  },
];

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MONDAY_ANCHOR_OFFSET_MS = 3 * 24 * 60 * 60 * 1000; // Jan 1, 1970 was Thursday -> +3d aligns Monday 00:00 UTC

export function getCurrentMythicWeeklySet(now = Date.now()): MythicWeeklySet {
  const weekNumber = Math.floor((now + MONDAY_ANCHOR_OFFSET_MS) / WEEK_MS);
  const idx = ((weekNumber % MYTHIC_WEEKLY_SETS.length) + MYTHIC_WEEKLY_SETS.length) % MYTHIC_WEEKLY_SETS.length;
  return MYTHIC_WEEKLY_SETS[idx];
}

export function getTimeUntilWeeklyResetText(now = Date.now()): string {
  const elapsedInWeek = (now + MONDAY_ANCHOR_OFFSET_MS) % WEEK_MS;
  const remainingMs = Math.max(60_000, WEEK_MS - elapsedInWeek);
  const days = Math.floor(remainingMs / (24 * 60 * 60 * 1000));
  const hours = Math.floor((remainingMs % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  if (days > 0) return `${days}d ${hours}h`;
  return `${Math.max(1, hours)}h`;
}

export function getTableFeltTrialRemainingMs(state: DailyState, itemId: string, now = Date.now()): number {
  if ((state.unlockedTableFelts || ['emerald_green']).includes(itemId)) return 0;
  const expiresAt = state.trialTableFelts?.[itemId] ?? 0;
  return expiresAt > now ? expiresAt - now : 0;
}

export function isTableFeltAccessible(state: DailyState, itemId: string, now = Date.now()): boolean {
  return (state.unlockedTableFelts || ['emerald_green']).includes(itemId) || getTableFeltTrialRemainingMs(state, itemId, now) > 0;
}

/** Unlocks a specific table felt for 1 day (24 hours) via rewarded ad and equips it immediately. */
export function grantTableFeltTrial(itemId: string, durationMs = ONE_DAY_TRIAL_MS): DailyState {
  const state = loadState();
  const expiresAt = Date.now() + Math.max(60_000, durationMs);
  const updated: DailyState = {
    ...state,
    trialTableFelts: {
      ...(state.trialTableFelts || {}),
      [itemId]: expiresAt,
    },
    selectedTableFelt: itemId,
  };
  saveState(updated);
  return updated;
}
