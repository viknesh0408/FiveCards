import { useState, useEffect, useRef, useCallback } from 'react';
import type { Client } from '@stomp/stompjs';

// STUN servers (+ optional TURN via Vite env if configured for symmetric NATs)
const buildIceServers = (): RTCIceServer[] => {
  const servers: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
  ];

  const turnUrl = import.meta.env.VITE_TURN_URL;
  const turnUser = import.meta.env.VITE_TURN_USER;
  const turnPass = import.meta.env.VITE_TURN_PASS;
  if (turnUrl && turnUser && turnPass) {
    servers.push({
      urls: turnUrl,
      username: turnUser,
      credential: turnPass,
    });
  }

  return servers;
};

const ICE_SERVERS = buildIceServers();

const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
  video: false,
};

interface AndroidAudioBridge {
  setVoiceAudioMode?: (active: boolean) => void;
}

function setAndroidVoiceAudio(active: boolean): void {
  try {
    const win = window as unknown as { AndroidAudio?: AndroidAudioBridge };
    win.AndroidAudio?.setVoiceAudioMode?.(active);
  } catch {
    // Web / non-Android environment
  }
}

export interface VoiceChatState {
  isVoiceEnabled: boolean;
  isMuted: boolean;
  isSpeakerMuted: boolean;
  speakingStates: Record<string, boolean>; // playerId -> is speaking
  toggleMute: () => void;
  toggleVoice: () => void;
  toggleSpeakerMute: () => void;
  hasPermission: boolean | null; // null = unknown, true = granted, false = denied
}

interface UseVoiceChatOptions {
  gameId: string | null;
  currentPlayerId: string;
  humanPlayerIds: string[]; // all human player IDs in the room (excluding AI bots)
  stompClientRef: React.MutableRefObject<Client | null>;
  connected: boolean; // whether STOMP is connected
  isOffline?: boolean;
  mutedPeerIds?: Set<string>;
}

interface PeerEntry {
  pc: RTCPeerConnection;
  audioSender: RTCRtpSender | null;
  makingOffer: boolean;
  ignoreOffer: boolean;
  pendingCandidates: RTCIceCandidateInit[];
  iceRestartCount: number;
  disconnectTimer: ReturnType<typeof setTimeout> | null;
}

interface AnalyserEntry {
  analyser: AnalyserNode;
  source: MediaStreamAudioSourceNode;
  buffer: Uint8Array<ArrayBuffer>;
  streamId: string;
}

interface VoiceSignalPayload {
  type?: string;
  fromPlayerId?: string;
  targetPlayerId?: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
}

