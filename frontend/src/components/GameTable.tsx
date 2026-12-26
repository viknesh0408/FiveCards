import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import type { SanitizedGame, SanitizedPlayer, Spectator, ChatMessage } from '../hooks/useWebSocket';
import type { Card as CardType } from '../utils/gameHelpers';
import { getRankDisplay, getAvatarPic, calculateHandValue } from '../utils/gameHelpers';
import { Card } from './Card';
import { Scoreboard } from './Scoreboard';
import { AvatarImage } from './AvatarImage';
import { Share } from '@capacitor/share';
import { Clipboard } from '@capacitor/clipboard';
import { useVoiceChat } from '../hooks/useVoiceChat';
import { hapticSelection, hapticMedium, hapticTap } from '../utils/haptics';
import { soundEffects } from '../utils/soundEffects';
import { getDailyState } from '../utils/dailySystem';
import type { Client } from '@stomp/stompjs';
import { GameIcon } from './GameIcon';
import {
  maskProfanity,
  getBlockedPlayers,
  setPlayerBlocked,
  getMutedVoicePeers,
  setPeerVoiceMuted,
  recordPlayerReport,
} from '../utils/chatFilter';

// Isolated 1-second timer hook so only the tiny timer UI re-renders per second (not the full GameTable)
const useTurnTimeLeft = (
  turnStartedAt: number | null | undefined,
  serverTime: number | null | undefined,
  active: boolean
): number | null => {
  const clockOffsetRef = useRef<number>(0);

  useEffect(() => {
    if (typeof serverTime === 'number' && serverTime > 0) {
      clockOffsetRef.current = serverTime - Date.now();
    } else {
      clockOffsetRef.current = 0;
    }
  }, [serverTime]);

  const computeRemaining = (startTs: number, offset: number): number => {
    const serverNow = Date.now() + offset;
    const elapsed = Math.max(0, Math.floor((serverNow - startTs) / 1000));
    return Math.min(60, Math.max(0, 60 - elapsed));
  };

  const [timeLeft, setTimeLeft] = useState<number | null>(() => {
    if (!active || !turnStartedAt) return null;
    const initialOffset = typeof serverTime === 'number' && serverTime > 0 ? serverTime - Date.now() : 0;
    return computeRemaining(turnStartedAt, initialOffset);
  });

  useEffect(() => {
    if (!active || !turnStartedAt) {
      return;
    }
    const updateTimer = () => {
      setTimeLeft(computeRemaining(turnStartedAt, clockOffsetRef.current));
    };
    updateTimer();
    const interval = setInterval(updateTimer, 1000);
    return () => clearInterval(interval);
  }, [active, turnStartedAt, serverTime]);

  return active && turnStartedAt ? timeLeft : null;
};

const TurnTimerRing = React.memo<{
  turnStartedAt?: number | null;
  serverTime?: number | null;
  active: boolean;
  showOverlay?: boolean;
}>(({
  turnStartedAt,
  serverTime,
  active,
  showOverlay = false,
}) => {
  const timeLeft = useTurnTimeLeft(turnStartedAt, serverTime, active);
  if (!active) return null;

  return (
    <>
      <svg
        className="timer-progress-ring"
        viewBox="0 0 44 44"
        style={{
          position: 'absolute',
          inset: '-3px',
          transform: 'rotate(-90deg)',
          overflow: 'visible',
          pointerEvents: 'none',
          filter: `drop-shadow(0 0 4px ${timeLeft !== null && timeLeft <= 15 ? 'var(--color-red)' : 'var(--color-green)'})`
        }}
      >
        <circle
          cx="22"
          cy="22"
          r="19"
          stroke="rgba(255, 255, 255, 0.08)"
          strokeWidth="2"
          fill="transparent"
        />
        <circle
          cx="22"
          cy="22"
          r="19"
          stroke={timeLeft !== null && timeLeft <= 15 ? 'var(--color-red)' : 'var(--color-green)'}
          strokeWidth="2.5"
          fill="transparent"
          strokeDasharray="119.38"
          strokeDashoffset={119.38 * (1 - (timeLeft ?? 60) / 60)}
          strokeLinecap="round"
          style={{ transition: 'stroke-dashoffset 1s linear' }}
        />
      </svg>
      {showOverlay && (
        <div className={`avatar-timer-overlay ${timeLeft !== null && timeLeft <= 15 ? 'warning' : ''}`}>
          {timeLeft !== null ? timeLeft : 60}
        </div>
      )}
    </>
  );
});

const TurnTimerClockIcon = React.memo<{
  turnStartedAt?: number | null;
  serverTime?: number | null;
  active: boolean;
}>(({ turnStartedAt, serverTime, active }) => {
  const timeLeft = useTurnTimeLeft(turnStartedAt, serverTime, active);
  const isWarning = active && timeLeft !== null && timeLeft <= 15;
  return (
    <svg className={`hud-svg-icon clock-icon ${isWarning ? 'warning-speed' : ''}`} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <polyline points="12 6 12 12 16 14" />
    </svg>
  );
});

const TurnTimerBadge = React.memo<{
  turnStartedAt?: number | null;
  serverTime?: number | null;
  active: boolean;
}>(({ turnStartedAt, serverTime, active }) => {
  const timeLeft = useTurnTimeLeft(turnStartedAt, serverTime, active);
  const warnedTurnRef = useRef<number | null>(null);

  useEffect(() => {
    if (!active || !turnStartedAt || timeLeft === null) return;
    if (timeLeft <= 10 && timeLeft > 0 && warnedTurnRef.current !== turnStartedAt) {
      warnedTurnRef.current = turnStartedAt;
      soundEffects.playClick();
      hapticTap();
    }
  }, [active, turnStartedAt, timeLeft]);

  if (!active || timeLeft === null) return null;
  return (
    <div className={`hand-instructions-timer ${timeLeft <= 15 ? 'warning' : ''}`}>
      ⏱️ {timeLeft}s
    </div>
  );
});

type HandCard = CardType & { clientId: string };

interface HandCardItemProps {
  card: HandCard;
  index: number;
  selected: boolean;
  className: string;
  jokerRank?: string | null;
  cardBack: string;
  glowEnabled: boolean;
  onCardClick: (card: HandCard) => void;
  onDragStartIdx: (e: React.DragEvent, idx: number) => void;
  onDragOverIdx: (e: React.DragEvent, idx: number) => void;
  onDragEnd: () => void;
  onTouchStartIdx: (e: React.TouchEvent, idx: number) => void;
  onTouchMove: (e: React.TouchEvent) => void;
  onTouchEndCard: (e: React.TouchEvent, card: HandCard) => void;
}

