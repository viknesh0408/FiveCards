import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Client } from '@stomp/stompjs';
import { GameIcon } from './GameIcon';
import { AvatarImage } from './AvatarImage';
import { hapticMedium, hapticTap } from '../utils/haptics';

// ─── Types ───────────────────────────────────────────────────────────────────

type MatchmakingView = 'menu' | 'searching';

interface QueuedPlayerInfo {
  playerId: string;
  name: string;
  avatarPic: string;
}

interface MatchmakingStatusResponse {
  inQueue?: boolean;
  position?: number;
  queueSize?: number;
  maxPlayers?: number;
  remainingSec?: number;
  players?: QueuedPlayerInfo[];
  matchedGameId?: string;
}

interface MultiplayerModalProps {
  playerName: string;
  playerId: string;
  apiBase: string;
  wsUrl: string;
  onFindMatchSuccess: (gameId: string) => void;
  onCreateRoom: () => void;
  onJoinRoom: () => void;
  onBack: () => void;
}

// ─── Component ───────────────────────────────────────────────────────────────

export const MultiplayerModal: React.FC<MultiplayerModalProps> = ({
  playerName,
  playerId,
  apiBase,
  wsUrl,
  onFindMatchSuccess,
  onCreateRoom,
  onJoinRoom,
  onBack,
}) => {
  const [view, setView] = useState<MatchmakingView>('menu');
  const [queuedPlayers, setQueuedPlayers] = useState<QueuedPlayerInfo[]>([]);
  const [queueSize, setQueueSize] = useState(1);
  const [countdown, setCountdown] = useState(15);
  const [matchReady, setMatchReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const stompRef = useRef<Client | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const enterTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const matchFoundRef = useRef(false);
  const joinCompletedRef = useRef(false);
  const searchingRef = useRef(false);

  const cleanupSearch = useCallback((dequeue = true) => {
    searchingRef.current = false;
    joinCompletedRef.current = false;
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; }
    if (countdownRef.current) { clearInterval(countdownRef.current); countdownRef.current = null; }
    if (enterTimerRef.current) { clearTimeout(enterTimerRef.current); enterTimerRef.current = null; }
    if (stompRef.current) {
      void stompRef.current.deactivate();
      stompRef.current = null;
    }
    if (dequeue) {
      fetch(`${apiBase}/api/matchmaking/leave?playerId=${encodeURIComponent(playerId)}`, { method: 'DELETE' })
        .catch(() => {});
    }
  }, [apiBase, playerId]);

  // Ensure pressing hardware back / leaving MultiplayerModal dequeues an active search
  useEffect(() => {
    return () => {
      cleanupSearch(searchingRef.current && !matchFoundRef.current);
    };
  }, [cleanupSearch]);

  const enterMatchedGame = useCallback((gameId: string) => {
    if (!gameId || matchFoundRef.current) return;
    matchFoundRef.current = true;
    searchingRef.current = false;
    hapticMedium();
    setMatchReady(true);
    setCountdown(0);
    cleanupSearch(false);

    enterTimerRef.current = setTimeout(() => {
      onFindMatchSuccess(gameId);
    }, 350);
  }, [cleanupSearch, onFindMatchSuccess]);

  const applySnapshot = useCallback((data: MatchmakingStatusResponse) => {
    if (Array.isArray(data.players) && data.players.length > 0) {
      setQueuedPlayers(data.players);
      setQueueSize(data.players.length);
    } else if (typeof data.queueSize === 'number') {
      setQueueSize(data.queueSize);
    }
    if (typeof data.remainingSec === 'number') {
      setCountdown(Math.max(0, data.remainingSec));
    }
    if (data.matchedGameId) {
      enterMatchedGame(data.matchedGameId);
    }
  }, [enterMatchedGame]);

  // ── Start searching ─────────────────────────────────────────────────────
  const startSearch = useCallback(async () => {
    const trimmedName = playerName.trim();
    if (!trimmedName) return;

    hapticTap();
    setErrorMsg(null);
    setMatchReady(false);
    matchFoundRef.current = false;
    joinCompletedRef.current = false;
    searchingRef.current = true;

    const myAvatar = localStorage.getItem('selected_avatar') || 'none';
    const myAvatarPic = localStorage.getItem('selected_avatar_pic') || 'none';

    setQueuedPlayers([{ playerId, name: trimmedName, avatarPic: myAvatarPic }]);
    setQueueSize(1);
    setCountdown(15);
    setView('searching');

    // 1. Subscribe to WebSocket for instant MATCH_FOUND notification
    const client = new Client({
      brokerURL: wsUrl,
      reconnectDelay: 2000,
      onConnect: () => {
        client.subscribe(`/topic/matchmaking/${playerId}`, (msg) => {
          try {
            const payload = JSON.parse(msg.body) as { type?: string; gameId?: string };
            if (payload.type === 'MATCH_FOUND' && payload.gameId) {
              enterMatchedGame(payload.gameId);
            }
          } catch {
            // ignore malformed push
          }
        });
      },
    });
    stompRef.current = client;
    client.activate();

    // 2. Join REST queue
    try {
      const res = await fetch(`${apiBase}/api/matchmaking/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerId, name: trimmedName, avatar: myAvatar, avatarPic: myAvatarPic }),
      });

      if (!searchingRef.current && !matchFoundRef.current) return;

      if (!res.ok) {
        setErrorMsg('Unable to join matchmaking queue. Please try again.');
        cleanupSearch(false);
        setView('menu');
        return;
      }

      const data = (await res.json()) as MatchmakingStatusResponse;
      joinCompletedRef.current = true;
      applySnapshot(data);

      if (matchFoundRef.current) return;
    } catch {
      if (!searchingRef.current) return;
      setErrorMsg('Connection error. Check your internet and try again.');
      cleanupSearch(false);
      setView('menu');
      return;
    }

    // 3. Poll queue status every 1s for live players, synced countdown & WS fallback
    pollRef.current = setInterval(async () => {
      if (matchFoundRef.current || !searchingRef.current) return;
      try {
        const res = await fetch(`${apiBase}/api/matchmaking/status?playerId=${encodeURIComponent(playerId)}`);
        if (!res.ok || matchFoundRef.current || !searchingRef.current) return;

        const data = (await res.json()) as MatchmakingStatusResponse;
        applySnapshot(data);

        if (joinCompletedRef.current && data.inQueue === false && !data.matchedGameId && !matchFoundRef.current) {
          setErrorMsg('Matchmaking session expired. Please try again.');
          cleanupSearch(false);
          setView('menu');
        }
      } catch {
        // transient network hiccup — keep trying
      }
    }, 1000);

    // 4. Local 1s visual tick smoothed between server status polls
    countdownRef.current = setInterval(() => {
      setCountdown((prev) => Math.max(0, prev - 1));
    }, 1000);
  }, [playerName, playerId, apiBase, wsUrl, cleanupSearch, applySnapshot, enterMatchedGame]);

  // ── Cancel search ───────────────────────────────────────────────────────
  const cancelSearch = useCallback(() => {
    if (matchFoundRef.current) return;
    hapticTap();
    cleanupSearch(true);
    setView('menu');
    setQueuedPlayers([]);
    setQueueSize(0);
    setCountdown(15);
    setMatchReady(false);
  }, [cleanupSearch]);

  // ─── Render: Searching View ───────────────────────────────────────────────

  if (view === 'searching') {
    const progressPct = matchReady ? 100 : Math.min(100, Math.max(6, ((15 - countdown) / 15) * 100));
    const displayCount = Math.min(4, Math.max(queueSize, queuedPlayers.length));

    return (
      <div className="mm-form-panel glass-panel mm-matchmaking-panel">
        <div className="mm-mm-topbar">
          <button
            className="mm-back-btn"
            onClick={cancelSearch}
            disabled={matchReady}
            style={{ marginBottom: 0 }}
          >
            ← Back
          </button>
          <span className={`mm-mm-status-pill ${matchReady ? 'ready' : ''}`}>
            <span className="mm-mm-status-dot" />
            {matchReady ? 'MATCH FOUND' : 'GLOBAL QUEUE'}
          </span>
        </div>

        {/* Emblem + Title */}
        <div className="mm-mm-header">
          <div className={`mm-mm-radar ${matchReady ? 'ready' : ''}`}>
            <span className="mm-mm-radar-ring r1" />
            <span className="mm-mm-radar-ring r2" />
            <div className="mm-mm-globe">
              <GameIcon name={matchReady ? 'check' : 'globe'} size={30} color={matchReady ? 'var(--color-green)' : 'var(--color-gold)'} />
            </div>
          </div>
          <h2 className="mm-form-title" style={{ marginBottom: 0 }}>
            {matchReady ? 'Table Ready!' : 'Finding Match'}
          </h2>
          <p className="mm-form-desc">
            {matchReady
              ? 'Taking your seat at the table…'
              : 'Matching you with live players around the world'}
          </p>
        </div>

        {/* 4-Seat Table Preview */}
        <div className="mm-player-slots">
          {Array.from({ length: 4 }).map((_, i) => {
            const player = queuedPlayers[i];
            const isFilled = !!player || i < displayCount;
            const isSelf = player?.playerId === playerId || (!player && i === 0);
            const slotName = player?.name || (i === 0 ? playerName.trim() : 'Player');
            const avatarPic = player?.avatarPic ?? 'none';

            return (
              <div
                key={i}
                className={`mm-slot ${isFilled ? 'mm-slot-filled' : 'mm-slot-empty'} ${isSelf ? 'mm-slot-self' : ''}`}
              >
                {isFilled ? (
                  <>
                    <div className="mm-slot-avatar">
                      <AvatarImage picId={avatarPic} name={slotName} className="mm-avatar-img" />
                    </div>
                    <span className="mm-slot-label">{slotName}</span>
                    <span className="mm-slot-role">{isSelf ? 'You' : 'Joined'}</span>
                  </>
                ) : (
                  <>
                    <div className="mm-slot-avatar mm-slot-waiting">
                      <span className="mm-slot-pulse" />
                      <GameIcon name={countdown === 0 || matchReady ? 'bot' : 'user'} size={18} color="rgba(251, 191, 36, 0.55)" />
                    </div>
                    <span className="mm-slot-label mm-slot-label-muted">
                      {countdown === 0 || matchReady ? 'AI Bot' : 'Open Seat'}
                    </span>
                    <span className="mm-slot-role muted">
                      {countdown === 0 || matchReady ? 'Auto-fill' : 'Waiting'}
                    </span>
                  </>
                )}
              </div>
            );
          })}
        </div>

        {/* Live Queue Summary & Countdown Bar */}
        <div className="mm-queue-status-card">
          <div className="mm-queue-count-row">
            <span className="mm-queue-count">
              <span className="mm-queue-num">{displayCount}</span>
              <span className="mm-queue-sep"> / 4</span>
              <span className="mm-queue-label"> players ready</span>
            </span>
            <span className="mm-queue-timer-pill">
              <GameIcon name="timer" size={13} />
              <span>{matchReady ? 'Starting' : countdown > 0 ? `${countdown}s` : 'Filling'}</span>
            </span>
          </div>

          <div className="mm-queue-bar-track">
            <div
              className="mm-queue-bar-fill"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="mm-queue-bar-label">
            {matchReady
              ? 'All seats locked — launching Round 1…'
              : displayCount >= 4
              ? 'Full human table! Starting match…'
              : countdown > 0
              ? `Auto-fills remaining seats with AI bots in ${countdown}s`
              : 'Preparing table & bots…'}
          </div>
        </div>

        {/* Cancel */}
        <button
          className="btn-secondary mm-cancel-search-btn"
          id="mm-cancel-search-btn"
          onClick={cancelSearch}
          disabled={matchReady}
        >
          Cancel Search
        </button>
      </div>
    );
  }

  // ─── Render: Multiplayer Hub Menu ─────────────────────────────────────────

  const hasName = !!playerName.trim();

  return (
    <div className="mm-form-panel glass-panel mm-mp-hub-panel">
      <button className="mm-back-btn" onClick={onBack}>← Back</button>

      <div className="mm-form-header" style={{ marginBottom: '18px' }}>
        <div className="mm-mp-hub-emblem">
          <GameIcon name="globe" size={30} color="var(--color-gold)" />
        </div>
        <h2 className="mm-form-title">Multiplayer</h2>
        <p className="mm-form-desc">Choose how you want to play online</p>
      </div>

      <div className="mm-mp-grid">
        {/* Find Match */}
        <button
          className="mm-mp-card mm-mp-card-primary"
          id="mm-find-match-btn"
          onClick={startSearch}
          disabled={!hasName}
        >
          <div className="mm-mp-card-glow" />
          <div className="mm-mp-icon-wrap primary">
            <GameIcon name="search" size={22} color="var(--color-gold)" />
          </div>
          <div className="mm-mp-card-body">
            <div className="mm-mp-card-top">
              <span className="mm-mp-title">Find Match</span>
              <span className="mm-mp-badge">GLOBAL</span>
            </div>
            <span className="mm-mp-desc">Quick-match up to 4 players worldwide · 15s AI fill.</span>
          </div>
          <span className="mm-mp-chevron">›</span>
        </button>

        {/* Create Room */}
        <button
          className="mm-mp-card mm-mp-card-secondary"
          id="mm-create-room-btn"
          onClick={() => { hapticTap(); onCreateRoom(); }}
          disabled={!hasName}
        >
          <div className="mm-mp-card-glow mm-glow-green" />
          <div className="mm-mp-icon-wrap green">
            <GameIcon name="home" size={22} color="var(--color-green)" />
          </div>
          <div className="mm-mp-card-body">
            <div className="mm-mp-card-top">
              <span className="mm-mp-title">Create Room</span>
              <span className="mm-mp-badge mm-badge-green">PRIVATE</span>
            </div>
            <span className="mm-mp-desc">Host a custom table &amp; invite friends with a code.</span>
          </div>
          <span className="mm-mp-chevron">›</span>
        </button>

        {/* Join Room */}
        <button
          className="mm-mp-card mm-mp-card-ghost"
          id="mm-join-room-btn"
          onClick={() => { hapticTap(); onJoinRoom(); }}
          disabled={!hasName}
        >
          <div className="mm-mp-card-glow mm-glow-gold" />
          <div className="mm-mp-icon-wrap cyan">
            <GameIcon name="key" size={22} color="var(--color-cyan)" />
          </div>
          <div className="mm-mp-card-body">
            <div className="mm-mp-card-top">
              <span className="mm-mp-title">Join Room</span>
              <span className="mm-mp-badge mm-badge-cyan">CODE</span>
            </div>
            <span className="mm-mp-desc">Enter a 6-character code to join or spectate.</span>
          </div>
          <span className="mm-mp-chevron">›</span>
        </button>
      </div>

      {errorMsg && (
        <div className="mm-mp-alert error">
          <GameIcon name="warning" size={15} color="#f87171" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!hasName && (
        <div className="mm-mp-alert warn">
          <GameIcon name="warning" size={15} color="var(--color-gold)" />
          <span>Set your display name in <strong>Me → Edit Profile</strong> to play online.</span>
        </div>
      )}
    </div>
  );
};

export default MultiplayerModal;
