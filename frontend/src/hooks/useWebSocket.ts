import { useState, useEffect, useRef, useCallback } from 'react';
import { Client } from '@stomp/stompjs';
import type { AiLevel, Card } from '../utils/gameHelpers';
import {
  createLocalGame,
  resetLocalGame,
  startNextRound as startNextRoundLocal,
  drawCard as drawCardLocal,
  discardCard as discardCardLocal,
  discardMultipleCards as discardMultipleCardsLocal,
  declareTick as declareTickLocal,
  endTurn as endTurnLocal,
  endGame as endGameLocal,
  botShouldDeclareTick,
  botChooseCardsToDiscard,
  botShouldDrawFromDiscard
} from '../utils/localGame';
import type { LocalGame } from '../utils/localGame';

export interface SanitizedPlayer {
  id: string;
  name: string;
  isAi: boolean;
  aiLevel: string | null;
  hand: Card[];
  cardCount: number;
  roundScore: number;
  totalScore: number;
  ready: boolean;
  declaredTick: boolean;
  disconnected?: boolean;
  avatar: string | null;
  avatarPic: string | null;
}

export interface ChatMessage {
  id: string;
  playerId: string;
  playerName: string;
  message: string;
  timestamp: number;
}

export interface SanitizedRound {
  roundNumber: number;
  jokerCard: Card;
  jokerRank: string;
  drawPileSize: number;
  discardPile: Card[];
  currentPlayerIndex: number;
  roundEnded: boolean;
  tickPlayerId: string | null;
  endCondition: string | null;
  needsToDraw: boolean;
  hasDiscardedThisTurn: boolean;
  cardsDiscardedThisTurn: number;
  turnStartedAt: number | null;
  serverTime?: number | null;
  firstTurnCompleted: boolean;
  playerScores: Record<string, number>;
}

export interface Spectator {
  id: string;
  name: string;
  joinedAt: number;
}

export interface SanitizedGame {
  gameId: string;
  players: SanitizedPlayer[];
  currentRoundNumber: number;
  maxRounds: number;
  currentRound: SanitizedRound | null;
  rounds: SanitizedRound[];
  status: 'WAITING_FOR_PLAYERS' | 'IN_PROGRESS' | 'ROUND_OVER' | 'GAME_OVER';
  winnerId: string | null;
  hostId: string;
  isMultiplayer: boolean;
  spectators?: Spectator[];
}


const getUrls = () => {
  return {
    apiBase: import.meta.env.VITE_API_URL || 'https://fivecards.onrender.com',
    wsUrl: import.meta.env.VITE_WS_URL || 'wss://fivecards.onrender.com/ws-game',
  };
};

export const { apiBase: API_BASE, wsUrl: WS_URL } = getUrls();

// Helper to sanitize local state for human view (hides opponent hands)
const sanitizeLocalGame = (localGame: LocalGame, playerId: string): SanitizedGame => {
  return {
    gameId: localGame.gameId,
    status: localGame.status,
    currentRoundNumber: localGame.currentRoundNumber,
    maxRounds: localGame.maxRounds,
    winnerId: localGame.winnerId,
    hostId: localGame.hostId,
    isMultiplayer: localGame.isMultiplayer,
    spectators: [],
    players: localGame.players.map(p => {
      const revealCards = localGame.status === 'ROUND_OVER' || localGame.status === 'GAME_OVER' || p.id === playerId;
      return {
        id: p.id,
        name: p.name,
        isAi: p.isAi,
        aiLevel: p.aiLevel,
        hand: revealCards ? [...p.hand] : [],
        cardCount: p.hand.length,
        roundScore: p.roundScore,
        totalScore: p.totalScore,
        ready: p.ready,
        declaredTick: p.declaredTick,
        avatar: p.avatar,
        avatarPic: p.avatarPic
      };
    }),
    currentRound: localGame.currentRound ? {
      roundNumber: localGame.currentRound.roundNumber,
      jokerCard: localGame.currentRound.jokerCard,
      jokerRank: localGame.currentRound.jokerRank,
      drawPileSize: localGame.currentRound.drawPile.length,
      discardPile: localGame.currentRound.discardPile,
      currentPlayerIndex: localGame.currentRound.currentPlayerIndex,
      roundEnded: localGame.currentRound.roundEnded,
      tickPlayerId: localGame.currentRound.tickPlayerId,
      endCondition: localGame.currentRound.endCondition,
      needsToDraw: localGame.currentRound.needsToDraw,
      hasDiscardedThisTurn: localGame.currentRound.hasDiscardedThisTurn,
      cardsDiscardedThisTurn: localGame.currentRound.cardsDiscardedThisTurn,
      turnStartedAt: localGame.currentRound.turnStartedAt,
      serverTime: Date.now(),
      firstTurnCompleted: localGame.currentRound.firstTurnCompleted,
      playerScores: localGame.currentRound.playerScores
    } : null,
    rounds: localGame.rounds.map(r => ({
      roundNumber: r.roundNumber,
      jokerCard: r.jokerCard,
      jokerRank: r.jokerRank,
      drawPileSize: 0,
      discardPile: [],
      currentPlayerIndex: r.currentPlayerIndex,
      roundEnded: r.roundEnded,
      tickPlayerId: r.tickPlayerId,
      endCondition: r.endCondition,
      needsToDraw: r.needsToDraw,
      hasDiscardedThisTurn: r.hasDiscardedThisTurn,
      cardsDiscardedThisTurn: r.cardsDiscardedThisTurn,
      turnStartedAt: r.turnStartedAt,
      firstTurnCompleted: r.firstTurnCompleted,
      playerScores: r.playerScores
    }))
  };
};

