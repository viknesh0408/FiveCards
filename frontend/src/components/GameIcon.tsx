import React from 'react';
import type { GameIconName } from '../utils/gameIcons';

export type { GameIconName };

interface GameIconProps {
  name: GameIconName;
  size?: number | string;
  color?: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Custom Five Cards vector icon set matching the emerald-gold-cyan card-table aesthetic,
 * replacing default Android OS emojis across menus, HUD, modals, and badges.
 */
export const GameIcon: React.FC<GameIconProps> = React.memo(({
  name,
  size = '1.05em',
  color = 'currentColor',
  className = '',
  style,
}) => {
  const s = typeof size === 'number' ? `${size}px` : size;

  const renderPaths = () => {
    switch (name) {
      case 'settings':
        return (
          <>
            <path d="M12 3l2 1.2 2.3-.2 1 2.1 2 1.2-.2 2.3L20.5 12l-1.4 2.4.2 2.3-2 1.2-1 2.1-2.3-.2L12 21l-2-1.2-2.3.2-1-2.1-2-1.2.2-2.3L3.5 12l1.4-2.4-.2-2.3 2-1.2 1-2.1 2.3.2Z" stroke={color} strokeWidth="1.75" strokeLinejoin="round" fill="none" />
            <circle cx="12" cy="12" r="3.2" stroke="#fbbf24" strokeWidth="1.85" fill="rgba(251,191,36,0.16)" />
          </>
        );
      case 'bot':
        return (
          <>
            <line x1="12" y1="2.5" x2="12" y2="5.5" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="12" cy="2.3" r="1.1" fill="#fbbf24" />
            <rect x="4.5" y="5.5" width="15" height="12.5" rx="4" stroke={color} strokeWidth="1.8" fill="rgba(34,211,238,0.12)" />
            <circle cx="9.2" cy="11.2" r="1.4" fill="#22d3ee" />
            <circle cx="14.8" cy="11.2" r="1.4" fill="#22d3ee" />
            <path d="M8.5 15h7" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M2.5 10.5v2.5M21.5 10.5v2.5" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
          </>
        );
      case 'globe':
        return (
          <>
            <circle cx="12" cy="12" r="9.2" stroke="#22d3ee" strokeWidth="1.8" fill="rgba(34,211,238,0.1)" />
            <ellipse cx="12" cy="12" rx="4.2" ry="9.2" stroke={color} strokeWidth="1.5" fill="none" />
            <path d="M3.2 9.2h17.6M3.2 14.8h17.6" stroke={color} strokeWidth="1.5" />
          </>
        );
      case 'gift':
        return (
          <>
            <rect x="4" y="10" width="16" height="10.5" rx="2" stroke={color} strokeWidth="1.8" fill="rgba(251,191,36,0.12)" />
            <rect x="3" y="6.8" width="18" height="3.5" rx="1.2" stroke="#fbbf24" strokeWidth="1.75" fill="rgba(251,191,36,0.22)" />
            <line x1="12" y1="6.8" x2="12" y2="20.5" stroke="#fbbf24" strokeWidth="1.8" />
            <path d="M12 6.8C10.5 3.6 6.8 3.6 7.4 6c.4 1.2 2.4 1 4.6.8ZM12 6.8c1.5-3.2 5.2-3.2 4.6-.8-.4 1.2-2.4 1-4.6.8Z" stroke="#fbbf24" strokeWidth="1.6" fill="none" />
          </>
        );
      case 'shop':
        return (
          <>
            <path d="M4.5 9h15l1.2 10.5a1.5 1.5 0 0 1-1.5 1.7H4.8a1.5 1.5 0 0 1-1.5-1.7L4.5 9Z" stroke={color} strokeWidth="1.8" fill="rgba(52,211,153,0.14)" strokeLinejoin="round" />
            <path d="M8.5 9V6.8a3.5 3.5 0 0 1 7 0V9" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" fill="none" />
            <path d="M12 12.5l1.8 2.4-1.8 2.4-1.8-2.4Z" fill="#fbbf24" />
          </>
        );
      case 'coin':
        return (
          <>
            <circle cx="12" cy="12" r="9" stroke="#f59e0b" strokeWidth="1.9" fill="#fbbf24" fillOpacity="0.22" />
            <circle cx="12" cy="12" r="6.2" stroke="#fde68a" strokeWidth="1.2" strokeDasharray="2 1.5" fill="none" />
            <path d="M13.8 8.8h-3.2l-.3 2.5h2a1.9 1.9 0 0 1 0 3.8h-2.2" stroke="#fbbf24" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case 'trophy':
        return (
          <>
            <path d="M7.5 4h9v5.2a4.5 4.5 0 0 1-9 0V4Z" stroke="#fbbf24" strokeWidth="1.8" fill="rgba(251,191,36,0.22)" />
            <path d="M7.5 5.5H4.5a1 1 0 0 0-1 1v1.2a3.2 3.2 0 0 0 4 3.1M16.5 5.5h3a1 1 0 0 1 1 1v1.2a3.2 3.2 0 0 1-4 3.1" stroke="#fbbf24" strokeWidth="1.7" fill="none" />
            <path d="M12 13.7V18M8.5 20h7l-.8-2h-5.4Z" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'medal-silver':
      case 'medal-bronze': {
        const ringColor = name === 'medal-silver' ? '#e2e8f0' : '#ea580c';
        return (
          <>
            <path d="M8 3l4 5 4-5" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <circle cx="12" cy="14" r="6.2" stroke={ringColor} strokeWidth="1.9" fill="rgba(255,255,255,0.12)" />
            <path d="M12 11.2l1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3Z" fill={ringColor} />
          </>
        );
      }
      case 'crown':
        return (
          <path d="M3.5 17.5h17l1-9.5-5 4-4.5-6-4.5 6-5-4 1 9.5Z" stroke="#fbbf24" strokeWidth="1.8" fill="rgba(251,191,36,0.28)" strokeLinejoin="round" />
        );
      case 'flame':
        return (
          <>
            <path d="M12.6 2.6c.4 3.2-2.6 4.6-2.8 7.1-.1 1 .5 1.8 1.2 2.2.2-1.6 1.4-2.7 2.6-3.3 2.5 1.7 3.8 4.1 3.8 6.8a5.4 5.4 0 1 1-10.8 0c0-3.6 2.5-7 6-12.8Z" stroke="#f97316" strokeWidth="1.7" fill="rgba(251,146,60,0.28)" strokeLinejoin="round" />
            <path d="M12 13.5c1.3 1.1 2 2.2 2 3.3a2 2 0 1 1-4 0c0-1 .7-2.2 2-3.3Z" fill="#fbbf24" />
          </>
        );
      case 'edit':
        return (
          <>
            <path d="M14.8 4.5l4.7 4.7L8.5 20.2H3.8v-4.7L14.8 4.5Z" stroke="#22d3ee" strokeWidth="1.8" fill="rgba(34,211,238,0.14)" strokeLinejoin="round" />
            <path d="M12.6 6.7l4.7 4.7" stroke="#fbbf24" strokeWidth="1.7" />
          </>
        );
      case 'stats':
        return (
          <>
            <rect x="4" y="13" width="3.8" height="7" rx="1" stroke="#34d399" strokeWidth="1.7" fill="rgba(52,211,153,0.2)" />
            <rect x="10.1" y="8" width="3.8" height="12" rx="1" stroke="#22d3ee" strokeWidth="1.7" fill="rgba(34,211,238,0.22)" />
            <rect x="16.2" y="4" width="3.8" height="16" rx="1" stroke="#fbbf24" strokeWidth="1.7" fill="rgba(251,191,36,0.24)" />
          </>
        );
      case 'history':
        return (
          <>
            <path d="M4.2 12a7.8 7.8 0 1 0 2.3-5.5L4 9" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M4 4.8V9h4.2" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M12 7.8v4.6l3 1.8" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case 'scroll':
        return (
          <>
            <path d="M7 4h11a2 2 0 0 1 2 2v11a3 3 0 0 1-3 3H6a2 2 0 0 1-2-2V7a3 3 0 0 1 3-3Z" stroke="#fbbf24" strokeWidth="1.75" fill="rgba(251,191,36,0.12)" />
            <path d="M8.5 9h7M8.5 12.5h7M8.5 16h4.5" stroke={color} strokeWidth="1.6" strokeLinecap="round" />
          </>
        );
      case 'book':
        return (
          <>
            <path d="M3.5 5.5A2.5 2.5 0 0 1 6 3h5.5v16.5H6a2.5 2.5 0 0 0-2.5 2.5V5.5ZM20.5 5.5A2.5 2.5 0 0 0 18 3h-5.5v16.5H18a2.5 2.5 0 0 1 2.5 2.5V5.5Z" stroke="#22d3ee" strokeWidth="1.75" fill="rgba(34,211,238,0.12)" strokeLinejoin="round" />
          </>
        );
      case 'sound':
        return (
          <>
            <path d="M4.5 9.5H8l5-4.2v13.4L8 14.5H4.5v-5Z" stroke={color} strokeWidth="1.8" fill="rgba(52,211,153,0.18)" strokeLinejoin="round" />
            <path d="M16.2 8.5a5 5 0 0 1 0 7M18.8 6a8.5 8.5 0 0 1 0 12" stroke="#34d399" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          </>
        );
      case 'vibrate':
        return (
          <>
            <rect x="7.5" y="4" width="9" height="16" rx="2.2" stroke={color} strokeWidth="1.8" fill="rgba(34,211,238,0.12)" />
            <path d="M4.2 8.5l-1.5 2 1.5 2-1.5 2M19.8 8.5l1.5 2-1.5 2 1.5 2" stroke="#fbbf24" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case 'battery':
        return (
          <>
            <rect x="3" y="6.5" width="16.5" height="11" rx="2.2" stroke="#34d399" strokeWidth="1.8" fill="rgba(52,211,153,0.12)" />
            <path d="M21 10v4" stroke="#34d399" strokeWidth="2" strokeLinecap="round" />
            <path d="M12.2 8.5L9.5 12h3l-1.3 3.5L14 12h-3l1.2-3.5Z" fill="#fbbf24" />
          </>
        );
      case 'sparkles':
        return (
          <>
            <path d="M12 3l1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7Z" stroke="#fbbf24" strokeWidth="1.6" fill="rgba(251,191,36,0.28)" strokeLinejoin="round" />
            <path d="M18.5 14.5l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8Z" fill="#22d3ee" />
          </>
        );
      case 'lock':
        return (
          <>
            <rect x="5" y="10.5" width="14" height="10" rx="2.5" stroke="#fbbf24" strokeWidth="1.8" fill="rgba(251,191,36,0.15)" />
            <path d="M8 10.5V7.8a4 4 0 0 1 8 0v2.7" stroke={color} strokeWidth="1.8" strokeLinecap="round" fill="none" />
            <circle cx="12" cy="15.3" r="1.3" fill="#fbbf24" />
          </>
        );
      case 'user':
        return (
          <>
            <circle cx="12" cy="8" r="3.8" stroke="#22d3ee" strokeWidth="1.8" fill="rgba(34,211,238,0.15)" />
            <path d="M4.8 19.8c0-3.4 3.2-5.4 7.2-5.4s7.2 2 7.2 5.4" stroke={color} strokeWidth="1.8" strokeLinecap="round" fill="none" />
          </>
        );
      case 'shield':
        return (
          <>
            <path d="M12 3l7.5 3v5.5c0 4.8-3.2 8.2-7.5 9.7-4.3-1.5-7.5-4.9-7.5-9.7V6L12 3Z" stroke="#22d3ee" strokeWidth="1.8" fill="rgba(34,211,238,0.14)" strokeLinejoin="round" />
            <path d="M12 8l1.2 2.4 2.6.4-1.9 1.8.5 2.6-2.4-1.2-2.4 1.2.5-2.6-1.9-1.8 2.6-.4Z" fill="#fbbf24" />
          </>
        );
      case 'diamond':
        return (
          <path d="M6.5 4h11l3.5 5-9 11-9-11L6.5 4Z" stroke="#c084fc" strokeWidth="1.8" fill="rgba(192,132,252,0.22)" strokeLinejoin="round" />
        );
      case 'seedling':
        return (
          <>
            <path d="M12 20v-9" stroke="#34d399" strokeWidth="1.8" strokeLinecap="round" />
            <path d="M12 12c-4.5 0-7-2.5-7-6.5 4.2 0 7 2.2 7 6.5ZM12 14c4.5 0 7-2.5 7-6.5-4.2 0-7 2.2-7 6.5Z" stroke="#34d399" strokeWidth="1.7" fill="rgba(52,211,153,0.24)" strokeLinejoin="round" />
          </>
        );
      case 'trash':
        return (
          <>
            <path d="M4.5 7h15M9.5 4h5M7 7l1 13h8l1-13" stroke="#f87171" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="rgba(248,113,113,0.1)" />
            <path d="M10.5 11v5.5M13.5 11v5.5" stroke="#f87171" strokeWidth="1.6" strokeLinecap="round" />
          </>
        );
      case 'chat':
        return (
          <>
            <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7.5a2.5 2.5 0 0 1-2.5 2.5H9.5L5 20.2v-3.7A2.5 2.5 0 0 1 4 14V6.5Z" stroke="#22d3ee" strokeWidth="1.8" fill="rgba(34,211,238,0.14)" strokeLinejoin="round" />
            <circle cx="8.8" cy="10.2" r="1" fill="#fbbf24" />
            <circle cx="12" cy="10.2" r="1" fill="#fbbf24" />
            <circle cx="15.2" cy="10.2" r="1" fill="#fbbf24" />
          </>
        );
      case 'eye':
        return (
          <>
            <path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Z" stroke="#22d3ee" strokeWidth="1.8" fill="rgba(34,211,238,0.1)" />
            <circle cx="12" cy="12" r="2.8" fill="#fbbf24" />
          </>
        );
      case 'eye-off':
        return (
          <>
            <path d="M4 4l16 16M9.8 6.4A10 10 0 0 1 21.5 12a12 12 0 0 1-3.3 3.9M6.2 8.2A12 12 0 0 0 2.5 12s3.5 6 9.5 6a9.8 9.8 0 0 0 4.2-.9" stroke="#94a3b8" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          </>
        );
      case 'bell':
        return (
          <>
            <path d="M6.5 10a5.5 5.5 0 0 1 11 0c0 4.5 2 6 2 6H4.5s2-1.5 2-6Z" stroke="#fbbf24" strokeWidth="1.8" fill="rgba(251,191,36,0.2)" strokeLinejoin="round" />
            <path d="M10 18.5a2 2 0 0 0 4 0" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" />
          </>
        );
      case 'shuffle':
        return (
          <path d="M16 4h4v4M4 18l5-5M15 7l5-3M4 6l16 12M16 20h4v-4" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        );
      case 'cards':
        return (
          <>
            <rect x="4" y="6" width="10.5" height="14.5" rx="2" transform="rotate(-10 9 13)" stroke="#22d3ee" strokeWidth="1.6" fill="rgba(34,211,238,0.12)" />
            <rect x="9" y="4.5" width="11" height="15" rx="2" transform="rotate(6 14 12)" stroke="#fbbf24" strokeWidth="1.8" fill="rgba(251,191,36,0.18)" />
            <path d="M14.5 9.2l1.6 2.2-1.6 2.2-1.6-2.2Z" fill="#fbbf24" />
          </>
        );
      case 'joker':
        return (
          <>
            <rect x="5" y="3.5" width="14" height="17" rx="2.5" stroke="#fbbf24" strokeWidth="1.8" fill="rgba(251,191,36,0.18)" />
            <path d="M12 7.2l1.3 2.7 3 .4-2.2 2 .6 3-2.7-1.4-2.7 1.4.6-3-2.2-2 3-.4Z" fill="#fbbf24" />
          </>
        );
      case 'timer':
        return (
          <>
            <path d="M9.5 3h5M12 6.5V5" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="12" cy="13.5" r="7.2" stroke="#22d3ee" strokeWidth="1.8" fill="rgba(34,211,238,0.12)" />
            <path d="M12 9.5v4l2.8 1.8" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" />
          </>
        );
      case 'bolt':
        return (
          <path d="M13 2.5L5.5 13h5.5l-1 8.5L18.5 11H13V2.5Z" stroke="#fbbf24" strokeWidth="1.7" fill="rgba(251,191,36,0.28)" strokeLinejoin="round" />
        );
      case 'rocket':
        return (
          <>
            <path d="M14.5 3.5c3.5.4 5.6 2.5 6 6-1.5 3.8-4.5 6.8-8.3 8.3L7 12.6C8.5 8.8 11.5 5.8 14.5 3.5Z" stroke="#22d3ee" strokeWidth="1.8" fill="rgba(34,211,238,0.16)" strokeLinejoin="round" />
            <circle cx="14.5" cy="9.5" r="1.6" fill="#fbbf24" />
            <path d="M6.5 14.5L4 17l3 3 2.5-2.5" stroke="#fbbf24" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case 'home':
        return (
          <>
            <path d="M3.5 11L12 4l8.5 7v8.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5V11Z" stroke="#34d399" strokeWidth="1.8" fill="rgba(52,211,153,0.14)" strokeLinejoin="round" />
            <rect x="9.8" y="13.5" width="4.4" height="7.5" rx="1" stroke="#fbbf24" strokeWidth="1.6" fill="rgba(251,191,36,0.16)" />
          </>
        );
      case 'key':
        return (
          <>
            <circle cx="8" cy="14.5" r="4" stroke="#fbbf24" strokeWidth="1.8" fill="rgba(251,191,36,0.18)" />
            <path d="M11 11.7l7.5-7.2M16 7l2.5 2.5M18 5l2 2" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" />
          </>
        );
      case 'search':
        return (
          <>
            <circle cx="10.5" cy="10.5" r="6.2" stroke="#22d3ee" strokeWidth="1.9" fill="rgba(34,211,238,0.12)" />
            <path d="M15.2 15.2l4.8 4.8" stroke="#fbbf24" strokeWidth="2.1" strokeLinecap="round" />
          </>
        );
      case 'warning':
        return (
          <>
            <path d="M12 3.5L2.8 19.5h18.4L12 3.5Z" stroke="#fbbf24" strokeWidth="1.8" fill="rgba(251,191,36,0.18)" strokeLinejoin="round" />
            <path d="M12 9.5v4.5M12 16.8v.4" stroke="#fbbf24" strokeWidth="2" strokeLinecap="round" />
          </>
        );
      case 'refresh':
        return (
          <>
            <path d="M19.5 11a7.5 7.5 0 0 0-13.4-4.2L4 9M4.5 13a7.5 7.5 0 0 0 13.4 4.2L20 15" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M4 5v4h4M20 19v-4h-4" stroke="#34d399" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case 'chart-up':
        return (
          <>
            <path d="M4 17l5.2-5.2 3.6 3.2L20 7.5" stroke="#34d399" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M15.5 7.5H20V12" stroke="#34d399" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case 'chart-down':
        return (
          <>
            <path d="M4 7.5l5.2 5.2 3.6-3.2L20 17" stroke="#f87171" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M15.5 17H20v-4.5" stroke="#f87171" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );
      case 'scale':
        return (
          <>
            <path d="M12 4v16M7 20h10M5 7h14M6.5 7l-2.5 5.5h5L6.5 7ZM17.5 7l-2.5 5.5h5L17.5 7Z" stroke="#22d3ee" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="rgba(34,211,238,0.12)" />
          </>
        );
      case 'calendar':
        return (
          <>
            <rect x="4" y="5.5" width="16" height="15" rx="2.5" stroke="#22d3ee" strokeWidth="1.8" fill="rgba(34,211,238,0.12)" />
            <path d="M8 3.5v4M16 3.5v4M4 10h16" stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="12" cy="15" r="1.7" fill="#34d399" />
          </>
        );
      case 'target':
        return (
          <>
            <circle cx="12" cy="12" r="8.5" stroke="#22d3ee" strokeWidth="1.7" fill="none" />
            <circle cx="12" cy="12" r="5" stroke="#fbbf24" strokeWidth="1.7" fill="none" />
            <circle cx="12" cy="12" r="2" fill="#f87171" />
          </>
        );
      case 'celebrate':
        return (
          <>
            <path d="M5 19l4.5-10.5L15.5 14.5 5 19Z" stroke="#fbbf24" strokeWidth="1.75" fill="rgba(251,191,36,0.25)" strokeLinejoin="round" />
            <circle cx="17" cy="6.5" r="1.2" fill="#22d3ee" />
            <circle cx="19.5" cy="11.5" r="1.1" fill="#34d399" />
            <circle cx="12" cy="4.5" r="1.1" fill="#f472b6" />
          </>
        );
      case 'check':
        return (
          <path d="M5.5 12.5l4.2 4.2L18.8 7.5" stroke="#34d399" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        );
      case 'cross':
        return (
          <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" stroke="#f87171" strokeWidth="2.3" strokeLinecap="round" />
        );
      case 'bulb':
        return (
          <>
            <path d="M9.5 16.5h5M10 19.5h4M8.5 14.2A5.5 5.5 0 1 1 15.5 14.2c-.8.7-1.2 1.4-1.3 2.3H9.8c-.1-.9-.5-1.6-1.3-2.3Z" stroke="#fbbf24" strokeWidth="1.75" fill="rgba(251,191,36,0.18)" strokeLinejoin="round" />
          </>
        );
      case 'clover':
        return (
          <>
            <circle cx="9.2" cy="8.8" r="3" stroke="#34d399" strokeWidth="1.6" fill="rgba(52,211,153,0.22)" />
            <circle cx="14.8" cy="8.8" r="3" stroke="#34d399" strokeWidth="1.6" fill="rgba(52,211,153,0.22)" />
            <circle cx="9.2" cy="13.8" r="3" stroke="#34d399" strokeWidth="1.6" fill="rgba(52,211,153,0.22)" />
            <circle cx="14.8" cy="13.8" r="3" stroke="#34d399" strokeWidth="1.6" fill="rgba(52,211,153,0.22)" />
            <path d="M12 14v6" stroke="#34d399" strokeWidth="1.8" strokeLinecap="round" />
          </>
        );
      case 'palette':
        return (
          <>
            <rect x="4" y="4" width="16" height="16" rx="4" stroke="#34d399" strokeWidth="1.8" fill="rgba(52,211,153,0.22)" />
            <path d="M12 7.5l3 4.5-3 4.5-3-4.5Z" fill="#fbbf24" />
          </>
        );
      case 'gamepad':
        return (
          <>
            <rect x="3.5" y="7" width="17" height="10" rx="4.5" stroke="#22d3ee" strokeWidth="1.8" fill="rgba(34,211,238,0.14)" />
            <path d="M8 10v4M6 12h4" stroke={color} strokeWidth="1.8" strokeLinecap="round" />
            <circle cx="15" cy="11" r="1" fill="#fbbf24" />
            <circle cx="17" cy="13" r="1" fill="#34d399" />
          </>
        );
      case 'megaphone':
        return (
          <>
            <path d="M4.5 10.5v3h3.2l7.8 4V6.5l-7.8 4H4.5Z" stroke="#fbbf24" strokeWidth="1.8" fill="rgba(251,191,36,0.18)" strokeLinejoin="round" />
            <path d="M18.5 9.5a3.5 3.5 0 0 1 0 5" stroke="#22d3ee" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          </>
        );
      case 'skull':
        return (
          <>
            <path d="M6.5 11.5a5.5 5.5 0 1 1 11 0c0 2-1 3.5-2 4.3v2.7h-7v-2.7c-1-.8-2-2.3-2-4.3Z" stroke="#22d3ee" strokeWidth="1.75" fill="rgba(34,211,238,0.14)" />
            <circle cx="9.8" cy="11.5" r="1.2" fill="#f87171" />
            <circle cx="14.2" cy="11.5" r="1.2" fill="#f87171" />
          </>
        );
      case 'palm':
        return (
          <>
            <path d="M12 20c0-5 .5-8 1.5-11" stroke="#fbbf24" strokeWidth="1.9" strokeLinecap="round" />
            <path d="M13.5 9C10 6 6.5 7 5 9.5M13.5 9c3.5-3 7-2 8.5.5M13.5 9c-2-3.5-5-4.5-7-3.5M13.5 9c2-3.5 5-4.5 7-3.5" stroke="#34d399" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          </>
        );
      case 'galaxy':
        return (
          <>
            <circle cx="12" cy="12" r="2.2" fill="#fbbf24" />
            <ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-28 12 12)" stroke="#c084fc" strokeWidth="1.7" fill="none" />
            <ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(28 12 12)" stroke="#22d3ee" strokeWidth="1.4" fill="none" />
          </>
        );
    }
  };

  return (
    <svg
      width={s}
      height={s}
      viewBox="0 0 24 24"
      fill="none"
      className={`game-icon ${className}`.trim()}
      style={{
        display: 'inline-block',
        verticalAlign: '-0.18em',
        flexShrink: 0,
        ...style,
      }}
      aria-hidden="true"
    >
      {renderPaths()}
    </svg>
  );
});