export function useVoiceChat({
  gameId,
  currentPlayerId,
  humanPlayerIds,
  stompClientRef,
  connected,
  isOffline = false,
  mutedPeerIds,
}: UseVoiceChatOptions): VoiceChatState {
  const [isVoiceEnabled, setIsVoiceEnabled] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(true); // Default to muted (mic off)
  const [isSpeakerMuted, setIsSpeakerMuted] = useState<boolean>(false); // Default speaker on
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [speakingStates, setSpeakingStates] = useState<Record<string, boolean>>({});

  // Refs synced to latest props/state for async WebRTC & STOMP callbacks
  const isVoiceEnabledRef = useRef<boolean>(false);
  const isMutedRef = useRef<boolean>(true);
  const isSpeakerMutedRef = useRef<boolean>(false);
  const mutedPeerIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    mutedPeerIdsRef.current = mutedPeerIds ?? new Set();
    audioElementsRef.current.forEach((audio, peerId) => {
      audio.muted = isSpeakerMutedRef.current || mutedPeerIdsRef.current.has(peerId);
    });
  }, [mutedPeerIds]);
  const gameIdRef = useRef<string | null>(gameId);
  const currentPlayerIdRef = useRef<string>(currentPlayerId);
  const humanPlayerIdsRef = useRef<string[]>(humanPlayerIds);
  const connectedRef = useRef<boolean>(connected);
  const isOfflineRef = useRef<boolean>(isOffline);

  useEffect(() => { isVoiceEnabledRef.current = isVoiceEnabled; }, [isVoiceEnabled]);
  useEffect(() => { isMutedRef.current = isMuted; }, [isMuted]);
  useEffect(() => { isSpeakerMutedRef.current = isSpeakerMuted; }, [isSpeakerMuted]);
  useEffect(() => { gameIdRef.current = gameId; }, [gameId]);
  useEffect(() => { currentPlayerIdRef.current = currentPlayerId; }, [currentPlayerId]);
  useEffect(() => { humanPlayerIdsRef.current = humanPlayerIds; }, [humanPlayerIds]);
  useEffect(() => { connectedRef.current = connected; }, [connected]);
  useEffect(() => { isOfflineRef.current = isOffline; }, [isOffline]);

  // Local microphone MediaStream (only held while unmuted)
  const localStreamRef = useRef<MediaStream | null>(null);
  const micAcquirePromiseRef = useRef<Promise<MediaStream | null> | null>(null);

  // Per-peer WebRTC state
  const peersRef = useRef<Map<string, PeerEntry>>(new Map());

  // Hidden DOM container + <audio> elements for reliable WebView/mobile playback
  const audioContainerRef = useRef<HTMLDivElement | null>(null);
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());

  // Speaking detection: single shared AudioContext + per-peer AnalyserNode
  const analyserCtxRef = useRef<AudioContext | null>(null);
  const analyserNodesRef = useRef<Map<string, AnalyserEntry>>(new Map());
  const speakingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // STOMP signaling subscription ref
  const signalSubRef = useRef<{ unsubscribe: () => void } | null>(null);
  const lastReadySentRef = useRef<Map<string, number>>(new Map());

  // ─── Audio Context & Playback Helpers ─────────────────────────────────────

  const getOrCreateAudioContext = useCallback((): AudioContext | null => {
    try {
      if (!analyserCtxRef.current || analyserCtxRef.current.state === 'closed') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        analyserCtxRef.current = new AudioCtx();
      }
      if (analyserCtxRef.current.state === 'suspended') {
        analyserCtxRef.current.resume().catch(() => {});
      }
      return analyserCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const ensureAudioContainer = useCallback((): HTMLDivElement => {
    if (audioContainerRef.current && document.body.contains(audioContainerRef.current)) {
      return audioContainerRef.current;
    }
    const container = document.createElement('div');
    container.setAttribute('data-voice-audio-container', 'true');
    container.style.display = 'none';
    document.body.appendChild(container);
    audioContainerRef.current = container;
    return container;
  }, []);

  const unlockRemoteAudioPlayback = useCallback(() => {
    if (analyserCtxRef.current && analyserCtxRef.current.state === 'suspended') {
      analyserCtxRef.current.resume().catch(() => {});
    }
    audioElementsRef.current.forEach((audio) => {
      audio.muted = isSpeakerMutedRef.current;
      if (audio.srcObject && audio.paused) {
        audio.play().catch(() => {});
      }
    });
  }, []);

  const attachSpeakingAnalyser = useCallback((peerId: string, stream: MediaStream) => {
    const existing = analyserNodesRef.current.get(peerId);
    if (existing && existing.streamId === stream.id) return;

    if (existing) {
      try {
        existing.source.disconnect();
        existing.analyser.disconnect();
      } catch {
        // ignore disconnect errors
      }
      analyserNodesRef.current.delete(peerId);
    }

    const ctx = getOrCreateAudioContext();
    if (!ctx) return;

    try {
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const buffer = new Uint8Array(analyser.frequencyBinCount) as Uint8Array<ArrayBuffer>;
      analyserNodesRef.current.set(peerId, {
        analyser,
        source,
        buffer,
        streamId: stream.id,
      });
    } catch (e) {
      console.warn('[Voice] Could not create analyser for', peerId, e);
    }
  }, [getOrCreateAudioContext]);

  const removeSpeakingAnalyser = useCallback((peerId: string) => {
    const existing = analyserNodesRef.current.get(peerId);
    if (existing) {
      try {
        existing.source.disconnect();
        existing.analyser.disconnect();
      } catch {
        // ignore disconnect errors
      }
      analyserNodesRef.current.delete(peerId);
    }
    setSpeakingStates((prev) => {
      if (!(peerId in prev)) return prev;
      const next = { ...prev };
      delete next[peerId];
      return next;
    });
  }, []);

  const startSpeakingDetection = useCallback(() => {
    if (speakingIntervalRef.current) return;
    speakingIntervalRef.current = setInterval(() => {
      if (analyserNodesRef.current.size === 0) return;

      const updates: Record<string, boolean> = {};
      analyserNodesRef.current.forEach(({ analyser, buffer }, peerId) => {
        analyser.getByteFrequencyData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) {
          sum += buffer[i];
        }
        const avg = sum / buffer.length;
        updates[peerId] = avg > 8;
      });

      setSpeakingStates((prev) => {
        let changed = false;
        const keys = Object.keys(updates);
        for (const k of keys) {
          if (prev[k] !== updates[k]) {
            changed = true;
            break;
          }
        }
        return changed ? { ...prev, ...updates } : prev;
      });
    }, 220);
  }, []);

  const stopSpeakingDetection = useCallback(() => {
    if (speakingIntervalRef.current) {
      clearInterval(speakingIntervalRef.current);
      speakingIntervalRef.current = null;
    }
    setSpeakingStates({});
  }, []);

  // ─── STOMP Signaling Helper ───────────────────────────────────────────────

  const sendSignal = useCallback((targetPlayerId: string, data: object) => {
    const client = stompClientRef.current;
    const gId = gameIdRef.current;
    if (!client || !client.connected || !gId) return;

    try {
      client.publish({
        destination: `/app/game/${gId}/voice/signal`,
        body: JSON.stringify({
          ...data,
          fromPlayerId: currentPlayerIdRef.current,
          targetPlayerId,
        }),
      });
    } catch (e) {
      console.warn('[Voice] Failed to send signal:', e);
    }
  }, [stompClientRef]);

  // ─── Peer Cleanup ─────────────────────────────────────────────────────────

  const cleanupPeer = useCallback((peerId: string) => {
    const entry = peersRef.current.get(peerId);
    if (entry) {
      if (entry.disconnectTimer) {
        clearTimeout(entry.disconnectTimer);
        entry.disconnectTimer = null;
      }
      entry.pc.onicecandidate = null;
      entry.pc.ontrack = null;
      entry.pc.onnegotiationneeded = null;
      entry.pc.oniceconnectionstatechange = null;
      entry.pc.onconnectionstatechange = null;
      try {
        entry.pc.close();
      } catch {
        // ignore close error
      }
      peersRef.current.delete(peerId);
    }

    const audio = audioElementsRef.current.get(peerId);
    if (audio) {
      audio.pause();
      audio.srcObject = null;
      audio.remove();
      audioElementsRef.current.delete(peerId);
    }

    removeSpeakingAnalyser(peerId);
  }, [removeSpeakingAnalyser]);

  // ─── Peer Creation & ICE Recovery ─────────────────────────────────────────

  const connectToPeerRef = useRef<(peerId: string, forceRecreate?: boolean) => Promise<void>>(async () => {});

  const createPeerEntry = useCallback((peerId: string, isInitiator: boolean): PeerEntry => {
    const pc = new RTCPeerConnection({
      iceServers: ICE_SERVERS,
      iceCandidatePoolSize: 4,
    });

    const entry: PeerEntry = {
      pc,
      audioSender: null,
      makingOffer: false,
      ignoreOffer: false,
      pendingCandidates: [],
      iceRestartCount: 0,
      disconnectTimer: null,
    };

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignal(peerId, {
          type: 'ice-candidate',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      const remoteStream = event.streams?.[0] ?? new MediaStream([event.track]);

      let audio = audioElementsRef.current.get(peerId);
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        (audio as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
        audio.setAttribute('playsinline', 'true');
        audio.volume = 1.0;
        ensureAudioContainer().appendChild(audio);
        audioElementsRef.current.set(peerId, audio);
      }

      if (audio.srcObject !== remoteStream) {
        audio.srcObject = remoteStream;
      }
      audio.muted = isSpeakerMutedRef.current || mutedPeerIdsRef.current.has(peerId);
      audio.play().catch(() => {
        // Will retry cleanly on next user interaction via unlockRemoteAudioPlayback
      });

      setAndroidVoiceAudio(!isSpeakerMutedRef.current || !isMutedRef.current);
      attachSpeakingAnalyser(peerId, remoteStream);
    };

    pc.onnegotiationneeded = async () => {
      if (!isVoiceEnabledRef.current || !connectedRef.current) return;
      if (pc.signalingState !== 'stable') return;

      try {
        entry.makingOffer = true;
        const offer = await pc.createOffer();
        if (pc.signalingState !== 'stable') return;
        await pc.setLocalDescription(offer);
        if (pc.localDescription) {
          sendSignal(peerId, { type: 'offer', sdp: pc.localDescription });
        }
      } catch (e) {
        console.error('[Voice] onnegotiationneeded failed for', peerId, e);
      } finally {
        entry.makingOffer = false;
      }
    };

    const scheduleRecovery = () => {
      if (!isVoiceEnabledRef.current || !connectedRef.current) return;
      if (!humanPlayerIdsRef.current.includes(peerId)) return;
      if (entry.iceRestartCount >= 3) return;

      entry.iceRestartCount += 1;
      const attempt = entry.iceRestartCount;
      const isOfferer = currentPlayerIdRef.current < peerId;

      if (attempt === 1 && isOfferer && pc.signalingState === 'stable') {
        try {
          pc.restartIce();
          return;
        } catch {
          // fallback to full recreate below
        }
      }

      setTimeout(() => {
        if (!isVoiceEnabledRef.current || !connectedRef.current) return;
        if (!humanPlayerIdsRef.current.includes(peerId)) return;
        const currentEntry = peersRef.current.get(peerId);
        if (currentEntry !== entry) return;

        if (isOfferer) {
          connectToPeerRef.current(peerId, true);
        } else {
          // Wait cleanly after clearing broken peer and ask offerer for a fresh offer
          cleanupPeer(peerId);
          sendSignal(peerId, { type: 'ready' });
        }
      }, attempt * 700);
    };

    pc.oniceconnectionstatechange = () => {
      const state = pc.iceConnectionState;
      if (state === 'connected' || state === 'completed') {
        entry.iceRestartCount = 0;
        if (entry.disconnectTimer) {
          clearTimeout(entry.disconnectTimer);
          entry.disconnectTimer = null;
        }
        unlockRemoteAudioPlayback();
      } else if (state === 'disconnected') {
        if (!entry.disconnectTimer) {
          entry.disconnectTimer = setTimeout(() => {
            entry.disconnectTimer = null;
            if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
              scheduleRecovery();
            }
          }, 3500);
        }
      } else if (state === 'failed') {
        if (entry.disconnectTimer) {
          clearTimeout(entry.disconnectTimer);
          entry.disconnectTimer = null;
        }
        scheduleRecovery();
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        entry.iceRestartCount = 0;
        unlockRemoteAudioPlayback();
      } else if (pc.connectionState === 'failed') {
        scheduleRecovery();
      }
    };

    // Only the initiating side adds the sendrecv audio transceiver upfront.
    // The answering side inherits the matching transceiver from setRemoteDescription(offer).
    if (isInitiator) {
      const localTrack = localStreamRef.current?.getAudioTracks()[0];
      if (localTrack && localStreamRef.current) {
        entry.audioSender = pc.addTrack(localTrack, localStreamRef.current);
      } else {
        const transceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
        entry.audioSender = transceiver.sender;
      }
    }

    peersRef.current.set(peerId, entry);
    return entry;
  }, [sendSignal, ensureAudioContainer, attachSpeakingAnalyser, cleanupPeer, unlockRemoteAudioPlayback]);

  const connectToPeer = useCallback(async (peerId: string, forceRecreate = false) => {
    if (!isVoiceEnabledRef.current || !connectedRef.current) return;
    if (!peerId || peerId === currentPlayerIdRef.current) return;

    if (peersRef.current.has(peerId)) {
      if (!forceRecreate) return;
      cleanupPeer(peerId);
    }

    const entry = createPeerEntry(peerId, true);
    const { pc } = entry;

    try {
      entry.makingOffer = true;
      const offer = await pc.createOffer();
      if (pc.signalingState !== 'stable') return;
      await pc.setLocalDescription(offer);
      if (pc.localDescription) {
        sendSignal(peerId, { type: 'offer', sdp: pc.localDescription });
      }
    } catch (e) {
      console.error('[Voice] Failed to create offer for', peerId, e);
    } finally {
      entry.makingOffer = false;
    }
  }, [cleanupPeer, createPeerEntry, sendSignal]);

  useEffect(() => {
    connectToPeerRef.current = connectToPeer;
  }, [connectToPeer]);

  // ─── Flush buffered ICE candidates once remoteDescription is set ──────────

  const flushPendingCandidates = useCallback(async (entry: PeerEntry, peerId: string) => {
    if (!entry.pc.remoteDescription || entry.pendingCandidates.length === 0) return;
    const queued = entry.pendingCandidates.splice(0, entry.pendingCandidates.length);
    for (const cand of queued) {
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch (e) {
        if (!entry.ignoreOffer) {
          console.warn('[Voice] Failed to flush ICE candidate from', peerId, e);
        }
      }
    }
  }, []);

  // ─── Incoming Signaling Handler (Perfect Negotiation) ─────────────────────

  const handleSignal = useCallback(async (payload: VoiceSignalPayload) => {
    if (!isVoiceEnabledRef.current) return;

    const { type, fromPlayerId, sdp, candidate } = payload;
    const selfId = currentPlayerIdRef.current;
    if (!fromPlayerId || fromPlayerId === selfId) return;

    if (type === 'bye') {
      cleanupPeer(fromPlayerId);
      return;
    }

    if (type === 'ready') {
      const existing = peersRef.current.get(fromPlayerId);
      const isInitiator = selfId < fromPlayerId;

      if (!existing) {
        if (isInitiator) {
          await connectToPeer(fromPlayerId);
        }
        return;
      }

      const iceState = existing.pc.iceConnectionState;
      const connState = existing.pc.connectionState;
      const isHealthy =
        iceState === 'connected' ||
        iceState === 'completed' ||
        connState === 'connected';

      // If peer just subscribed and missed our pre-subscription offer, recreate cleanly
      if (!isHealthy && isInitiator) {
        await connectToPeer(fromPlayerId, true);
      }
      return;
    }

    let entry = peersRef.current.get(fromPlayerId);

    if (type === 'offer') {
      if (!sdp) return;
      if (!entry) {
        entry = createPeerEntry(fromPlayerId, false);
      }

      const { pc } = entry;
      const polite = selfId < fromPlayerId;
      const offerCollision = entry.makingOffer || pc.signalingState !== 'stable';
      entry.ignoreOffer = !polite && offerCollision;

      if (entry.ignoreOffer) {
        return;
      }

      try {
        if (offerCollision) {
          await Promise.all([
            pc.setLocalDescription({ type: 'rollback' }),
            pc.setRemoteDescription(new RTCSessionDescription(sdp)),
          ]);
        } else {
          await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        }

        await flushPendingCandidates(entry, fromPlayerId);

        // Bind audio transceiver sender & attach local mic track if unmuted
        const audioTransceiver = pc
          .getTransceivers()
          .find((t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio');

        if (audioTransceiver) {
          entry.audioSender = audioTransceiver.sender;
          if (audioTransceiver.direction !== 'sendrecv') {
            audioTransceiver.direction = 'sendrecv';
          }
          const localTrack = localStreamRef.current?.getAudioTracks()[0] ?? null;
          if (localTrack && audioTransceiver.sender.track !== localTrack) {
            await audioTransceiver.sender.replaceTrack(localTrack);
          }
        }

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (pc.localDescription) {
          sendSignal(fromPlayerId, { type: 'answer', sdp: pc.localDescription });
        }
      } catch (e) {
        console.error('[Voice] Failed to handle offer from', fromPlayerId, e);
      }
      return;
    }

    if (type === 'answer') {
      if (!entry || !sdp) return;
      if (entry.pc.signalingState !== 'have-local-offer') return;

      try {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await flushPendingCandidates(entry, fromPlayerId);
      } catch (e) {
        console.error('[Voice] Failed to handle answer from', fromPlayerId, e);
      }
      return;
    }

    if (type === 'ice-candidate') {
      if (!candidate) return;
      if (!entry) {
        // Candidate arrived before offer on non-initiator side — buffer it cleanly
        entry = createPeerEntry(fromPlayerId, false);
      }
      if (!entry.pc.remoteDescription) {
        entry.pendingCandidates.push(candidate);
        return;
      }
      try {
        await entry.pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (e) {
        if (!entry.ignoreOffer) {
          console.warn('[Voice] Failed to add ICE candidate from', fromPlayerId, e);
        }
      }
    }
  }, [cleanupPeer, connectToPeer, createPeerEntry, flushPendingCandidates, sendSignal]);

  // ─── Microphone Acquisition Helper ────────────────────────────────────────

  const acquireMicStream = useCallback(async (): Promise<MediaStream | null> => {
    if (localStreamRef.current) {
      const activeTrack = localStreamRef.current.getAudioTracks()[0];
      if (activeTrack && activeTrack.readyState === 'live') {
        return localStreamRef.current;
      }
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }

    if (micAcquirePromiseRef.current) {
      return micAcquirePromiseRef.current;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      console.warn('[Voice] navigator.mediaDevices.getUserMedia unavailable');
      setHasPermission(false);
      return null;
    }

    micAcquirePromiseRef.current = (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
        const track = stream.getAudioTracks()[0];
        if (!track) {
          stream.getTracks().forEach((t) => t.stop());
          return null;
        }
        localStreamRef.current = stream;
        setHasPermission(true);

        // Handle OS revoking mic permission or headset unplugged mid-match
        track.onended = () => {
          if (localStreamRef.current === stream) {
            localStreamRef.current = null;
            isMutedRef.current = true;
            setIsMuted(true);
            removeSpeakingAnalyser(currentPlayerIdRef.current);
          }
        };

        attachSpeakingAnalyser(currentPlayerIdRef.current, stream);
        return stream;
      } catch (e: unknown) {
        const errName = e instanceof Error ? e.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setHasPermission(false);
          console.warn('[Voice] Microphone permission denied');
        } else {
          console.error('[Voice] getUserMedia error:', e);
        }
        return null;
      } finally {
        micAcquirePromiseRef.current = null;
      }
    })();

    return micAcquirePromiseRef.current;
  }, [attachSpeakingAnalyser, removeSpeakingAnalyser]);

  const syncLocalTrackToPeers = useCallback(async (track: MediaStreamTrack | null) => {
    const ops: Promise<void>[] = [];
    peersRef.current.forEach((entry) => {
      const sender =
        entry.audioSender ??
        entry.pc
          .getTransceivers()
          .find((t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio')
          ?.sender ??
        null;

      if (sender) {
        entry.audioSender = sender;
        ops.push(
          sender.replaceTrack(track).catch((e) => {
            console.warn('[Voice] replaceTrack failed:', e);
          })
        );
      } else if (track && localStreamRef.current) {
        entry.audioSender = entry.pc.addTrack(track, localStreamRef.current);
      }
    });
    await Promise.all(ops);
  }, []);

  // ─── Enable / Disable Voice ───────────────────────────────────────────────

  const stopLocalStream = useCallback(async () => {
    await syncLocalTrackToPeers(null);
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      localStreamRef.current = null;
    }
    removeSpeakingAnalyser(currentPlayerIdRef.current);
  }, [syncLocalTrackToPeers, removeSpeakingAnalyser]);

  const closeAllPeers = useCallback(() => {
    const ids = Array.from(peersRef.current.keys());
    ids.forEach((id) => cleanupPeer(id));

    if (audioContainerRef.current) {
      audioContainerRef.current.remove();
      audioContainerRef.current = null;
    }
    if (analyserCtxRef.current && analyserCtxRef.current.state !== 'closed') {
      analyserCtxRef.current.close().catch(() => {});
      analyserCtxRef.current = null;
    }
    stopSpeakingDetection();
  }, [cleanupPeer, stopSpeakingDetection]);

  const enableVoice = useCallback(async (startUnmuted = false): Promise<boolean> => {
    if (!gameIdRef.current || isOfflineRef.current) return false;

    if (startUnmuted) {
      const stream = await acquireMicStream();
      if (!stream) {
        isMutedRef.current = true;
        setIsMuted(true);
        return false;
      }
      isMutedRef.current = false;
      setIsMuted(false);
    }

    isVoiceEnabledRef.current = true;
    setIsVoiceEnabled(true);
    setAndroidVoiceAudio(!isSpeakerMutedRef.current || !isMutedRef.current);
    startSpeakingDetection();
    unlockRemoteAudioPlayback();
    return true;
  }, [acquireMicStream, startSpeakingDetection, unlockRemoteAudioPlayback]);

  const disableVoice = useCallback(() => {
    if (connectedRef.current && gameIdRef.current) {
      humanPlayerIdsRef.current
        .filter((id) => id !== currentPlayerIdRef.current)
        .forEach((peerId) => sendSignal(peerId, { type: 'bye' }));
    }

    isVoiceEnabledRef.current = false;
    setIsVoiceEnabled(false);
    isMutedRef.current = true;
    setIsMuted(true);

    if (signalSubRef.current) {
      try {
        signalSubRef.current.unsubscribe();
      } catch {
        // ignore unsubscribe error
      }
      signalSubRef.current = null;
    }

    closeAllPeers();
    void stopLocalStream();
    setAndroidVoiceAudio(false);
  }, [sendSignal, closeAllPeers, stopLocalStream]);

  // ─── Public Controls ──────────────────────────────────────────────────────

  const toggleVoice = useCallback(() => {
    if (isVoiceEnabledRef.current) {
      localStorage.setItem('voiceAutoJoin', 'false');
      disableVoice();
    } else {
      localStorage.setItem('voiceAutoJoin', 'true');
      void enableVoice(false);
    }
  }, [enableVoice, disableVoice]);

  const toggleMute = useCallback(async () => {
    unlockRemoteAudioPlayback();

    // Single-tap UX: if voice wasn't enabled yet, clicking Mic enables voice, sets opt-in, & unmutes.
    if (!isVoiceEnabledRef.current) {
      localStorage.setItem('voiceAutoJoin', 'true');
      await enableVoice(true);
      return;
    }

    const nextMuted = !isMutedRef.current;

    if (nextMuted) {
      await stopLocalStream();
      isMutedRef.current = true;
      setIsMuted(true);
      setAndroidVoiceAudio(!isSpeakerMutedRef.current);
    } else {
      const stream = await acquireMicStream();
      const newTrack = stream?.getAudioTracks()[0] ?? null;
      if (!newTrack) {
        isMutedRef.current = true;
        setIsMuted(true);
        return;
      }

      await syncLocalTrackToPeers(newTrack);
      isMutedRef.current = false;
      setIsMuted(false);
      setAndroidVoiceAudio(true);
    }
  }, [acquireMicStream, enableVoice, stopLocalStream, syncLocalTrackToPeers, unlockRemoteAudioPlayback]);

  const toggleSpeakerMute = useCallback(() => {
    unlockRemoteAudioPlayback();

    setIsSpeakerMuted((prev) => {
      const nextMuted = !prev;
      isSpeakerMutedRef.current = nextMuted;
      audioElementsRef.current.forEach((audio, peerId) => {
        audio.muted = nextMuted || mutedPeerIdsRef.current.has(peerId);
        if (!nextMuted && !mutedPeerIdsRef.current.has(peerId) && audio.srcObject && audio.paused) {
          audio.play().catch(() => {});
        }
      });
      if (isVoiceEnabledRef.current) {
        setAndroidVoiceAudio(!nextMuted || !isMutedRef.current);
      }
      return nextMuted;
    });
  }, [unlockRemoteAudioPlayback]);

  // ─── STOMP Signaling Subscription (auto-recovers on WS reconnect) ─────────

  useEffect(() => {
    if (!isVoiceEnabled || !connected || !gameId || isOffline || !stompClientRef.current) {
      return;
    }

    const client = stompClientRef.current;
    if (!client.connected) return;

    if (signalSubRef.current) {
      try {
        signalSubRef.current.unsubscribe();
      } catch {
        // ignore
      }
      signalSubRef.current = null;
    }

    signalSubRef.current = client.subscribe(
      `/topic/game/${gameId}/voice/${currentPlayerId}`,
      (message) => {
        try {
          handleSignal(JSON.parse(message.body) as VoiceSignalPayload);
        } catch (e) {
          console.error('[Voice] Failed to parse signal:', e);
        }
      }
    );

    const others = humanPlayerIdsRef.current.filter((id) => id !== currentPlayerId);
    others.forEach((peerId, i) => {
      setTimeout(() => {
        if (!isVoiceEnabledRef.current || !connectedRef.current) return;
        const now = Date.now();
        const prevReady = lastReadySentRef.current.get(peerId) ?? 0;
        if (now - prevReady > 500) {
          lastReadySentRef.current.set(peerId, now);
          sendSignal(peerId, { type: 'ready' });
        }
        if (currentPlayerId < peerId && !peersRef.current.has(peerId)) {
          void connectToPeer(peerId);
        }
      }, i * 120);
    });

    return () => {
      if (signalSubRef.current) {
        try {
          signalSubRef.current.unsubscribe();
        } catch {
          // ignore
        }
        signalSubRef.current = null;
      }
    };
  }, [isVoiceEnabled, connected, gameId, currentPlayerId, isOffline, stompClientRef, handleSignal, sendSignal, connectToPeer]);

  // ─── Sync Peer Connections When Players Join or Leave ─────────────────────

  useEffect(() => {
    if (!isVoiceEnabled || !connected || isOffline) return;

    const currentSet = new Set(humanPlayerIds);

    // Clean up peers who left the room
    Array.from(peersRef.current.keys()).forEach((peerId) => {
      if (!currentSet.has(peerId)) {
        cleanupPeer(peerId);
      }
    });

    // Connect to newly joined human peers
    humanPlayerIds
      .filter((id) => id !== currentPlayerId && !peersRef.current.has(id))
      .forEach((peerId, i) => {
        setTimeout(() => {
          if (!isVoiceEnabledRef.current || !connectedRef.current) return;
          const now = Date.now();
          const prevReady = lastReadySentRef.current.get(peerId) ?? 0;
          if (now - prevReady > 500) {
            lastReadySentRef.current.set(peerId, now);
            sendSignal(peerId, { type: 'ready' });
          }
          if (currentPlayerId < peerId && !peersRef.current.has(peerId)) {
            void connectToPeer(peerId);
          }
        }, i * 150);
      });
  }, [isVoiceEnabled, connected, isOffline, humanPlayerIds, currentPlayerId, cleanupPeer, sendSignal, connectToPeer]);

  // ─── Unlock WebView / Browser Autoplay on Any Touch/Click ─────────────────

  useEffect(() => {
    if (!isVoiceEnabled) return;
    const handleGesture = () => {
      unlockRemoteAudioPlayback();
    };
    window.addEventListener('pointerdown', handleGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleGesture);
    };
  }, [isVoiceEnabled, unlockRemoteAudioPlayback]);

  // ─── Auto-Join Voice Chat Only When User Previously Opted In ─────────────

  useEffect(() => {
    const isBatterySaver = localStorage.getItem('batterySaverEnabled') === 'true';
    const optedIn = localStorage.getItem('voiceAutoJoin') === 'true';
    if (isOffline || isBatterySaver || !optedIn) return;

    if (connected && gameId && !isVoiceEnabledRef.current) {
      void enableVoice(false);
    }
  }, [connected, gameId, isOffline, enableVoice]);

  // ─── Cleanup on Unmount ───────────────────────────────────────────────────

  useEffect(() => {
    return () => {
      disableVoice();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    isVoiceEnabled,
    isMuted,
    isSpeakerMuted,
    speakingStates,
    toggleMute,
    toggleVoice,
    toggleSpeakerMute,
    hasPermission,
  };
}