export const useWebSocket = () => {
  const [gameState, setGameState] = useState<SanitizedGame | null>(null);
  const gameStateRef = useRef<SanitizedGame | null>(null);
  useEffect(() => {
    gameStateRef.current = gameState;
  }, [gameState]);
  const [connected, setConnected] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [latestReaction, setLatestReaction] = useState<{ playerId: string; emoji: string; id: string } | null>(null);
  const [isSpectatorState, setIsSpectatorState] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(false);
  const isSpectatorRef = useRef<boolean>(false);
  const isOfflineRef = useRef<boolean>(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);

  const [reconnectCountdown, setReconnectCountdown] = useState<number | null>(null);
  const [isReconnecting, setIsReconnecting] = useState<boolean>(false);
  const reconnectAttemptRef = useRef<number>(0);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stompClientRef = useRef<Client | null>(null);
  const gameIdRef = useRef<string | null>(null);
  const playerIdRef = useRef<string | null>(null);
  const localGameRef = useRef<LocalGame | null>(null);
  const aiTurnStartedRef = useRef<string | null>(null);
  const errorTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const connectRef = useRef<((gameId: string, playerId: string, isSpectator?: boolean, isOfflineOption?: boolean, isReconnectAttempt?: boolean) => void) | null>(null);
  /** Set to true when the hook unmounts — abort guards read this to stop mid-flight AI turns. */
  const isUnmountedRef = useRef<boolean>(false);

  const showError = useCallback((msg: string, durationMs = 4000) => {
    if (errorTimeoutRef.current) {
      clearTimeout(errorTimeoutRef.current);
    }
    setError(msg);
    errorTimeoutRef.current = setTimeout(() => {
      setError(null);
      errorTimeoutRef.current = null;
    }, durationMs);
  }, []);

  const disconnectSocket = useCallback(() => {
    if (stompClientRef.current) {
      stompClientRef.current.deactivate();
      stompClientRef.current = null;
    }
    setConnected(false);
  }, []);

  const disconnect = useCallback(() => {
    disconnectSocket();
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    if (errorTimeoutRef.current) {
      clearTimeout(errorTimeoutRef.current);
      errorTimeoutRef.current = null;
    }
    reconnectAttemptRef.current = 0;
    setReconnectCountdown(null);
    setIsReconnecting(false);

    setGameState(null);
    setLatestReaction(null);
    setChatMessages([]);
    setIsSpectatorState(false);
    setIsOffline(false);
    isSpectatorRef.current = false;
    isOfflineRef.current = false;
    localGameRef.current = null;
    aiTurnStartedRef.current = null;
  }, [disconnectSocket]);

  const saveAndBroadcastLocalGame = (game: LocalGame) => {
    localGameRef.current = game;
    localStorage.setItem('localGameState', JSON.stringify(game));
    setGameState(sanitizeLocalGame(game, playerIdRef.current!));
  };

  const handleDisconnectOrClose = useCallback(() => {
    // If the client was intentionally deactivated (stompClientRef.current is null), do not reconnect
    if (!stompClientRef.current) return;
    if (isOfflineRef.current) return;

    const MAX_RECONNECT_ATTEMPTS = 12;
    if (reconnectAttemptRef.current >= MAX_RECONNECT_ATTEMPTS) {
      setIsReconnecting(false);
      setReconnectCountdown(null);
      showError('Connection lost. Please check your network and rejoin.', 6000);
      return;
    }

    setIsReconnecting(true);
    if (countdownIntervalRef.current) return; // Reconnect is already counting down

    const attempt = reconnectAttemptRef.current + 1;
    reconnectAttemptRef.current = attempt;

    // Exponential backoff: 1s, 2s, 4s, 8s, 16s, capped at 30s
    const delaySec = Math.min(30, Math.pow(2, attempt - 1));
    setReconnectCountdown(delaySec);

    let remaining = delaySec;
    countdownIntervalRef.current = setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return; // Pause countdown while device is offline
      }
      remaining -= 1;
      setReconnectCountdown(remaining);
      if (remaining <= 0) {
        if (countdownIntervalRef.current) {
          clearInterval(countdownIntervalRef.current);
          countdownIntervalRef.current = null;
        }
        // Trigger actual reconnect attempt via ref
        if (connectRef.current && gameIdRef.current && playerIdRef.current) {
          console.log(`[WS] Reconnect attempt #${attempt} triggered.`);
          connectRef.current(gameIdRef.current, playerIdRef.current, isSpectatorRef.current, isOfflineRef.current, true);
        }
      }
    }, 1000);
  }, [showError]);

  const connect = useCallback((gameId: string, playerId: string, isSpectator = false, isOfflineOption = false, isReconnectAttempt = false) => {
    if (!isReconnectAttempt) {
      if (countdownIntervalRef.current) {
        clearInterval(countdownIntervalRef.current);
        countdownIntervalRef.current = null;
      }
      reconnectAttemptRef.current = 0;
      setReconnectCountdown(null);
      setIsReconnecting(false);
    }

    disconnectSocket(); // Only close current socket connection, don't wipe out reconnect state counters!

    gameIdRef.current = gameId;
    playerIdRef.current = playerId;
    isSpectatorRef.current = isSpectator;
    isOfflineRef.current = isOfflineOption;
    setIsSpectatorState(isSpectator);
    setIsOffline(isOfflineOption);
    setError(null);

    if (isOfflineOption) {
      setConnected(true);
      const savedLocalGame = localStorage.getItem('localGameState');
      if (savedLocalGame) {
        try {
          const game = JSON.parse(savedLocalGame);
          localGameRef.current = game;
          setGameState(sanitizeLocalGame(game, playerId));
        } catch {
          localStorage.removeItem('localGameState');
          const maxRounds = parseInt(localStorage.getItem('offline_maxRounds') || '10');
          const aiCount = parseInt(localStorage.getItem('offline_aiCount') || '3');
          const aiLevel = (localStorage.getItem('offline_aiLevel') as AiLevel) || 'MEDIUM';
          const playerName = localStorage.getItem('offline_playerName') || 'Player';
          const game = createLocalGame(maxRounds, aiCount, playerName, playerId, aiLevel);
          startNextRoundLocal(game);
          saveAndBroadcastLocalGame(game);
        }
      } else {
        const maxRounds = parseInt(localStorage.getItem('offline_maxRounds') || '10');
        const aiCount = parseInt(localStorage.getItem('offline_aiCount') || '3');
        const aiLevel = (localStorage.getItem('offline_aiLevel') as AiLevel) || 'MEDIUM';
        const playerName = localStorage.getItem('offline_playerName') || 'Player';
        const game = createLocalGame(maxRounds, aiCount, playerName, playerId, aiLevel);
        startNextRoundLocal(game);
        saveAndBroadcastLocalGame(game);
      }
      return;
    }

    const isBatterySaver = localStorage.getItem('batterySaverEnabled') === 'true';
    const client = new Client({
      brokerURL: WS_URL,
      reconnectDelay: 0, // Disable Stomp auto-reconnect delay, we will control it exponentially!
      heartbeatIncoming: isBatterySaver ? 60000 : 30000,
      heartbeatOutgoing: isBatterySaver ? 60000 : 30000,
      onConnect: () => {
        if (stompClientRef.current !== client) {
          console.log('[WS] onConnect ignored from old client instance.');
          return;
        }
        setConnected(true);
        reconnectAttemptRef.current = 0;
        setReconnectCountdown(null);
        setIsReconnecting(false);
        if (countdownIntervalRef.current) {
          clearInterval(countdownIntervalRef.current);
          countdownIntervalRef.current = null;
        }

        // Subscribe to private hand/spectator channel (already carries full sanitized game state)
        const privateChannel = isSpectator
          ? `/topic/game/${gameId}/spectator/${playerId}`
          : `/topic/game/${gameId}/player/${playerId}`;

        client.subscribe(privateChannel, (message) => {
          if (stompClientRef.current !== client) return;
          const payload = JSON.parse(message.body);
          if (payload.kicked || payload.error === 'ROOM_NOT_FOUND') {
            disconnect();
            showError(
              payload.error === 'ROOM_NOT_FOUND'
                ? 'Room has expired or no longer exists.'
                : payload.error || 'Removed from match due to inactivity.',
              6000
            );
            return;
          }
          if (payload.error) {
            showError(payload.error);
          } else {
            const rawGame = payload;
            const updatedGame: SanitizedGame = {
              ...rawGame,
              isMultiplayer: rawGame.isMultiplayer !== undefined ? rawGame.isMultiplayer : !!rawGame.multiplayer
            };
            setGameState(prev => {
              if (!prev) return updatedGame;
              const updatedPlayers = updatedGame.players.map(p => {
                if (isSpectator) return p;

                if (p.id === playerId) {
                  const prevMe = prev.players.find(pm => pm.id === playerId);
                  const shouldMerge = (!p.hand || p.hand.length === 0) &&
                                      p.cardCount > 0 &&
                                      prevMe?.hand &&
                                      prevMe.hand.length > 0 &&
                                      prev.currentRoundNumber === updatedGame.currentRoundNumber &&
                                      updatedGame.status === 'IN_PROGRESS';
                  if (shouldMerge) {
                    return { ...p, hand: prevMe.hand };
                  }
                }
                return p;
              });
              return { ...updatedGame, players: updatedPlayers };
            });
          }
        });

        // 2.5 Subscribe to reactions topic
        client.subscribe(`/topic/game/${gameId}/reactions`, (message) => {
          if (stompClientRef.current !== client) return;
          const payload = JSON.parse(message.body);
          setLatestReaction({
            playerId: payload.playerId,
            emoji: payload.emoji,
            id: Math.random().toString(36).substring(2, 9),
          });
        });

        // 2.6 Subscribe to chat topic
        client.subscribe(`/topic/game/${gameId}/chat`, (message) => {
          if (stompClientRef.current !== client) return;
          const payload = JSON.parse(message.body);
          setChatMessages(prev => [...prev, {
            id: payload.id || Math.random().toString(36).substring(2, 9),
            playerId: payload.playerId,
            playerName: payload.playerName,
            message: payload.message,
            timestamp: payload.timestamp || Date.now(),
          }].slice(-100));
        });

        // 3. Trigger a REJOIN action
        client.publish({
          destination: `/app/game/${gameId}/action`,
          body: JSON.stringify({
            type: 'REJOIN',
            playerId: playerId,
          }),
        });
      },
      onDisconnect: () => {
        if (stompClientRef.current !== client) {
          console.log('[WS] onDisconnect ignored from old client instance.');
          return;
        }
        setConnected(false);
        handleDisconnectOrClose();
      },
      onWebSocketClose: () => {
        if (stompClientRef.current !== client) {
          console.log('[WS] onWebSocketClose ignored from old client instance.');
          return;
        }
        setConnected(false);
        handleDisconnectOrClose();
      },
      onStompError: (frame) => {
        if (stompClientRef.current !== client) {
          console.log('[WS] onStompError ignored from old client instance.');
          return;
        }
        console.error('Broker reported error: ' + frame.headers['message']);
        console.error('Additional details: ' + frame.body);
        setError('WebSocket Connection Error');
        setConnected(false);
        handleDisconnectOrClose();
      },
    });

    stompClientRef.current = client;
    client.activate();
  }, [disconnectSocket, handleDisconnectOrClose, disconnect, showError]);

  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  // Trigger an immediate reconnect when network connectivity comes back online
  useEffect(() => {
    const handleOnline = () => {
      if (!isOfflineRef.current && !stompClientRef.current?.connected && gameIdRef.current && playerIdRef.current && connectRef.current) {
        reconnectAttemptRef.current = 0;
        connectRef.current(gameIdRef.current, playerIdRef.current, isSpectatorRef.current, isOfflineRef.current, true);
      }
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      isUnmountedRef.current = true;
      disconnect();
    };
  }, [disconnect]);

  // Reactive Offline AI loop
  useEffect(() => {
    if (!isOffline || !gameState || gameState.status !== 'IN_PROGRESS' || !gameState.currentRound) {
      return;
    }

    const round = gameState.currentRound;
    const activePlayer = gameState.players[round.currentPlayerIndex];
    if (!activePlayer || !activePlayer.isAi) {
      return;
    }

    const gameId = gameState.gameId;

    const turnKey = `${gameId}_${round.roundNumber}_${round.currentPlayerIndex}_${round.hasDiscardedThisTurn ? 'draw' : 'discard'}`;
    if (aiTurnStartedRef.current === turnKey) {
      return;
    }
    aiTurnStartedRef.current = turnKey;

    const executeBotTurn = async () => {
      // Natural thinking delay
      await new Promise(resolve => setTimeout(resolve, 800));
      // Abort if the component unmounted while we were waiting
      if (isUnmountedRef.current) return;

      const game = localGameRef.current;
      if (!game || !game.currentRound || game.currentRound.currentPlayerIndex !== round.currentPlayerIndex || game.status !== 'IN_PROGRESS') return;

      const botPlayer = game.players[round.currentPlayerIndex];
      const botRound = game.currentRound;

      // 1. Tick check
      if (!botRound.hasDiscardedThisTurn) {
        const wantsTick = botShouldDeclareTick(botPlayer, game);
        if (wantsTick) {
          declareTickLocal(game, botPlayer.id);
          if (!isUnmountedRef.current) saveAndBroadcastLocalGame(game);
          return;
        }

        // 2. Discard
        const cardsToDiscard = botChooseCardsToDiscard(botPlayer, botRound);
        discardMultipleCardsLocal(game, botPlayer.id, cardsToDiscard);
        if (!isUnmountedRef.current) saveAndBroadcastLocalGame(game);
        
        // Check if matched
        const updatedGame = localGameRef.current;
        if (updatedGame && updatedGame.currentRound && !updatedGame.currentRound.needsToDraw) {
          await new Promise(resolve => setTimeout(resolve, 800));
          if (isUnmountedRef.current) return;
          endTurnLocal(updatedGame, botPlayer.id);
          if (!isUnmountedRef.current) saveAndBroadcastLocalGame(updatedGame);
        }
        return;
      }

      // 3. Draw
      if (botRound.hasDiscardedThisTurn && botRound.needsToDraw) {
        const drawFromDiscard = botShouldDrawFromDiscard(botPlayer, botRound);
        const drawn = drawCardLocal(game, botPlayer.id, drawFromDiscard);
        if (!isUnmountedRef.current) saveAndBroadcastLocalGame(game);
        if (!drawn || game.currentRound?.roundEnded || game.status !== 'IN_PROGRESS') {
          return;
        }

        // 4. End Turn
        await new Promise(resolve => setTimeout(resolve, 800));
        if (isUnmountedRef.current) return;
        endTurnLocal(game, botPlayer.id);
        if (!isUnmountedRef.current) saveAndBroadcastLocalGame(game);
        return;
      }

      // 5. Mid-turn resume: AI already discarded & matched (needsToDraw === false), finish turn cleanly
      if (botRound.hasDiscardedThisTurn && !botRound.needsToDraw) {
        await new Promise(resolve => setTimeout(resolve, 800));
        if (isUnmountedRef.current) return;
        endTurnLocal(game, botPlayer.id);
        if (!isUnmountedRef.current) saveAndBroadcastLocalGame(game);
      }
    };

    executeBotTurn();
  }, [gameState, isOffline]);

  // Publish action helper
  const sendAction = useCallback((type: string, payload: Record<string, unknown> = {}) => {
    if (!stompClientRef.current || !connected) {
      showError('Not connected to server — reconnecting...', 2500);
      return;
    }

    stompClientRef.current.publish({
      destination: `/app/game/${gameIdRef.current}/action`,
      body: JSON.stringify({
        type,
        playerId: playerIdRef.current,
        ...payload,
      }),
    });
  }, [connected, showError]);

  /**
   * Convenience wrapper for offline (local-game) action handlers.
   * Runs `fn(game)` inside a try/catch and auto-saves+broadcasts on success.
   * Shows the error toast on failure.
   */
  const withLocalGameAction = useCallback((fn: (game: LocalGame) => void) => {
    const game = localGameRef.current;
    if (!game) return;
    try {
      fn(game);
      saveAndBroadcastLocalGame(game);
    } catch (e: unknown) {
      showError(e instanceof Error ? e.message : String(e));
    }
  }, [showError]);

  // Game control API mapping (switches between online WS and offline local engine)
  const drawCard = useCallback((fromDiscard: boolean) => {
    if (isOffline) {
      withLocalGameAction(game => {
        drawCardLocal(game, playerIdRef.current!, fromDiscard);
        const round = game.currentRound;
        if (round && round.hasDiscardedThisTurn && !round.needsToDraw && !round.roundEnded) {
          endTurnLocal(game, playerIdRef.current!);
        }
      });
      return;
    }
    sendAction('DRAW', { fromDiscard });
  }, [sendAction, isOffline, withLocalGameAction]);

  const discardCard = useCallback((card: Card) => {
    if (isOffline) {
      withLocalGameAction(game => {
        discardCardLocal(game, playerIdRef.current!, card);
        const round = game.currentRound;
        if (round && round.hasDiscardedThisTurn && !round.needsToDraw && !round.roundEnded) {
          endTurnLocal(game, playerIdRef.current!);
        }
      });
      return;
    }
    sendAction('DISCARD', { card });
  }, [sendAction, isOffline, withLocalGameAction]);

  const discardMultipleCards = useCallback((cards: Card[]) => {
    if (isOffline) {
      withLocalGameAction(game => {
        discardMultipleCardsLocal(game, playerIdRef.current!, cards);
        const round = game.currentRound;
        if (round && round.hasDiscardedThisTurn && !round.needsToDraw && !round.roundEnded) {
          endTurnLocal(game, playerIdRef.current!);
        }
      });
      return;
    }
    sendAction('DISCARD_MULTI', { cards });
  }, [sendAction, isOffline, withLocalGameAction]);

  const declareTick = useCallback(() => {
    if (isOffline) {
      withLocalGameAction(game => declareTickLocal(game, playerIdRef.current!));
      return;
    }
    sendAction('TICK');
  }, [sendAction, isOffline, withLocalGameAction]);

  const endTurn = useCallback(() => {
    if (isOffline) {
      withLocalGameAction(game => endTurnLocal(game, playerIdRef.current!));
      return;
    }
    sendAction('END_TURN');
  }, [sendAction, isOffline, withLocalGameAction]);

  const markReady = useCallback(() => {
    if (isOffline) {
      const game = localGameRef.current;
      if (game) {
        if (game.status === 'ROUND_OVER' || game.status === 'WAITING_FOR_PLAYERS') {
          startNextRoundLocal(game);
          saveAndBroadcastLocalGame(game);
        }
      }
      return;
    }
    sendAction('READY');
  }, [sendAction, isOffline]);

  const startNewGame = useCallback(() => {
    localStorage.removeItem('processedGameId');
    localStorage.removeItem('lastGameResults');
    if (isOffline) {
      const game = localGameRef.current;
      if (game) {
        resetLocalGame(game);
        saveAndBroadcastLocalGame(game);
      }
      return;
    }
    sendAction('START');
  }, [sendAction, isOffline]);

  const startNextRound = useCallback(() => {
    if (isOffline) {
      const game = localGameRef.current;
      if (game) {
        startNextRoundLocal(game);
        saveAndBroadcastLocalGame(game);
      }
      return;
    }
    sendAction('START_NEXT_ROUND');
  }, [sendAction, isOffline]);

  const endGame = useCallback(() => {
    if (isOffline) {
      const game = localGameRef.current;
      if (game) {
        endGameLocal(game);
        saveAndBroadcastLocalGame(game);
      }
      return;
    }
    sendAction('END_GAME');
  }, [sendAction, isOffline]);

  const leaveGame = useCallback(() => {
    if (isOffline) {
      localStorage.removeItem('localGameState');
      disconnect();
      return;
    }
    sendAction('LEAVE');
  }, [isOffline, disconnect, sendAction]);

  const sendReaction = useCallback((emoji: string) => {
    if (isOffline) {
      setLatestReaction({
        playerId: playerIdRef.current!,
        emoji,
        id: Math.random().toString(36).substring(2, 9),
      });
      return;
    }
    if (!stompClientRef.current || !connected) {
      showError('Reconnecting — reaction could not be sent.', 2000);
      return;
    }
    stompClientRef.current.publish({
      destination: `/app/game/${gameIdRef.current}/reaction`,
      body: JSON.stringify({
        playerId: playerIdRef.current,
        emoji,
      }),
    });
  }, [connected, isOffline, showError]);

  const sendChatMessage = useCallback((messageText: string) => {
    const trimmed = messageText.trim();
    if (!trimmed) return;

    if (isOffline) {
      // In offline mode, only update local state — no STOMP broker is running
      const newMsg: ChatMessage = {
        id: Math.random().toString(36).substring(2, 9),
        playerId: playerIdRef.current!,
        playerName: localStorage.getItem('tickPlayerName') || 'Player',
        message: trimmed,
        timestamp: Date.now(),
      };
      setChatMessages(prev => [...prev, newMsg]);

      // Trigger interactive mock AI chat responses!
      setTimeout(() => {
        const current = gameStateRef.current;
        if (!current || isUnmountedRef.current) return;
        const aiPlayers = current.players.filter(p => p.isAi);
        if (aiPlayers.length > 0) {
          const randomAi = aiPlayers[Math.floor(Math.random() * aiPlayers.length)];
          const aiPhrases = [
            "Good game!",
            "Nice move!",
            "Let's see who wins this round!",
            "Jokers are wild!",
            "Declare 5 Cards if you dare!",
            "Hmm, let me think...",
            "Are you trying to trick me?",
            "Good luck!"
          ];
          const randomPhrase = aiPhrases[Math.floor(Math.random() * aiPhrases.length)];
          setChatMessages(prev => [...prev, {
            id: Math.random().toString(36).substring(2, 9),
            playerId: randomAi.id,
            playerName: randomAi.name,
            message: randomPhrase,
            timestamp: Date.now(),
          }]);
        }
      }, 1500);
      return;
    }

    if (!stompClientRef.current || !connected) {
      showError('Reconnecting — chat message could not be sent.', 2000);
      return;
    }

    stompClientRef.current.publish({
      destination: `/app/game/${gameIdRef.current}/chat`,
      body: JSON.stringify({
        id: Math.random().toString(36).substring(2, 9),
        playerId: playerIdRef.current,
        playerName: localStorage.getItem('tickPlayerName') || 'Player',
        message: trimmed,
        timestamp: Date.now(),
      }),
    });
  }, [connected, isOffline, showError]);

  return {
    gameState,
    connected,
    error,
    connect,
    disconnect,
    drawCard,
    discardCard,
    discardMultipleCards,
    declareTick,
    endTurn,
    markReady,
    startNewGame,
    startNextRound,
    endGame,
    leaveGame,
    latestReaction,
    sendReaction,
    apiBase: API_BASE,
    wsUrl: WS_URL,
    isSpectator: isSpectatorState,
    isOffline,
    stompClientRef,
    playerIdRef,
    gameIdRef,
    reconnectCountdown,
    isReconnecting,
    chatMessages,
    sendChatMessage,
  };
};
