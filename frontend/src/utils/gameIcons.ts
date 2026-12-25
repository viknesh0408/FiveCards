export type GameIconName =
  | 'settings'
  | 'bot'
  | 'globe'
  | 'gift'
  | 'shop'
  | 'coin'
  | 'trophy'
  | 'medal-silver'
  | 'medal-bronze'
  | 'crown'
  | 'flame'
  | 'edit'
  | 'stats'
  | 'history'
  | 'scroll'
  | 'book'
  | 'sound'
  | 'vibrate'
  | 'battery'
  | 'sparkles'
  | 'lock'
  | 'user'
  | 'shield'
  | 'diamond'
  | 'seedling'
  | 'trash'
  | 'chat'
  | 'eye'
  | 'eye-off'
  | 'bell'
  | 'shuffle'
  | 'cards'
  | 'joker'
  | 'timer'
  | 'bolt'
  | 'rocket'
  | 'home'
  | 'key'
  | 'search'
  | 'warning'
  | 'refresh'
  | 'chart-up'
  | 'chart-down'
  | 'scale'
  | 'calendar'
  | 'target'
  | 'celebrate'
  | 'check'
  | 'cross'
  | 'bulb'
  | 'clover'
  | 'palette'
  | 'gamepad'
  | 'megaphone'
  | 'skull'
  | 'palm'
  | 'galaxy';

const EMOJI_TO_ICON: Record<string, GameIconName> = {
  '🪙': 'coin',
  '🃏': 'cards',
  '🎁': 'gift',
  '👑': 'crown',
  '🏆': 'trophy',
  '🥈': 'medal-silver',
  '🥉': 'medal-bronze',
  '🔥': 'flame',
  '🔔': 'bell',
  '🎯': 'target',
  '🎮': 'gamepad',
  '⭐': 'sparkles',
  '✨': 'sparkles',
  '🎖️': 'trophy',
  '💎': 'diamond',
  '🔮': 'diamond',
  '🌌': 'galaxy',
  '🤖': 'bot',
  '💀': 'skull',
  '🌴': 'palm',
  '⚙️': 'settings',
  '🌐': 'globe',
  '🛍️': 'shop',
  '✏️': 'edit',
  '📊': 'stats',
  '🕒': 'history',
  '📜': 'scroll',
  '📖': 'book',
  '🔊': 'sound',
  '📳': 'vibrate',
  '🔋': 'battery',
  '🔒': 'lock',
  '👤': 'user',
  '🛡️': 'shield',
  '🌱': 'seedling',
  '🗑️': 'trash',
  '💬': 'chat',
  '👁️': 'eye',
  '🔀': 'shuffle',
  '⚡': 'bolt',
  '🚀': 'rocket',
  '🏠': 'home',
  '🔑': 'key',
  '🔎': 'search',
  '⚠️': 'warning',
  '🔄': 'refresh',
  '📈': 'chart-up',
  '📉': 'chart-down',
  '⚖️': 'scale',
  '📅': 'calendar',
  '🎉': 'celebrate',
  '✓': 'check',
  '✅': 'check',
  '❌': 'cross',
  '💡': 'bulb',
  '🍀': 'clover',
  '🟩': 'palette',
  '📢': 'megaphone',
  '🐲': 'flame',
  '👽': 'galaxy',
  '🦊': 'user',
  '🐒': 'user',
  '🐼': 'user',
  '🦄': 'sparkles',
  '🌲': 'clover',
  '❤️': 'diamond',
  '🌊': 'globe',
  '🔧': 'settings',
  '💻': 'bot',
  '🌋': 'flame',
};

const VALID_ICON_NAMES = new Set<string>(Object.values(EMOJI_TO_ICON));

/**
 * Maps either a canonical GameIconName or a legacy persisted emoji icon string
 * (such as stored daily missions in localStorage) to a GameIconName.
 */
export function resolveGameIconName(raw: string, fallback: GameIconName = 'sparkles'): GameIconName {
  if (VALID_ICON_NAMES.has(raw)) {
    return raw as GameIconName;
  }
  return EMOJI_TO_ICON[raw] ?? fallback;
}