const HandCardItem = React.memo<HandCardItemProps>(({
  card,
  index,
  selected,
  className,
  jokerRank,
  cardBack,
  glowEnabled,
  onCardClick,
  onDragStartIdx,
  onDragOverIdx,
  onDragEnd,
  onTouchStartIdx,
  onTouchMove,
  onTouchEndCard,
}) => {
  const handleClick = useCallback(() => onCardClick(card), [onCardClick, card]);
  const handleDragStart = useCallback((e: React.DragEvent) => onDragStartIdx(e, index), [onDragStartIdx, index]);
  const handleDragOver = useCallback((e: React.DragEvent) => onDragOverIdx(e, index), [onDragOverIdx, index]);
  const handleTouchStart = useCallback((e: React.TouchEvent) => onTouchStartIdx(e, index), [onTouchStartIdx, index]);
  const handleTouchEnd = useCallback((e: React.TouchEvent) => onTouchEndCard(e, card), [onTouchEndCard, card]);

  return (
    <Card
      card={card}
      selected={selected}
      className={className}
      onClick={handleClick}
      jokerRank={jokerRank}
      cardBack={cardBack}
      glowEnabled={glowEnabled}
      draggable={true}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={onDragEnd}
      onTouchStart={handleTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={handleTouchEnd}
      dataIndex={index}
      dataClientId={card.clientId}
    />
  );
});

interface OpponentSlotProps {
  opp: SanitizedPlayer;
  isOpponentTurn: boolean;
  turnStartedAt?: number | null;
  serverTime?: number | null;
  speaking: boolean;
  activeReaction: { emoji: string } | undefined;
  revealHands: boolean;
  selectedBack: string;
  cardGlowEnabled: boolean;
  jokerRank: string | null | undefined;
  avatarPic: string | null;
  canModerate?: boolean;
  isVoiceMuted?: boolean;
  isChatBlocked?: boolean;
  onModerate?: (opp: SanitizedPlayer) => void;
}

interface GameTableProps {
  gameState: SanitizedGame;
  currentPlayerId: string;
  isSpectator?: boolean;
  onDraw: (fromDiscard: boolean) => void;
  onDiscard: (card: CardType) => void;
  onDiscardMulti: (cards: CardType[]) => void;
  onTick: () => void;
  onEndTurn: () => void;
  onLeave: () => void;
  onReady: () => void;
  latestReaction: { playerId: string; emoji: string; id: string } | null;
  onSendReaction: (emoji: string) => void;
  // Voice chat
  stompClientRef: React.MutableRefObject<Client | null>;
  connected: boolean;
  chatMessages: ChatMessage[];
  onSendChatMessage: (msg: string) => void;
  isOffline?: boolean;
  onRegisterBackButton?: (handler: (() => boolean) | null) => void;
}

const OpponentSlot = React.memo<OpponentSlotProps>(({
  opp,
  isOpponentTurn,
  turnStartedAt,
  serverTime,
  speaking,
  activeReaction,
  revealHands,
  selectedBack,
  cardGlowEnabled,
  jokerRank,
  avatarPic,
  canModerate = false,
  isVoiceMuted = false,
  isChatBlocked = false,
  onModerate,
}) => {
  return (
    <div className="opponent-slot">
      <div
        className={`opponent-avatar-card glass-panel ${isOpponentTurn ? 'active-turn' : ''} ${opp.declaredTick ? 'declared-tick' : ''} ${speaking ? 'voice-speaking' : ''}`}
        onClick={() => { if (canModerate && onModerate) onModerate(opp); }}
        style={canModerate ? { cursor: 'pointer' } : undefined}
        title={canModerate ? `Tap to mute, block, or report ${opp.name}` : undefined}
      >
        <div className="avatar-wrapper">
          <TurnTimerRing turnStartedAt={turnStartedAt} serverTime={serverTime} active={isOpponentTurn} showOverlay={true} />
          <div className="avatar-circle" style={{ borderColor: opp.disconnected ? 'rgba(251, 191, 36, 0.7)' : 'var(--color-cyan)' }}>
            <AvatarImage picId={avatarPic} name={opp.name} className="mm-avatar-img" />
          </div>
        </div>
        <div className="avatar-info">
          <span className="avatar-name" style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            <span>{opp.name}</span>
            {(isVoiceMuted || isChatBlocked) && (
              <span style={{ fontSize: '0.6rem', color: 'var(--color-red)', fontWeight: 800 }}>
                {isChatBlocked ? '🚫' : '🔇'}
              </span>
            )}
          </span>
          {opp.disconnected && (
            <span
              style={{
                fontSize: '0.6rem',
                fontWeight: 700,
                color: '#fbbf24',
                background: 'rgba(251, 191, 36, 0.14)',
                border: '1px solid rgba(251, 191, 36, 0.35)',
                borderRadius: '999px',
                padding: '1px 6px',
                marginTop: '2px',
                lineHeight: 1.2,
                whiteSpace: 'nowrap',
              }}
            >
              Reconnecting…
            </span>
          )}
        </div>
        {activeReaction && (
          <div className="reaction-bubble-opponent">
            {activeReaction.emoji}
          </div>
        )}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
        <div className="opponent-mini-hand" style={{ display: 'flex', gap: '2px' }}>
          {revealHands && opp.hand && opp.hand.length > 0 ? (
            opp.hand.map((card: CardType, cIdx: number) => (
              <Card key={cIdx} card={card} jokerRank={jokerRank} cardBack={selectedBack} glowEnabled={cardGlowEnabled} />
            ))
          ) : (
            Array.from({ length: opp.cardCount || 5 }).map((_, cIdx) => (
              <div key={cIdx} className={`card-back card-back-${selectedBack}`} />
            ))
          )}
        </div>
        {revealHands && opp.hand && opp.hand.length > 0 && (
          <div 
            className="opponent-hand-sum" 
            style={{ 
              fontSize: '0.62rem', 
              fontWeight: 800, 
              color: 'var(--color-green)', 
              background: 'rgba(52, 211, 153, 0.12)', 
              padding: '1.5px 5px', 
              borderRadius: '4px', 
              border: '0.5px solid rgba(52, 211, 153, 0.25)',
              textShadow: '0 0 4px rgba(52,211,153,0.2)',
              marginTop: '1px',
              pointerEvents: 'none',
              whiteSpace: 'nowrap'
            }}
          >
            Total: {calculateHandValue(opp.hand, jokerRank)}
          </div>
        )}
      </div>
    </div>
  );
}, (prevProps, nextProps) => {
  if (!prevProps.isOpponentTurn && !nextProps.isOpponentTurn) {
    return (
      prevProps.opp === nextProps.opp &&
      prevProps.speaking === nextProps.speaking &&
      prevProps.activeReaction === nextProps.activeReaction &&
      prevProps.revealHands === nextProps.revealHands &&
      prevProps.selectedBack === nextProps.selectedBack &&
      prevProps.cardGlowEnabled === nextProps.cardGlowEnabled &&
      prevProps.jokerRank === nextProps.jokerRank &&
      prevProps.avatarPic === nextProps.avatarPic &&
      prevProps.canModerate === nextProps.canModerate &&
      prevProps.isVoiceMuted === nextProps.isVoiceMuted &&
      prevProps.isChatBlocked === nextProps.isChatBlocked
    );
  }
  return (
    prevProps.turnStartedAt === nextProps.turnStartedAt &&
    prevProps.serverTime === nextProps.serverTime &&
    prevProps.isOpponentTurn === nextProps.isOpponentTurn &&
    prevProps.opp === nextProps.opp &&
    prevProps.speaking === nextProps.speaking &&
    prevProps.activeReaction === nextProps.activeReaction &&
    prevProps.revealHands === nextProps.revealHands &&
    prevProps.selectedBack === nextProps.selectedBack &&
    prevProps.cardGlowEnabled === nextProps.cardGlowEnabled &&
    prevProps.jokerRank === nextProps.jokerRank &&
    prevProps.avatarPic === nextProps.avatarPic &&
    prevProps.canModerate === nextProps.canModerate &&
    prevProps.isVoiceMuted === nextProps.isVoiceMuted &&
    prevProps.isChatBlocked === nextProps.isChatBlocked
  );
});

interface ChatMessagesListProps {
  chatMessages: ChatMessage[];
  currentPlayerId: string;
}

const ChatMessagesList = React.memo<ChatMessagesListProps>(({ chatMessages, currentPlayerId }) => {
  if (chatMessages.length === 0) {
    return (
      <div style={{ margin: 'auto', textAlign: 'center', color: 'rgba(255,255,255,0.25)', fontSize: '0.85rem' }}>
        <span style={{ display: 'flex', justifyContent: 'center', marginBottom: '8px' }}><GameIcon name="chat" size={30} /></span>
        No messages yet.<br/>Type below to say hi!
      </div>
    );
  }

  return (
    <>
      {chatMessages.map(msg => {
        const isMe = msg.playerId === currentPlayerId;
        return (
          <div 
            key={msg.id}
            style={{
              alignSelf: isMe ? 'flex-end' : 'flex-start',
              maxWidth: '80%',
              display: 'flex', flexDirection: 'column',
              alignItems: isMe ? 'flex-end' : 'flex-start'
            }}
          >
            {/* Sender Name */}
            <span style={{ fontSize: '0.68rem', color: isMe ? 'var(--color-cyan)' : 'rgba(255,255,255,0.4)', marginBottom: '2px', fontWeight: 700 }}>
              {msg.playerName}
            </span>
            {/* Message Bubble */}
            <div style={{
              background: isMe ? 'linear-gradient(135deg, #0e7490 0%, #0891b2 100%)' : 'rgba(255,255,255,0.04)',
              border: isMe ? '1px solid rgba(34, 211, 238, 0.2)' : '1px solid rgba(255,255,255,0.06)',
              borderRadius: isMe ? '12px 12px 2px 12px' : '12px 12px 12px 2px',
              padding: '8px 12px',
              fontSize: '0.82rem',
              color: '#fff',
              wordBreak: 'break-word',
              boxShadow: '0 2px 8px rgba(0,0,0,0.15)'
            }}>
              {msg.message}
            </div>
          </div>
        );
      })}
    </>
  );
});

export const GameTable: React.FC<GameTableProps> = ({
  gameState,
  currentPlayerId,
  isSpectator = false,
  onDraw,
  onDiscard,
  onDiscardMulti,
  onTick,
  onLeave,
  onReady,
  latestReaction,
  onSendReaction,
  stompClientRef,
  connected,
  chatMessages,
  onSendChatMessage,
  isOffline = false,
  onRegisterBackButton,
}) => {
  const [displayedGameState, setDisplayedGameState] = useState<SanitizedGame>(gameState);
  const { gameId, players, currentRound, status, isMultiplayer } = displayedGameState;
  const bufferedStateRef = useRef<SanitizedGame>(gameState);
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>([]);
  const [isPickingFromPile, setIsPickingFromPile] = useState<boolean>(false);
  const [animateHand, setAnimateHand] = useState<boolean>(true);
  const [drawIdleGlow, setDrawIdleGlow] = useState<boolean>(false);
  const drawTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showScoreboard, setShowScoreboard] = useState<boolean>(false);
  const [showDeclareConfirm, setShowDeclareConfirm] = useState<boolean>(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState<boolean>(false);
  const [activeReactions, setActiveReactions] = useState<Record<string, { emoji: string; timestamp: number }>>({});
  const [showEmojiPicker, setShowEmojiPicker] = useState<boolean>(false);
  const [tutorialActive, setTutorialActive] = useState<boolean>(false);
  const [tutorialStep, setTutorialStep] = useState<number>(0);
  const [copiedToastText, setCopiedToastText] = useState<string | null>(null);
  const [revealHands, setRevealHands] = useState<boolean>(true);

  const [showChatPanel, setShowChatPanel] = useState<boolean>(false);
  const [chatInput, setChatInput] = useState<string>('');
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [blockedPlayers, setBlockedPlayers] = useState<Set<string>>(() => getBlockedPlayers());
  const [mutedVoicePeers, setMutedVoicePeers] = useState<Set<string>>(() => getMutedVoicePeers());
  const [moderatedOpponent, setModeratedOpponent] = useState<SanitizedPlayer | null>(null);

  const visibleChatMessages = useMemo(
    () =>
      chatMessages
        .filter((msg) => !blockedPlayers.has(msg.playerId))
        .map((msg) => ({ ...msg, message: maskProfanity(msg.message) })),
    [chatMessages, blockedPlayers]
  );
  const prevChatLengthRef = useRef<number>(visibleChatMessages.length);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const prevLen = prevChatLengthRef.current;
    prevChatLengthRef.current = visibleChatMessages.length;
    if (visibleChatMessages.length > prevLen && !showChatPanel) {
      setUnreadCount(prev => prev + (visibleChatMessages.length - prevLen));
    }
  }, [visibleChatMessages.length, showChatPanel]);

  useEffect(() => {
    if (showChatPanel) {
      const t = setTimeout(() => setUnreadCount(0), 0);
      return () => clearTimeout(t);
    }
  }, [showChatPanel]);

  useEffect(() => {
    if (showChatPanel && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [visibleChatMessages, showChatPanel]);

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    onSendChatMessage(maskProfanity(chatInput));
    setChatInput('');
  };

  // ── Voice chat ──────────────────────────────────────────────────────────
  // Stabilize by human player ID string so card draw/discard state updates don't churn array identity
  const humanPlayerIdsKey = gameState.players.filter((p) => !p.isAi).map((p) => p.id).join(',');
  const humanPlayerIds = useMemo(
    () => (humanPlayerIdsKey ? humanPlayerIdsKey.split(',') : []),
    [humanPlayerIdsKey]
  );

  const {
    isVoiceEnabled,
    isMuted,
    isSpeakerMuted,
    speakingStates,
    toggleMute,
    toggleVoice,
    toggleSpeakerMute,
    hasPermission,
  } = useVoiceChat({
    gameId: gameState.gameId,
    currentPlayerId,
    humanPlayerIds,
    stompClientRef,
    connected,
    isOffline,
    mutedPeerIds: mutedVoicePeers,
  });

  useEffect(() => {
    soundEffects.setVoiceDucking(isVoiceEnabled && !isSpeakerMuted);
    return () => soundEffects.setVoiceDucking(false);
  }, [isVoiceEnabled, isSpeakerMuted]);

  useEffect(() => {
    if (!onRegisterBackButton) return;
    onRegisterBackButton(() => {
      if (moderatedOpponent) {
        setModeratedOpponent(null);
        return true;
      }
      if (showDeclareConfirm) {
        setShowDeclareConfirm(false);
        return true;
      }
      if (showLeaveConfirm) {
        setShowLeaveConfirm(false);
        return true;
      }
      if (showChatPanel) {
        setShowChatPanel(false);
        return true;
      }
      if (showScoreboard) {
        setShowScoreboard(false);
        return true;
      }
      if (showEmojiPicker) {
        setShowEmojiPicker(false);
        return true;
      }
      if (tutorialActive) {
        setTutorialActive(false);
        return true;
      }
      return false;
    });
    return () => onRegisterBackButton(null);
  }, [onRegisterBackButton, moderatedOpponent, showDeclareConfirm, showLeaveConfirm, showChatPanel, showScoreboard, showEmojiPicker, tutorialActive]);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (message: string) => {
    if (toastTimeoutRef.current) {
      clearTimeout(toastTimeoutRef.current);
    }
    setCopiedToastText(message);
    toastTimeoutRef.current = setTimeout(() => {
      setCopiedToastText(null);
      toastTimeoutRef.current = null;
    }, 2000);
  };

  // Read once per component mount; getDailyState() auto-prunes expired 24h trials before reading.
  const selectedBack = useMemo(() => getDailyState().selectedCardBack || 'classic', []);
  const cardGlowEnabled = useMemo(() => localStorage.getItem('cardGlowEnabled') !== 'false', []);
  const selectedFelt = useMemo(() => getDailyState().selectedTableFelt || 'emerald_green', []);

  // Trigger tutorial automatically when the match starts for the first time
  useEffect(() => {
    const t = setTimeout(() => {
      if (status === 'IN_PROGRESS') {
        const completed = localStorage.getItem('tick_game_tutorial_completed');
        if (!completed) {
          setTutorialActive(true);
          setTutorialStep(0);
        }
      } else {
        setTutorialActive(false);
      }
    }, 0);
    return () => clearTimeout(t);
  }, [status]);

  const tutorialSteps = [
    {
      title: <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}><span>Welcome to 5 Cards!</span> <GameIcon name="cards" size={18} /></span>,
      text: "The objective of 5 Cards is to minimize the total point value of the cards in your hand. Hand values: Jokers = 0 pts · Aces = 1 pt · Cards 2-10 = face value · J/Q/K = 11/12/13 pts.",
      targetClass: "",
      position: "center" as const
    },
    {
      title: <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}><span>Joker Rank Info</span> <GameIcon name="joker" size={18} /></span>,
      text: "A random card is drawn at the start of each round to determine the Joker Rank. All cards of this rank (e.g., all 4s) plus printed Jokers are worth 0 points!",
      targetClass: "joker-display",
      position: "bottom-right" as const
    },
    {
      title: <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}><span>The Draw Deck</span> <GameIcon name="cards" size={18} /></span>,
      text: "On your turn, you draw one card from this face-down pile after you discard. Tap it to draw.",
      targetClass: "tutorial-step-draw",
      position: "bottom-left" as const
    },
    {
      title: <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}><span>The Discard Pile</span> <GameIcon name="refresh" size={18} /></span>,
      text: "Discarded cards go here. If you discard a card that matches the rank of the top card on this pile, you skip drawing—instantly shrinking your hand size!",
      targetClass: "tutorial-step-discard",
      position: "bottom-left" as const
    },
    {
      title: <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}><span>Your Hand &amp; Score</span> <GameIcon name="crown" size={18} /></span>,
      text: "These are your cards. Drag to reorder. The sum value of your hand is shown in the gold badge on the top right.",
      targetClass: "user-hand-cards",
      position: "top-right" as const
    },
    {
      title: <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}><span>Declare &apos;5 Cards&apos;</span> <GameIcon name="bell" size={18} /></span>,
      text: "When your total hand score is 5 points or less, you can declare '5 Cards' (Tick) at the start of your turn to claim victory. Be careful: if someone has a lower score, you'll receive an 80-point penalty!",
      targetClass: "hand-controls",
      position: "top-left" as const
    }
  ];

  const handleCompleteTutorial = () => {
    localStorage.setItem('tick_game_tutorial_completed', 'true');
    setTutorialActive(false);
  };

  // Listen for latest reaction
  useEffect(() => {
    if (latestReaction) {
      const t = setTimeout(() => {
        setActiveReactions(prev => ({
          ...prev,
          [latestReaction.playerId]: {
            emoji: latestReaction.emoji,
            timestamp: Date.now()
          }
        }));
      }, 0);
      return () => clearTimeout(t);
    }
  }, [latestReaction]);

  // Clean up expired reactions (older than 3 seconds)
  // Interval runs every 3000ms (matching the reaction lifetime) to avoid spurious renders
  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      setActiveReactions(prev => {
        const updated = { ...prev };
        let changed = false;
        for (const [pId, data] of Object.entries(updated)) {
          if (now - data.timestamp > 3000) {
            delete updated[pId];
            changed = true;
          }
        }
        return changed ? updated : prev;
      });
    }, 3000);
    return () => clearInterval(interval);
  }, []);




  // ── State that must live before the early-return guard ─────────────────────
  // Hooks MUST always be called unconditionally — even when players is empty.
  const [lastDiscarderId, setLastDiscarderId] = useState<string | null>(null);
  const prevDiscardLengthRef = useRef<number>(0);
  const prevTopCardRef = useRef<string>('');

  // Rotate players so that current player is at the bottom (index 0) — memoized
  const selfIndex = players ? players.findIndex(p => p.id === currentPlayerId) : -1;
  const opponents = useMemo(() => {
    if (!players || players.length === 0) return [];
    const rotated = [...players];
    if (selfIndex !== -1) {
      const before = players.slice(0, selfIndex);
      const after = players.slice(selfIndex);
      rotated.splice(0, rotated.length, ...after, ...before);
    }
    return selfIndex !== -1 ? rotated.slice(1) : players;
  }, [players, selfIndex]);

  const [orderedHand, setOrderedHand] = useState<HandCard[]>(() => {
    const initialHand = players?.find(p => p.id === currentPlayerId)?.hand || [];
    const cardKey = (c: CardType) => `${c.rank ?? 'null'}-${c.suit ?? 'null'}-${c.joker}`;
    return initialHand.map(c => ({
      ...c,
      clientId: `${cardKey(c)}-${Math.random().toString(36).substring(2, 9)}`
    }));
  });
  const draggedIndexRef = useRef<number | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const touchHasMovedRef = useRef<boolean>(false);
  const handContainerRef = useRef<HTMLDivElement | null>(null);
  const prevCardLeftsRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    const discardPile = currentRound?.discardPile || [];
    const currentLength = discardPile.length;
    const topCard = currentLength > 0 ? discardPile[currentLength - 1] : null;
    const topCardKey = topCard ? `${topCard.rank}-${topCard.suit}-${topCard.joker}` : '';

    if (currentLength > prevDiscardLengthRef.current || topCardKey !== prevTopCardRef.current) {
      let nextDiscarder: string | null = null;
      if (currentLength > 0) {
        if (currentLength === 1 && currentRound && !currentRound.firstTurnCompleted) {
          nextDiscarder = 'system';
        } else if (currentRound && currentRound.currentPlayerIndex !== undefined && players[currentRound.currentPlayerIndex]) {
          nextDiscarder = players[currentRound.currentPlayerIndex].id;
        }
      }
      prevDiscardLengthRef.current = currentLength;
      prevTopCardRef.current = topCardKey;
      const t = setTimeout(() => setLastDiscarderId(nextDiscarder), 0);
      return () => clearTimeout(t);
    }
  }, [currentRound, players]);

  const discardDirectionClass = useMemo((): string => {
    if (!lastDiscarderId) return 'discard-from-center';
    if (lastDiscarderId === 'system') return 'discard-from-center';
    if (lastDiscarderId === currentPlayerId) return 'discard-from-bottom';
    const leftOpponents = opponents.slice(0, Math.ceil(opponents.length / 2));
    if (leftOpponents.some(o => o.id === lastDiscarderId)) return 'discard-from-left';
    const rightOpponents = opponents.slice(Math.ceil(opponents.length / 2));
    if (rightOpponents.some(o => o.id === lastDiscarderId)) return 'discard-from-right';
    return 'discard-from-center';
  }, [lastDiscarderId, currentPlayerId, opponents]);

  // Derive player/turn state safely before hooks (so hooks always run unconditionally)
  const self = players?.find(p => p.id === currentPlayerId);
  const activePlayer = players && players.length > 0 && currentRound && !currentRound.roundEnded
    ? players[currentRound.currentPlayerIndex]
    : null;
  const isMyTurn = !isSpectator && activePlayer?.id === currentPlayerId;

  // Check state of my hand with unique client-side IDs to track identical duplicates
  // (orderedHand state and drag refs are declared before the early-return above)

  // Sync hand cards while preserving custom order and exact counts
  useEffect(() => {
    const serverHand = self?.hand || [];
    const cardKey = (c: CardType) => `${c.rank ?? 'null'}-${c.suit ?? 'null'}-${c.joker}`;
    
    // Count occurrences in server hand
    const serverCounts: Record<string, number> = {};
    for (const card of serverHand) {
      const key = cardKey(card);
      serverCounts[key] = (serverCounts[key] || 0) + 1;
    }
    
    const t = setTimeout(() => {
      setOrderedHand(prev => {
        const newOrderedHand: HandCard[] = [];
        const tempCounts = { ...serverCounts };
        
        // Keep cards from prev if they still exist in server hand
        for (const card of prev) {
          const key = cardKey(card);
          if (tempCounts[key] && tempCounts[key] > 0) {
            newOrderedHand.push(card);
            tempCounts[key]--;
          }
        }
        
        // Append any new cards that are in server hand but not matched from prev
        for (const card of serverHand) {
          const key = cardKey(card);
          if (tempCounts[key] && tempCounts[key] > 0) {
            newOrderedHand.push({
              ...card,
              clientId: `${key}-${Math.random().toString(36).substring(2, 9)}`
            });
            tempCounts[key]--;
          }
        }
        
        return newOrderedHand;
      });
    }, 0);
    return () => clearTimeout(t);
  }, [self?.hand]);

  const sortHand = () => {
    setOrderedHand(prev => {
      const sorted = [...prev].sort((a, b) => {
        // 1. Jokers / Joker rank at the front
        const jr = currentRound?.jokerRank;
        const isAJoker = !!(a.joker || (a.rank && jr && a.rank.toString().toUpperCase() === jr.toString().toUpperCase()));
        const isBJoker = !!(b.joker || (b.rank && jr && b.rank.toString().toUpperCase() === jr.toString().toUpperCase()));

        if (isAJoker && !isBJoker) return -1;
        if (!isAJoker && isBJoker) return 1;

        // 2. Sort by value ascending
        const valA = a.value !== undefined ? a.value : 0;
        const valB = b.value !== undefined ? b.value : 0;
        if (valA !== valB) return valA - valB;

        // 3. Sort by suit name
        const suitA = a.suit || '';
        const suitB = b.suit || '';
        return suitA.localeCompare(suitB);
      });
      return sorted;
    });
  };

  const handleDraw = (fromDiscard: boolean) => {
    if (drawTimeoutRef.current) {
      clearTimeout(drawTimeoutRef.current);
    }
    setIsPickingFromPile(true);
    onDraw(fromDiscard);
    drawTimeoutRef.current = setTimeout(() => {
      setIsPickingFromPile(false);
    }, 1000);
  };

  const prevHandLength = useRef(self?.hand?.length || 0);

  useEffect(() => {
    const currentLength = self?.hand?.length || 0;
    if (currentLength !== prevHandLength.current) {
      if (isPickingFromPile) {
        if (drawTimeoutRef.current) {
          clearTimeout(drawTimeoutRef.current);
        }
        drawTimeoutRef.current = setTimeout(() => {
          setIsPickingFromPile(false);
        }, 150);
      }
      prevHandLength.current = currentLength;
    }
  }, [self?.hand?.length, isPickingFromPile]);

  // Sync effect to keep bufferedStateRef pointing to latest live gameState prop
  useEffect(() => {
    bufferedStateRef.current = gameState;
  }, [gameState]);

  // Track the previous displayed state via a ref to avoid the stale-closure issue
  // that arises when reading displayedGameState directly inside its own effect.
  const prevDisplayedRef = useRef<SanitizedGame>(gameState);

  useEffect(() => {
    const prevRoundNumber = prevDisplayedRef.current?.currentRoundNumber;
    const prevStatus = prevDisplayedRef.current?.status;
    const newRoundNumber = gameState?.currentRoundNumber;
    const newStatus = gameState?.status;

    // Check if a new round or new game started
    const isNewRound = gameState && prevDisplayedRef.current && (
      (newStatus === 'IN_PROGRESS' && prevStatus === 'WAITING_FOR_PLAYERS') ||
      (newRoundNumber > prevRoundNumber)
    );

    if (isNewRound) {
      // Set the initial round state to displayedGameState
      prevDisplayedRef.current = gameState;
      setDisplayedGameState(gameState);
      setAnimateHand(false);

      // Set timer to enable hand animation after 300ms
      const handAnimateTimer = setTimeout(() => {
        setDisplayedGameState(bufferedStateRef.current);
        prevDisplayedRef.current = bufferedStateRef.current;
        setAnimateHand(true);
      }, 300);

      return () => {
        clearTimeout(handAnimateTimer);
      };
    } else {
      // Update the displayed game state instantly
      prevDisplayedRef.current = gameState;
      setDisplayedGameState(gameState);
    }
  // Only re-run when the live gameState changes — not when displayed state changes
  }, [gameState]);

  const handleDragStart = useCallback((e: React.DragEvent, idx: number) => {
    draggedIndexRef.current = idx;
    e.dataTransfer.effectAllowed = 'move';
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent, hoverIdx: number) => {
    e.preventDefault();
    const draggedIdx = draggedIndexRef.current;
    if (draggedIdx === null || draggedIdx === hoverIdx) return;

    setOrderedHand(prev => {
      if (draggedIdx < 0 || draggedIdx >= prev.length || hoverIdx < 0 || hoverIdx >= prev.length) return prev;
      const updated = [...prev];
      const [draggedCard] = updated.splice(draggedIdx, 1);
      updated.splice(hoverIdx, 0, draggedCard);
      return updated;
    });
    draggedIndexRef.current = hoverIdx;
  }, []);

  const handleDragEnd = useCallback(() => {
    draggedIndexRef.current = null;
  }, []);

  const handleTouchStart = useCallback((e: React.TouchEvent, idx: number) => {
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    touchHasMovedRef.current = false;
    draggedIndexRef.current = idx;
  }, []);

  const handleTouchMove = useCallback((e: React.TouchEvent) => {
    const draggedIdx = draggedIndexRef.current;
    if (draggedIdx === null || !touchStartRef.current) return;

    const touch = e.touches[0];
    const dx = touch.clientX - touchStartRef.current.x;
    const dy = touch.clientY - touchStartRef.current.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (distance > 10) {
      touchHasMovedRef.current = true;
      if (e.cancelable) {
        e.preventDefault();
      }

      const element = document.elementFromPoint(touch.clientX, touch.clientY);
      const cardEl = element?.closest('[data-index]');
      if (cardEl) {
        const hoverIdxAttr = cardEl.getAttribute('data-index');
        if (hoverIdxAttr !== null) {
          const hoverIdx = parseInt(hoverIdxAttr, 10);
          if (hoverIdx !== draggedIdx) {
            setOrderedHand(prev => {
              if (draggedIdx < 0 || draggedIdx >= prev.length || hoverIdx < 0 || hoverIdx >= prev.length) return prev;
              const updated = [...prev];
              const [draggedCard] = updated.splice(draggedIdx, 1);
              updated.splice(hoverIdx, 0, draggedCard);
              return updated;
            });
            draggedIndexRef.current = hoverIdx;
          }
        }
      }
    }
  }, []);

  const orderedHandRef = useRef<HandCard[]>(orderedHand);
  useEffect(() => {
    orderedHandRef.current = orderedHand;
  }, [orderedHand]);

  // Smooth GPU FLIP horizontal slide when cards sort, shift, or close gaps after discard/draw
  useLayoutEffect(() => {
    const container = handContainerRef.current;
    if (!container) return;
    const cardEls = container.querySelectorAll<HTMLElement>('[data-client-id]');
    const nextLefts = new Map<string, number>();
    const animTimers: number[] = [];
    const rafIds: number[] = [];

    cardEls.forEach((el) => {
      const cid = el.getAttribute('data-client-id');
      if (!cid) return;
      const rect = el.getBoundingClientRect();
      nextLefts.set(cid, rect.left);

      if (animateHand && draggedIndexRef.current === null) {
        const prevLeft = prevCardLeftsRef.current.get(cid);
        if (prevLeft !== undefined) {
          const dx = prevLeft - rect.left;
          if (Math.abs(dx) > 2 && Math.abs(dx) < 650) {
            el.style.transition = 'none';
            el.style.transform = `translate3d(${dx}px, 0, 0)`;
            const raf = requestAnimationFrame(() => {
              el.style.transition = 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)';
              el.style.transform = '';
              const timer = window.setTimeout(() => {
                el.style.transition = '';
              }, 300);
              animTimers.push(timer);
            });
            rafIds.push(raf);
          }
        }
      }
    });

    prevCardLeftsRef.current = nextLefts;
    return () => {
      rafIds.forEach(cancelAnimationFrame);
      animTimers.forEach(clearTimeout);
    };
  }, [orderedHand, animateHand]);
  // Wait, did I discard during my turn? 
  // If my hand is 5, isMyTurn is true, and I haven't drawn yet: then hasDrawn is false, and I must draw.
  // If I have drawn, hand is 6, must discard.
  // If I have discarded, hand is 5, and I am waiting to end turn or tick.
  // We can track if I have discarded in this turn. A simple way:
  // In the backend, drawing is required first. So if hand size is 5 and it is my turn:
  // - If the turn just started: I must draw.
  // - If I drew (hand size 6) and then discarded (hand size 5): I can now Tick or End Turn!
  // To distinguish, we can track a local or backend turn state. The backend does not automatically advance the turn after discard.
  // This means if hand is 5, and it's my turn, and I ALREADY discarded: I can click "End Turn" or "Tick".
  // If hand is 5, it's my turn, and I HAVEN'T drawn: I must draw first!
  // Let's implement a state tracker or simple flag. If hand is 5 and it's my turn, how do we know if we drew?
  // We can keep track of a local state `drewThisTurn` which resets when the turn index changes!
  // Let's do that. We can check if `isMyTurn` is true, and we store the turn number.
  // Or even simpler: the draw pile/discard pile click will call `onDraw` when hand is 5 and we haven't drawn.
  // How do we know if we already drew and discarded?
  // If we drew and discarded, we are allowed to click "End Turn" or "Tick".
  // Wait! In the backend, `endTurn` and `declareTick` both check `currentPlayer.getHand().size() == 5`.
  // If a player hasn't drawn yet, their hand size is 5. If they call `endTurn` before drawing, the backend will block it:
  // Wait, does the backend block it? Let's check `GameEngine.java`:
  // `endTurn` checks: `currentPlayer.getHand().size() != 5`. But their hand size is 5 if they haven't drawn!
  // Ah! If they haven't drawn, hand size is 5. If they call `endTurn`, they would skip drawing.
  // In card games, skipping drawing is illegal. To prevent this, we should track if the player has drawn.
  // Let's check if the backend has a way to enforce this. The backend has:
  // `drawCard` checks: `currentPlayer.getHand().size() >= 6`.
  // `discardCard` checks: `currentPlayer.getHand().size() < 6` -> throws "Must draw a card before discarding".
  // So a player cannot discard before drawing.
  // If a player tries to end turn without drawing, their hand is 5. Since hand is 5, does the backend block `endTurn`?
  // In `endTurn(gameId, playerId)`:
  // `if (currentPlayer.getHand().size() != 5) { throw new IllegalStateException("Must discard a card before ending turn"); }`
  // Ah! It checks if hand size is NOT 5. If the player hasn't drawn, their hand size is 5.
  // So to prevent ending turn before drawing, we should track whether the player has drawn!
  // In our React code, we can easily track:
  // `const [hasDrawnThisTurn, setHasDrawnThisTurn] = useState(false);`
  // We can reset `hasDrawnThisTurn` when the active turn player index changes in `gameState`.
  // This is extremely simple and effective!
  
  const currentTurnIndex = currentRound ? currentRound.currentPlayerIndex : -1;
  const hasDiscardedThisTurn = currentRound ? currentRound.hasDiscardedThisTurn : false;
  const needsToDraw = currentRound ? currentRound.needsToDraw : false;
  const waitingToPickFromPile = status === 'IN_PROGRESS' && isMyTurn && !!currentRound && !currentRound.roundEnded && hasDiscardedThisTurn && needsToDraw;

  // Highlight Deck + "Draw from pile" button if player dropped card(s) and hasn't drawn within 5 seconds
  useEffect(() => {
    if (!waitingToPickFromPile) {
      const resetTimer = setTimeout(() => setDrawIdleGlow(false), 0);
      return () => clearTimeout(resetTimer);
    }
    const idleTimer = setTimeout(() => {
      setDrawIdleGlow(true);
    }, 5000);
    return () => {
      clearTimeout(idleTimer);
    };
  }, [waitingToPickFromPile, currentTurnIndex]);

  const drawableDiscardCard = useMemo((): CardType | null => {
    if (!currentRound || !currentRound.discardPile || currentRound.discardPile.length === 0) return null;
    let k = currentRound.cardsDiscardedThisTurn;
    if (!k || k <= 0) {
      const handSize = self?.hand?.length || 0;
      k = 5 - handSize;
    }
    const idx = currentRound.discardPile.length - k - 1;
    return idx >= 0 ? currentRound.discardPile[idx] : null;
  }, [currentRound, self?.hand?.length]);

  // Reset selected cards when turn changes or after discard
  useEffect(() => {
    if (!isMyTurn) {
      const t = setTimeout(() => setSelectedClientIds([]), 0);
      return () => clearTimeout(t);
    }
  }, [currentTurnIndex, isMyTurn]);

  const handleCardClick = useCallback((card: HandCard) => {
    if (!isMyTurn || hasDiscardedThisTurn) return;
    hapticSelection();

    setSelectedClientIds(prev => {
      if (prev.includes(card.clientId)) {
        return prev.filter(id => id !== card.clientId);
      }
      const firstSelectedCard = orderedHandRef.current.find(c => prev.includes(c.clientId));
      if (!firstSelectedCard || card.rank === firstSelectedCard.rank) {
        return [...prev, card.clientId];
      }
      return [card.clientId];
    });
  }, [isMyTurn, hasDiscardedThisTurn]);

  const handleTouchEnd = useCallback((e: React.TouchEvent, card: HandCard) => {
    draggedIndexRef.current = null;
    touchStartRef.current = null;
    if (!touchHasMovedRef.current) {
      e.preventDefault(); // Prevent synthetic mouse click
      handleCardClick(card);
    }
  }, [handleCardClick]);

  const handleDiscardClick = () => {
    if (selectedClientIds.length === 0) return;
    hapticMedium();
    
    // Map clientIds back to actual Card objects and strip clientId
    const cardsToDiscard = orderedHand
      .filter(c => selectedClientIds.includes(c.clientId))
      .map((c): CardType => {
        const copy: Partial<HandCard> = { ...c };
        delete copy.clientId;
        return copy as CardType;
      });

    if (cardsToDiscard.length === 1) {
      onDiscard(cardsToDiscard[0]);
    } else {
      onDiscardMulti(cardsToDiscard);
    }
    setSelectedClientIds([]);
  };

  const shareRoomCode = async () => {
    const isNative = !!(window as unknown as { Capacitor?: unknown }).Capacitor;
    const shareUrl = `https://fivecards.onrender.com/?room=${gameId}`;
    const shareText = `Join my game room on 5 Cards! Room Code: ${gameId}\nClick here to join directly: ${shareUrl}`;

    if (isNative) {
      try {
        const canShare = await Share.canShare();
        if (canShare.value) {
          await Share.share({
            title: 'Join my 5 Cards Game!',
            text: shareText,
            url: shareUrl,
            dialogTitle: 'Share Room Code'
          });
          return;
        }
      } catch (err) {
        console.log('Capacitor native share failed:', err);
      }
      
      // Fallback to Clipboard for native app
      try {
        await Clipboard.write({
          string: shareText
        });
        showToast("Room invitation copied to clipboard!");
        return;
      } catch (err) {
        console.error('Capacitor native copy failed:', err);
      }
    }

    // Web / Browser platform logic
    const shareData = {
      title: 'Join my 5 Cards Game!',
      text: shareText,
      url: shareUrl
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch (err) {
        console.log('Web share failed or was cancelled:', err);
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
      }
    }

    // Modern clipboard API check or fallback text copy (e.g. non-secure HTTP context)
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareText);
        showToast("Room invitation copied to clipboard!");
      } else {
        fallbackWebCopy(shareText);
      }
    } catch (err) {
      console.warn('Modern navigator.clipboard failed, attempting text area fallback:', err);
      fallbackWebCopy(shareText);
    }
  };

  const fallbackWebCopy = (textToCopy: string) => {
    try {
      const textArea = document.createElement("textarea");
      textArea.value = textToCopy;
      textArea.style.position = "fixed";
      textArea.style.top = "0";
      textArea.style.left = "0";
      textArea.style.width = "2em";
      textArea.style.height = "2em";
      textArea.style.padding = "0";
      textArea.style.border = "none";
      textArea.style.outline = "none";
      textArea.style.boxShadow = "none";
      textArea.style.background = "transparent";
      
      document.body.appendChild(textArea);
      textArea.focus();
      
      // Select text with high compatibility for mobile browsers & iOS Safari
      const range = document.createRange();
      range.selectNodeContents(textArea);
      const selection = window.getSelection();
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(range);
      }
      textArea.setSelectionRange(0, 999999);
      
      const successful = document.execCommand('copy');
      document.body.removeChild(textArea);
      
      if (successful) {
        showToast("Room invitation copied to clipboard!");
      } else {
        showToast(`Room code: ${gameId}`);
      }
    } catch (err) {
      console.error('Fallback copy failed:', err);
      showToast(`Room code: ${gameId}`);
    }
  };

  const showSelfAvatar = status === 'WAITING_FOR_PLAYERS' || isMyTurn || !activePlayer;

  const getActiveDisplayAvatar = (): React.ReactNode => {
    const activeDisplayPlayer = showSelfAvatar ? self : activePlayer;
    const name = showSelfAvatar 
      ? (self?.name || localStorage.getItem('tickPlayerName') || 'Player')
      : (activePlayer?.name || 'Player');
    const avatarPic = activeDisplayPlayer ? getAvatarPic(activeDisplayPlayer, currentPlayerId) : localStorage.getItem('selected_avatar_pic');
    return <AvatarImage picId={avatarPic} name={name} className="mm-avatar-img" />;
  };

  // ── Early-return guard after all hooks ────────────────
  if (!players || players.length === 0) return null;

  return (
    <div className={`game-table-container felt-${selectedFelt}`}>
      {/* HUD Header */}
      <header className="game-hud-header" role="banner">
        {/* Left Anchor: Leave, Round Progress & Spectators */}
        <div className="hud-section left">
          <button
            className="hud-btn-leave"
            onClick={() => setShowLeaveConfirm(true)}
            title="Leave Game"
            aria-label="Leave Game"
          >
            <svg className="hud-svg-icon exit-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
            <span className="btn-text">Leave</span>
          </button>

          {currentRound && (
            <div className="hud-pill round-pill" title={`Round ${currentRound.roundNumber} of ${gameState.maxRounds}`}>
              <svg className="hud-svg-icon deck-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                <rect className="fan-card fan-left" x="3" y="5" width="10" height="14" rx="1.5" />
                <rect className="fan-card fan-right" x="11" y="5" width="10" height="14" rx="1.5" />
                <rect className="fan-card fan-center" x="7" y="4" width="10" height="14" rx="1.5" />
              </svg>
              <span className="pill-label">Round</span>
              <span className="pill-value-short" aria-hidden="true">R{currentRound.roundNumber}/{gameState.maxRounds}</span>
              <span className="pill-value pill-value-full">{currentRound.roundNumber} / {gameState.maxRounds}</span>
            </div>
          )}

          {gameState.spectators && gameState.spectators.length > 0 && (
            <div
              className="hud-pill spectator-pill"
              title={`Spectators: ${gameState.spectators.map((s: Spectator) => s.name).join(', ')}`}
            >
              <GameIcon name="eye" size={14} />
              <span className="pill-value">{gameState.spectators.length}</span>
            </div>
          )}
        </div>

        {/* Center Showcase: Dedicated Turn Crest */}
        <div className="hud-section center">
          {activePlayer ? (
            <div className={`hud-pill turn-pill hud-turn-banner ${isMyTurn ? 'my-turn' : 'opponent-turn'}`}>
              <span className="turn-indicator-dot" />
              <TurnTimerClockIcon
                turnStartedAt={currentRound?.turnStartedAt}
                serverTime={currentRound?.serverTime}
                active={status === 'IN_PROGRESS' && isMyTurn && !!currentRound && !currentRound.roundEnded}
              />
              <span className="pill-value turn-pill-text">
                {isMyTurn ? 'Your Turn' : `${activePlayer.name}'s Turn`}
              </span>
            </div>
          ) : status === 'WAITING_FOR_PLAYERS' && (
            <div className="hud-pill turn-pill hud-turn-banner lobby-pill">
              <span className="turn-indicator-dot" />
              <span className="pill-value turn-pill-text">Waiting Lobby</span>
            </div>
          )}
        </div>

        {/* Right Action Dock: Unified Emerald-Gold Toolbar */}
        <div className="hud-section right">
          <div className="hud-action-dock">
            {/* Standings / Scoreboard Toggle */}
            <button
              className={`hud-dock-btn hud-btn-scores ${showScoreboard ? 'active' : ''}`}
              onClick={() => setShowScoreboard((prev) => !prev)}
              title={showScoreboard ? 'Hide Scores' : 'Show Scores'}
              aria-label="Toggle Scoreboard"
            >
              <svg className="hud-svg-icon trophy-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
                <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
                <path d="M4 22h16" />
                <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
                <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
                <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
              </svg>
              <span className="btn-text">Scores</span>
            </button>

            <span className="hud-dock-divider" aria-hidden="true" />

            {/* Floating Emoji Reaction Button & Picker */}
            <div className="emoji-reaction-picker-container">
              <button
                className={`hud-dock-btn emoji-trigger-btn ${showEmojiPicker ? 'active' : ''}`}
                onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                title="React with Emoji"
                aria-label="Emoji Reactions"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M8 14s1.5 2 4 2 4-2 4-2" />
                  <line x1="9" y1="9" x2="9.01" y2="9" />
                  <line x1="15" y1="9" x2="15.01" y2="9" />
                </svg>
              </button>

              {showEmojiPicker && (
                <div className="emoji-picker-options glass-panel">
                  {['😂', '😡', '😲', '👏'].map(emoji => (
                    <button
                      key={emoji}
                      className="emoji-option-btn"
                      onClick={() => {
                        onSendReaction(emoji);
                        setShowEmojiPicker(false);
                      }}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Text Chat Toggle (Multiplayer only) */}
            {isMultiplayer && (
              <div className="hud-chat-wrap">
                <button
                  className={`hud-dock-btn hud-btn-chat ${showChatPanel ? 'active' : ''}`}
                  onClick={() => setShowChatPanel(!showChatPanel)}
                  title="Toggle Chat"
                  aria-label="Toggle Game Chat"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                </button>
                {unreadCount > 0 && (
                  <span className="hud-unread-badge">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </div>
            )}

            {/* Voice Chat Buttons (Speaker & Mic, Multiplayer only) */}
            {isMultiplayer && (
              <>
                <span className="hud-dock-divider" aria-hidden="true" />
                <div className="hud-voice-group">
                  {/* Speaker Button */}
                  <button
                    className={`hud-dock-btn hud-btn-voice ${isVoiceEnabled ? (isSpeakerMuted ? 'voice-muted' : 'voice-active') : ''}`}
                    onClick={() => {
                      if (!isVoiceEnabled) {
                        toggleVoice();
                      } else {
                        toggleSpeakerMute();
                      }
                    }}
                    onContextMenu={(e) => { e.preventDefault(); if (isVoiceEnabled) toggleVoice(); }}
                    title={
                      !isVoiceEnabled
                        ? 'Enable Voice Chat'
                        : isSpeakerMuted
                        ? 'Unmute Speaker (Hear players)'
                        : 'Mute Speaker (hold to disable voice)'
                    }
                    aria-label="Toggle Voice Speaker"
                  >
                    {isVoiceEnabled && !isSpeakerMuted ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07" />
                      </svg>
                    ) : isVoiceEnabled && isSpeakerMuted ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <line x1="23" y1="9" x2="17" y2="15" />
                        <line x1="17" y1="9" x2="23" y2="15" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                      </svg>
                    )}
                  </button>

                  {/* Microphone Button */}
                  <button
                    className={`hud-dock-btn hud-btn-voice ${isVoiceEnabled ? (isMuted ? 'voice-muted' : 'voice-active') : ''} ${isVoiceEnabled && !isMuted && speakingStates[currentPlayerId] ? 'speaking' : ''}`}
                    onClick={() => {
                      if (hasPermission === false) {
                        showToast('Mic permission denied — allow Microphone in Android App Settings');
                      }
                      toggleMute();
                    }}
                    onContextMenu={(e) => { e.preventDefault(); if (isVoiceEnabled) toggleVoice(); }}
                    title={
                      !isVoiceEnabled
                        ? 'Enable & Unmute Microphone'
                        : isMuted
                        ? 'Unmute Microphone'
                        : 'Mute Microphone (right-click/hold to disable voice)'
                    }
                    aria-label="Toggle Microphone"
                  >
                    {isVoiceEnabled && !isMuted ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                        <line x1="12" y1="19" x2="12" y2="23" />
                        <line x1="8" y1="23" x2="16" y2="23" />
                      </svg>
                    ) : isVoiceEnabled && isMuted ? (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                        <line x1="1" y1="1" x2="23" y2="23" />
                        <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
                        <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
                        <line x1="12" y1="19" x2="12" y2="23" />
                        <line x1="8" y1="23" x2="16" y2="23" />
                      </svg>
                    ) : (
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                        <line x1="12" y1="19" x2="12" y2="23" />
                        <line x1="8" y1="23" x2="16" y2="23" />
                      </svg>
                    )}
                    {hasPermission === false && (
                      <span className="hud-mic-perm-dot" />
                    )}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </header>

      {/* ── Mobile layout wrapper ─────────────────────────────────
           On mobile  → column: [opponents-strip] [game-field] [hand]
           On desktop → table-play-area is relative, opponents go
                        absolute left/right, center stays absolute.
      ──────────────────────────────────────────────────────── */}
      <div className="mobile-game-layout">

        {/* Opponents strip — top on mobile, left/right on desktop */}
        <div className={`opponents-top-container ${opponents.length >= 2 ? 'compact-opponents' : ''}`}>
          {/* Left column / first-half */}
          <div className="opponents-column left">
            {opponents.slice(0, Math.ceil(opponents.length / 2)).map((opp) => {
              const isOpponentTurn = currentRound && !currentRound.roundEnded && players[currentRound.currentPlayerIndex]?.id === opp.id;
              return (
                <OpponentSlot
                  key={opp.id}
                  opp={opp}
                  isOpponentTurn={!!isOpponentTurn}
                  turnStartedAt={status === 'IN_PROGRESS' ? currentRound?.turnStartedAt : null}
                  serverTime={status === 'IN_PROGRESS' ? currentRound?.serverTime : null}
                  speaking={!!(speakingStates[opp.id] && isVoiceEnabled && !mutedVoicePeers.has(opp.id))}
                  activeReaction={activeReactions[opp.id]}
                  revealHands={revealHands}
                  selectedBack={selectedBack}
                  cardGlowEnabled={cardGlowEnabled}
                  jokerRank={currentRound?.jokerRank || null}
                  avatarPic={getAvatarPic(opp, currentPlayerId)}
                  canModerate={!!(isMultiplayer && !opp.isAi)}
                  isVoiceMuted={mutedVoicePeers.has(opp.id)}
                  isChatBlocked={blockedPlayers.has(opp.id)}
                  onModerate={setModeratedOpponent}
                />
              );
            })}
          </div>

          {/* Right column / second-half */}
          <div className="opponents-column right">
            {opponents.slice(Math.ceil(opponents.length / 2)).map((opp) => {
              const isOpponentTurn = currentRound && !currentRound.roundEnded && players[currentRound.currentPlayerIndex]?.id === opp.id;
              return (
                <OpponentSlot
                  key={opp.id}
                  opp={opp}
                  isOpponentTurn={!!isOpponentTurn}
                  turnStartedAt={status === 'IN_PROGRESS' ? currentRound?.turnStartedAt : null}
                  serverTime={status === 'IN_PROGRESS' ? currentRound?.serverTime : null}
                  speaking={!!(speakingStates[opp.id] && isVoiceEnabled && !mutedVoicePeers.has(opp.id))}
                  activeReaction={activeReactions[opp.id]}
                  revealHands={revealHands}
                  selectedBack={selectedBack}
                  cardGlowEnabled={cardGlowEnabled}
                  jokerRank={currentRound?.jokerRank || null}
                  avatarPic={getAvatarPic(opp, currentPlayerId)}
                  canModerate={!!(isMultiplayer && !opp.isAi)}
                  isVoiceMuted={mutedVoicePeers.has(opp.id)}
                  isChatBlocked={blockedPlayers.has(opp.id)}
                  onModerate={setModeratedOpponent}
                />
              );
            })}
          </div>
        </div>

        {/* Center game field — fills remaining space, stacks are centred inside */}
        <div className="table-play-area">
          {currentRound && (
            <div className="center-play-wrapper">
              {/* Center Card Stacks */}
              <div className="center-stacks">
                <div
                  className={`joker-display ${tutorialActive && tutorialSteps[tutorialStep].targetClass === 'joker-display' ? 'tutorial-highlight' : ''}`}
                >
                  <span className="joker-label">Joker Rank</span>
                  <Card card={currentRound.jokerCard} className={`mini-card ${cardGlowEnabled ? 'joker-glow' : ''}`} jokerRank={currentRound?.jokerRank} cardBack={selectedBack} glowEnabled={cardGlowEnabled} />
                  <span style={{ fontSize: '0.65rem', color: 'var(--color-gold)', fontWeight: 800 }}>
                    ★ {currentRound.jokerRank}s are Jokers
                  </span>
                </div>

                {/* Draw Stack */}
                <div
                  className={`card-pile ${isMyTurn && hasDiscardedThisTurn && needsToDraw ? 'interactive glow-cyan' : ''} ${drawIdleGlow ? 'draw-reminder-glow' : ''} ${tutorialActive && tutorialSteps[tutorialStep].targetClass === 'tutorial-step-draw' ? 'tutorial-highlight' : ''}`}
                  style={{ cursor: isMyTurn && hasDiscardedThisTurn && needsToDraw ? 'pointer' : 'default' }}
                  onClick={() => { if (isMyTurn && hasDiscardedThisTurn && needsToDraw) handleDraw(false); }}
                >
                  <span className="pile-label">Deck</span>
                  <div key={currentRound.drawPileSize} className="draw-deck-card">
                    <Card isBack={true} cardBack={selectedBack} glowEnabled={cardGlowEnabled} />
                  </div>
                  <div className="card-pile-count">{currentRound.drawPileSize}</div>
                </div>

                <div
                  className={`card-pile ${isMyTurn && hasDiscardedThisTurn && needsToDraw && drawableDiscardCard ? 'interactive glow-cyan' : ''} ${tutorialActive && tutorialSteps[tutorialStep].targetClass === 'tutorial-step-discard' ? 'tutorial-highlight' : ''}`}
                  style={{ cursor: isMyTurn && hasDiscardedThisTurn && needsToDraw && drawableDiscardCard ? 'pointer' : 'default' }}
                  onClick={() => { if (isMyTurn && hasDiscardedThisTurn && needsToDraw && drawableDiscardCard) handleDraw(true); }}
                >
                  <span className="pile-label">
                    {currentRound.firstTurnCompleted 
                      ? (isMyTurn && hasDiscardedThisTurn && needsToDraw && drawableDiscardCard ? 'Take Prev' : 'Dropped Card')
                      : 'Open Card'}
                  </span>
                  {currentRound.discardPile && currentRound.discardPile.length > 0 ? (
                    <div className={`discard-cards-stack ${drawableDiscardCard ? 'has-prev' : ''}`}>
                      {drawableDiscardCard && (
                        <div className="previous-discard-card"><Card card={drawableDiscardCard} jokerRank={currentRound?.jokerRank} cardBack={selectedBack} glowEnabled={cardGlowEnabled} /></div>
                      )}
                      <div 
                        className={`top-discard-card ${discardDirectionClass}`}
                        key={`${currentRound.discardPile.length}-${currentRound.discardPile[currentRound.discardPile.length - 1].rank ?? 'none'}-${currentRound.discardPile[currentRound.discardPile.length - 1].suit ?? 'none'}-${currentRound.discardPile[currentRound.discardPile.length - 1].joker ? 'joker' : 'normal'}`}
                      >
                        <Card 
                          card={currentRound.discardPile[currentRound.discardPile.length - 1]} 
                          className={`rot-${currentRound.discardPile.length % 6}`} 
                          jokerRank={currentRound?.jokerRank}
                          cardBack={selectedBack}
                          glowEnabled={cardGlowEnabled}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className={`game-card card-back card-back-${selectedBack}`} style={{ opacity: 0.2 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifySelf: 'center', height: '100%', fontSize: '0.8rem', color: 'black' }}>Empty</div>
                    </div>
                  )}
                  {isMyTurn && hasDiscardedThisTurn && needsToDraw && drawableDiscardCard && (
                    <div className="drawable-preview-badge">Prev: {drawableDiscardCard.rank} of {drawableDiscardCard.suit}</div>
                  )}
                </div>
              </div>

              {/* Mobile Action Buttons for Drawing */}
              {status === 'IN_PROGRESS' && isMyTurn && hasDiscardedThisTurn && needsToDraw && (
                <div className="mobile-draw-actions">
                  <button
                    className="btn-draw btn-pick-discard"
                    disabled={!drawableDiscardCard}
                    onClick={() => handleDraw(true)}
                  >
                    {currentRound.firstTurnCompleted ? 'Pick dropped card' : 'Pick open card'}
                  </button>
                  <button
                    className={`btn-draw btn-pick-pile ${drawIdleGlow ? 'draw-reminder-glow' : ''}`}
                    onClick={() => handleDraw(false)}
                  >
                    Draw from pile
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Lobby Waiting Panel */}
          {status === 'WAITING_FOR_PLAYERS' && (
            <div className="center-stacks glass-panel" style={{ flexDirection: 'column', width: 'min(380px, 92vw)', padding: 'min(32px, 6vw)' }}>
              <h3 style={{ fontSize: '1.2rem', marginBottom: '8px' }}>Waiting for Players</h3>
              <p style={{ fontSize: '0.85rem', color: 'var(--color-text-muted)', marginBottom: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap' }}>
                <span>Minimum 2 players. Room Code:</span>
                <strong className="text-gold" style={{ fontSize: '1.05rem', letterSpacing: '0.5px', marginLeft: '6px' }}>{gameId}</strong>
                <button 
                  onClick={shareRoomCode} 
                  title="Share Room Code"
                  style={{
                    background: 'rgba(34, 211, 238, 0.1)',
                    border: '1px solid rgba(34, 211, 238, 0.3)',
                    borderRadius: '8px',
                    width: '32px',
                    height: '32px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--color-cyan)',
                    cursor: 'pointer',
                    transition: 'var(--transition-smooth)',
                    marginLeft: '8px',
                    verticalAlign: 'middle'
                  }}
                  onMouseEnter={e => {
                    e.currentTarget.style.background = 'rgba(34, 211, 238, 0.2)';
                    e.currentTarget.style.borderColor = 'var(--color-cyan)';
                  }}
                  onMouseLeave={e => {
                    e.currentTarget.style.background = 'rgba(34, 211, 238, 0.1)';
                    e.currentTarget.style.borderColor = 'rgba(34, 211, 238, 0.3)';
                  }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block' }}>
                    <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                    <polyline points="16 6 12 2 8 6" />
                    <line x1="12" y1="2" x2="12" y2="15" />
                  </svg>
                </button>
              </p>
              <div style={{ width: '100%', textAlign: 'left' }}>
                <span style={{ fontSize: '0.8rem', color: 'var(--color-text-muted)', fontWeight: 800 }}>Joined:</span>
                {players.map(p => (
                  <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 0', borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span>{p.name}</span>
                    </span>
                      <span className={p.ready ? 'text-green' : 'text-red'} style={{ fontWeight: 800 }}>
                        {p.ready ? 'Ready' : 'Not Ready'}
                      </span>
                    </div>
                ))}
              </div>
              {!isSpectator ? (
                <button 
                  className={self?.ready ? "btn-secondary" : "btn-primary"} 
                  style={{ 
                    marginTop: '20px', 
                    width: '100%', 
                    padding: '12px 24px', 
                    fontSize: '1rem', 
                    fontWeight: 800,
                    transition: 'var(--transition-smooth)',
                    ...(self?.ready ? {
                      background: 'rgba(239, 68, 68, 0.15)',
                      border: '1px solid rgba(239, 68, 68, 0.4)',
                      color: '#f87171',
                    } : {})
                  }} 
                  onClick={onReady} 
                >
                  {self?.ready ? 'Cancel Ready' : 'I am Ready'}
                </button>
              ) : (
                <div style={{ marginTop: '20px', padding: '12px', background: 'rgba(0, 255, 240, 0.1)', border: '1px solid rgba(0, 255, 240, 0.3)', color: 'var(--color-cyan)', borderRadius: '8px', textAlign: 'center', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                  <GameIcon name="eye" size={16} />
                  <span>Spectating — Waiting for Players...</span>
                </div>
              )}
            </div>
          )}

        </div>

      </div>{/* end mobile-game-layout */}


      {/* User Hand & Actions Area — always pinned at the bottom */}
      <div className="user-hand-area" style={{ position: 'relative' }}>
        {activeReactions[currentPlayerId] && (
          <div className="reaction-bubble-self">
            {activeReactions[currentPlayerId].emoji}
          </div>
        )}
        {/* Helper instructions & Turn Timer */}
        <div className="hand-instructions-wrapper">
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div className={`avatar-wrapper${isMyTurn && status === 'IN_PROGRESS' ? ' my-turn-active' : ''}`} style={{ flexShrink: 0 }}>
              <TurnTimerRing
                turnStartedAt={currentRound?.turnStartedAt}
                serverTime={currentRound?.serverTime}
                active={isMyTurn && status === 'IN_PROGRESS' && !!currentRound && !currentRound.roundEnded}
              />
              <div className={`player-hud-avatar-ring${isMyTurn && status === 'IN_PROGRESS' ? ' my-turn-active' : ''}`} style={{ borderColor: 'var(--color-cyan)' }}>
                <span className="player-hud-avatar-crest">
                  {getActiveDisplayAvatar()}
                </span>
              </div>
            </div>
            <div className="hand-instructions-text">
              {isSpectator && 'Spectating: Live Game View'}
              {!isSpectator && status === 'WAITING_FOR_PLAYERS' && 'Waiting to start... Click ready.'}
              {!isSpectator && isMyTurn && !hasDiscardedThisTurn && 'Your Turn: Select a card to Drop or Declare.'}
              {!isSpectator && isMyTurn && hasDiscardedThisTurn && needsToDraw && 'Your Turn: Draw from Deck or Pick Dropped Card.'}
              {!isSpectator && !isMyTurn && status === 'IN_PROGRESS' && `Waiting for ${activePlayer ? activePlayer.name : ''}'s turn...`}
            </div>
          </div>
          <TurnTimerBadge
            turnStartedAt={currentRound?.turnStartedAt}
            serverTime={currentRound?.serverTime}
            active={isMyTurn && status === 'IN_PROGRESS' && !!currentRound && !currentRound.roundEnded}
          />
        </div>

        {isSpectator ? (
          <div className="spectator-hud-panel glass-panel" style={{ width: '100%', minHeight: '70px', display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center', justifyContent: 'space-between', padding: '12px 20px', borderRadius: '12px', border: '1px solid rgba(0, 255, 240, 0.15)', background: 'rgba(0, 8, 12, 0.6)', boxShadow: '0 0 15px rgba(0, 255, 240, 0.05)', marginBottom: '20px', boxSizing: 'border-box' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', textAlign: 'left', minWidth: '200px', flex: '1' }}>
              <span style={{ fontSize: '0.9rem', color: 'var(--color-cyan)', fontWeight: 800, textShadow: '0 0 8px rgba(0,255,240,0.3)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <GameIcon name="eye" size={16} />
                <span>Spectating Mode</span>
              </span>
              <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)' }}>
                Viewing live multiplayer match history and cards.
              </span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
              <button 
                className="btn-secondary" 
                style={{ margin: 0, padding: '8px 16px', fontSize: '0.85rem', minHeight: '36px', height: 'auto', border: '2px solid var(--color-cyan)', backgroundColor: revealHands ? 'rgba(0, 255, 240, 0.15)' : 'transparent', color: 'var(--color-cyan)', transition: 'var(--transition-smooth)', borderRadius: '8px', cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}
                onClick={() => setRevealHands(!revealHands)}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <GameIcon name={revealHands ? 'eye-off' : 'eye'} size={15} />
                  <span>{revealHands ? 'Hide Hands' : 'Reveal Hands'}</span>
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div ref={handContainerRef} className={`user-hand-cards ${isPickingFromPile ? 'no-pick-transition' : ''} ${!animateHand ? 'no-appear-animation' : ''} ${tutorialActive && tutorialSteps[tutorialStep].targetClass === 'user-hand-cards' ? 'tutorial-highlight' : ''}`} style={{ position: 'relative', overflow: 'visible' }}>
            {!isSpectator && self && self.hand && self.hand.length > 1 && (
              <button 
                className="hand-sort-button" 
                onClick={sortHand} 
                title="Sort hand by rank/value"
              >
                <GameIcon name="shuffle" size={14} /> Sort
              </button>
            )}
            {/* Hand Value Sum - Top Right Corner */}
            {self && (
              <div className="hand-value-badge">
                {self.hand?.reduce((sum, card) => sum + (card.value || 0), 0) || 0}
              </div>
            )}
            {orderedHand.map((c, idx) => {
              const selected = selectedClientIds.includes(c.clientId);
              const firstSelectedCard = selectedClientIds.length > 0
                ? orderedHand.find(card => selectedClientIds.includes(card.clientId))
                : undefined;
              const sameRankAsSelection = !firstSelectedCard || c.rank === firstSelectedCard.rank;

              const topDiscard = currentRound?.discardPile && currentRound.discardPile.length > 0 
                ? currentRound.discardPile[currentRound.discardPile.length - 1] 
                : null;
              const isRankMatch = (r1?: string | null, r2?: string | null) => {
                if (!r1 || !r2) return false;
                const str1 = r1.toString().toUpperCase();
                const str2 = r2.toString().toUpperCase();
                if (str1 === str2) return true;
                const disp1 = getRankDisplay(str1) || str1;
                const disp2 = getRankDisplay(str2) || str2;
                return disp1 === disp2;
              };

              const isCardJoker = (card: CardType) => {
                if (!card) return false;
                const jr = currentRound?.jokerRank;
                return !!(card.joker || (card.rank && jr && card.rank.toString().toUpperCase() === jr.toString().toUpperCase()));
              };

              const isMatch = !!(topDiscard && (
                (c.rank && topDiscard.rank && isRankMatch(c.rank, topDiscard.rank)) ||
                (isCardJoker(c) && isCardJoker(topDiscard))
              ));

              const cardClassName = [
                isMyTurn && !hasDiscardedThisTurn && isMatch && cardGlowEnabled ? 'joker-glow' : '',
                isMyTurn && !hasDiscardedThisTurn && !sameRankAsSelection && selectedClientIds.length > 0 ? 'card-dimmed' : ''
              ].join(' ').trim();

              return (
                <HandCardItem
                  key={c.clientId}
                  card={c}
                  index={idx}
                  selected={selected}
                  className={cardClassName}
                  jokerRank={currentRound?.jokerRank}
                  cardBack={selectedBack}
                  glowEnabled={cardGlowEnabled}
                  onCardClick={handleCardClick}
                  onDragStartIdx={handleDragStart}
                  onDragOverIdx={handleDragOver}
                  onDragEnd={handleDragEnd}
                  onTouchStartIdx={handleTouchStart}
                  onTouchMove={handleTouchMove}
                  onTouchEndCard={handleTouchEnd}
                />
              );
            })}
          </div>
        )}

        {/* Action Controls */}
        <div className={`hand-controls ${tutorialActive && tutorialSteps[tutorialStep].targetClass === 'hand-controls' ? 'tutorial-highlight' : ''}`}>
          {/* Normal Discard Button */}
          {selectedClientIds.length > 0 && !hasDiscardedThisTurn && (
            <button
              className={selectedClientIds.length > 1 ? 'btn-danger' : 'btn-danger'}
              onClick={handleDiscardClick}
            >
              {selectedClientIds.length > 1 ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                  <span>{`Drop All ${selectedClientIds.length} (${orderedHand.find(c => selectedClientIds.includes(c.clientId))?.rank}s)`}</span>
                  <GameIcon name="cards" size={15} />
                </span>
              ) : 'Drop Card'}
            </button>
          )}

          {/* Tick Button (Shown automatically when it's player's turn to discard/tick) */}
          {isMyTurn && !hasDiscardedThisTurn && (
            <button
              className="btn-danger pulse-button-red"
              onClick={() => setShowDeclareConfirm(true)}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <span>Declare</span>
                <GameIcon name="bell" size={15} color="#ffffff" />
              </span>
            </button>
          )}


        </div>
      </div>

      {/* Scoreboard panel — positioned relative to the whole table screen to avoid clipping */}
      <div className={`side-scoreboard-container ${showScoreboard ? 'open' : ''}`}>
        <Scoreboard
          gameState={displayedGameState}
          currentPlayerId={currentPlayerId}
          onClose={() => setShowScoreboard(false)}
        />
      </div>

      {/* Declare Confirmation Modal */}
      {showDeclareConfirm && (
        <div className="modal-overlay" onClick={() => setShowDeclareConfirm(false)}>
          <div className="modal-content glass-panel app-sheet-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '320px', textAlign: 'center', padding: '24px' }}>
            <h2 style={{ marginBottom: '16px', fontSize: '1.4rem' }}>Confirm Declare</h2>
            <p style={{ marginBottom: '24px', color: 'var(--color-text-muted)', fontSize: '1rem' }}>
              Are you sure you want to declare? If no one has lower points, you'll get 80 penalty!
            </p>
            <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
              <button
                className="btn-secondary"
                onClick={() => setShowDeclareConfirm(false)}
                style={{ flex: 1, padding: '14px 20px', fontSize: '1rem' }}
              >
                No
              </button>
              <button
                className="btn-danger"
                onClick={() => {
                  hapticMedium();
                  setShowDeclareConfirm(false);
                  onTick();
                }}
                style={{ flex: 1, padding: '14px 20px', fontSize: '1rem' }}
              >
                Yes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leave Confirmation Modal */}
      {showLeaveConfirm && (
        <div className="modal-overlay" onClick={() => setShowLeaveConfirm(false)}>
          <div className="modal-content glass-panel app-sheet-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '320px', textAlign: 'center', padding: '24px' }}>
            <h2 style={{ marginBottom: '16px', fontSize: '1.4rem' }}>Leave Game?</h2>
            <p style={{ marginBottom: '24px', color: 'var(--color-text-muted)', fontSize: '1rem' }}>
              Are you sure you want to leave the game? Your current progress will be lost.
            </p>
            <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
              <button
                className="btn-secondary"
                onClick={() => setShowLeaveConfirm(false)}
                style={{ flex: 1, padding: '14px 20px', fontSize: '1rem' }}
              >
                Cancel
              </button>
              <button
                className="btn-danger"
                onClick={() => {
                  setShowLeaveConfirm(false);
                  onLeave();
                }}
                style={{ flex: 1, padding: '14px 20px', fontSize: '1rem' }}
              >
                Leave
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Visual Tutorial Overlay */}
      {tutorialActive && (
        <>
          <div 
            className="tutorial-backdrop" 
            onClick={() => {
              if (tutorialStep < tutorialSteps.length - 1) {
                setTutorialStep(s => s + 1);
              } else {
                handleCompleteTutorial();
              }
            }}
          />
          
          <div className={`tutorial-card-popover pos-${tutorialSteps[tutorialStep].position}`}>
            <div className="tutorial-card-header">
              <span className="tutorial-step-indicator">Step {tutorialStep + 1} of {tutorialSteps.length}</span>
              <button className="tutorial-skip-btn" onClick={handleCompleteTutorial}>Skip</button>
            </div>
            
            <h3 className="tutorial-card-title">{tutorialSteps[tutorialStep].title}</h3>
            <p className="tutorial-card-text">{tutorialSteps[tutorialStep].text}</p>
            
            <div className="tutorial-card-footer">
              <div className="tutorial-progress-dots">
                {tutorialSteps.map((_, idx) => (
                  <span 
                    key={idx} 
                    className={`tutorial-progress-dot ${idx === tutorialStep ? 'active' : ''} ${idx < tutorialStep ? 'passed' : ''}`}
                    onClick={() => setTutorialStep(idx)}
                  />
                ))}
              </div>
              
              <div className="tutorial-card-nav-btns">
                {tutorialStep > 0 && (
                  <button className="tutorial-nav-btn secondary" onClick={() => setTutorialStep(s => s - 1)}>
                    ← Back
                  </button>
                )}
                <button 
                  className="tutorial-nav-btn primary" 
                  onClick={() => {
                    if (tutorialStep < tutorialSteps.length - 1) {
                      setTutorialStep(s => s + 1);
                    } else {
                      handleCompleteTutorial();
                    }
                  }}
                >
                  {tutorialStep === tutorialSteps.length - 1 ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <span>Finish</span>
                      <GameIcon name="check" size={14} />
                    </span>
                  ) : 'Next →'}
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Toast Notification for Clipboard Copy */}
      {copiedToastText && (
        <div 
          className="glass-panel"
          style={{
            position: 'fixed',
            bottom: '100px',
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '12px 24px',
            borderColor: 'var(--color-cyan)',
            color: 'var(--color-cyan)',
            fontWeight: 800,
            fontSize: '0.9rem',
            zIndex: 9999,
            boxShadow: '0 0 15px var(--color-cyan-glow)',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            pointerEvents: 'none'
          }}
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          {copiedToastText}
        </div>
      )}

      {/* Floating Chat Panel Overlay */}
      {showChatPanel && (
        <div className="glass-panel chat-panel-overlay" style={{
          position: 'fixed',
          top: '80px',
          right: '20px',
          width: 'min(320px, 92vw)',
          height: 'min(450px, 70vh)',
          zIndex: 1000,
          border: '1px solid rgba(255,255,255,0.08)',
          boxShadow: '0 8px 32px rgba(0, 0, 0, 0.6)',
          borderRadius: '16px',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          animation: 'mm-fade 0.22s ease-out both'
        }}>
          {/* Header */}
          <div style={{
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            padding: '12px 16px', borderBottom: '1px solid rgba(255,255,255,0.06)',
            background: 'rgba(255,255,255,0.01)'
          }}>
            <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800, color: 'var(--color-cyan)', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <GameIcon name="chat" size={16} />
              <span>Game Chat</span>
            </h3>
            <button 
              onClick={() => setShowChatPanel(false)}
              style={{ background: 'none', border: 'none', color: 'rgba(255,255,255,0.4)', fontSize: '1.4rem', cursor: 'pointer', padding: '4px', lineHeight: 1 }}
            >
              ×
            </button>
          </div>

          {/* Messages list */}
          <div 
            ref={chatScrollRef}
            style={{
              flex: 1, overflowY: 'auto', padding: '16px',
              display: 'flex', flexDirection: 'column', gap: '10px'
            }}
          >
            <ChatMessagesList chatMessages={visibleChatMessages} currentPlayerId={currentPlayerId} />
          </div>

          {/* Input Box */}
          <form 
            onSubmit={handleSendChat}
            style={{
              padding: '12px', borderTop: '1px solid rgba(255,255,255,0.06)',
              background: 'rgba(0,0,0,0.2)', display: 'flex', gap: '8px'
            }}
          >
            <input 
              type="text"
              value={chatInput}
              onChange={e => setChatInput(e.target.value)}
              placeholder="Type a message..."
              enterKeyHint="send"
              autoComplete="off"
              maxLength={200}
              style={{
                flex: 1, background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)',
                borderRadius: '20px', padding: '8px 14px', fontSize: '0.82rem', color: '#fff',
                outline: 'none', transition: 'all 0.2s'
              }}
            />
            <button 
              type="submit"
              disabled={!chatInput.trim()}
              style={{
                background: chatInput.trim() ? 'var(--color-cyan)' : 'rgba(255,255,255,0.04)',
                border: 'none', borderRadius: '50%', width: '32px', height: '32px',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: chatInput.trim() ? 'var(--bg-dark)' : 'rgba(255,255,255,0.2)',
                cursor: chatInput.trim() ? 'pointer' : 'default', transition: 'all 0.2s'
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" style={{ transform: 'rotate(45deg)' }}>
                <line x1="22" y1="2" x2="11" y2="13" />
                <polygon points="22 2 15 22 11 13 2 9 22 2" />
              </svg>
            </button>
          </form>
        </div>
      )}

      {/* Player Safety / Moderation Action Sheet */}
      {moderatedOpponent && (
        <div className="modal-overlay" onClick={() => setModeratedOpponent(null)}>
          <div className="modal-content glass-panel app-sheet-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '320px', textAlign: 'center', padding: '22px' }}>
            <h2 style={{ marginBottom: '6px', fontSize: '1.25rem' }}>{moderatedOpponent.name}</h2>
            <p style={{ marginBottom: '18px', color: 'var(--color-text-muted)', fontSize: '0.85rem' }}>
              Player voice &amp; chat controls
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <button
                className="btn-secondary"
                onClick={() => {
                  const nextMuted = !mutedVoicePeers.has(moderatedOpponent.id);
                  setMutedVoicePeers(setPeerVoiceMuted(moderatedOpponent.id, nextMuted));
                  showToast(nextMuted ? `Muted ${moderatedOpponent.name}'s voice` : `Unmuted ${moderatedOpponent.name}'s voice`);
                }}
              >
                {mutedVoicePeers.has(moderatedOpponent.id) ? 'Unmute Voice' : 'Mute Voice'}
              </button>
              <button
                className="btn-secondary"
                onClick={() => {
                  const nextBlocked = !blockedPlayers.has(moderatedOpponent.id);
                  setBlockedPlayers(setPlayerBlocked(moderatedOpponent.id, nextBlocked));
                  showToast(nextBlocked ? `Blocked ${moderatedOpponent.name}'s chat` : `Unblocked ${moderatedOpponent.name}'s chat`);
                }}
              >
                {blockedPlayers.has(moderatedOpponent.id) ? 'Unblock Chat' : 'Block Chat'}
              </button>
              <button
                className="btn-danger"
                onClick={() => {
                  recordPlayerReport(moderatedOpponent.id, moderatedOpponent.name, 'Inappropriate chat or voice');
                  setMutedVoicePeers(setPeerVoiceMuted(moderatedOpponent.id, true));
                  setBlockedPlayers(setPlayerBlocked(moderatedOpponent.id, true));
                  showToast(`Reported & muted ${moderatedOpponent.name}`);
                  setModeratedOpponent(null);
                }}
              >
                Report &amp; Mute Player
              </button>
              <button className="btn-secondary" onClick={() => setModeratedOpponent(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
