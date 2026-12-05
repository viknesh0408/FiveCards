import { useState, useEffect, useRef, useCallback } from 'react';
import type { Client } from '@stomp/stompjs';

// Google's free public STUN servers — no cost, good global coverage
const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
];

const AUDIO_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  },
  video: false,
};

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
  humanPlayerIds: string[]; // all human player IDs in the room (excluding self & AI bots)
  stompClientRef: React.MutableRefObject<Client | null>;
  connected: boolean; // whether STOMP is connected
  isOffline?: boolean;
}

export function useVoiceChat({
  gameId,
  currentPlayerId,
  humanPlayerIds,
  stompClientRef,
  connected,
  isOffline = false,
}: UseVoiceChatOptions): VoiceChatState {
  const [isVoiceEnabled, setIsVoiceEnabled] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(true); // Default to muted (no mic held)
  const [isSpeakerMuted, setIsSpeakerMuted] = useState<boolean>(false);
  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  const [speakingStates, setSpeakingStates] = useState<Record<string, boolean>>({});

  const isMutedRef = useRef<boolean>(true);
  const isSpeakerMutedRef = useRef<boolean>(false);
  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);
  useEffect(() => {
    isSpeakerMutedRef.current = isSpeakerMuted;
  }, [isSpeakerMuted]);

  // Local mic stream (null when muted so OS mic indicator stays off)
  const localStreamRef = useRef<MediaStream | null>(null);

  // Per-peer WebRTC state
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const audioSendersRef = useRef<Map<string, RTCRtpSender>>(new Map());
  const audioElementsRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const pendingCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const makingOfferRef = useRef<Map<string, boolean>>(new Map());
  const ignoreOfferRef = useRef<Map<string, boolean>>(new Map());
  const fallbackTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // Single shared AudioContext for all peers (prevents hitting browser/Android WebView limit in 5-player rooms)
  const sharedAudioCtxRef = useRef<AudioContext | null>(null);
  const analyserNodesRef = useRef<Map<string, { analyser: AnalyserNode; buffer: Uint8Array<ArrayBuffer> }>>(new Map());
  const speakingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // STOMP signaling subscription ref
  const signalSubRef = useRef<any>(null);

  // ─── Helpers ──────────────────────────────────────────────────────────────

  const acquireMicStream = useCallback(async (): Promise<MediaStream> => {
    try {
      return await navigator.mediaDevices.getUserMedia(AUDIO_CONSTRAINTS);
    } catch {
      // Fallback for devices/WebViews that reject advanced audio constraints
      return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    }
  }, []);

  const sendSignal = useCallback((targetPlayerId: string, data: object) => {
    if (!stompClientRef.current || !gameId) return;
    try {
      stompClientRef.current.publish({
        destination: `/app/game/${gameId}/voice/signal`,
        body: JSON.stringify({
          ...data,
          fromPlayerId: currentPlayerId,
          targetPlayerId,
        }),
      });
    } catch (e) {
      console.warn('[Voice] Failed to publish signal:', e);
    }
  }, [stompClientRef, gameId, currentPlayerId]);

  const cleanupPeer = useCallback((peerId: string) => {
    const timer = fallbackTimersRef.current.get(peerId);
    if (timer) {
      clearTimeout(timer);
      fallbackTimersRef.current.delete(peerId);
    }

    const pc = peersRef.current.get(peerId);
    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.oniceconnectionstatechange = null;
        pc.close();
      } catch (_) {}
      peersRef.current.delete(peerId);
    }

    audioSendersRef.current.delete(peerId);
    pendingCandidatesRef.current.delete(peerId);
    makingOfferRef.current.delete(peerId);
    ignoreOfferRef.current.delete(peerId);

    const audio = audioElementsRef.current.get(peerId);
    if (audio) {
      try {
        audio.pause();
        audio.srcObject = null;
      } catch (_) {}
      audioElementsRef.current.delete(peerId);
    }

    analyserNodesRef.current.delete(peerId);
  }, []);

  const flushPendingCandidates = useCallback(async (peerId: string, pc: RTCPeerConnection) => {
    const queued = pendingCandidatesRef.current.get(peerId);
    if (!queued || queued.length === 0 || !pc.remoteDescription) return;
    pendingCandidatesRef.current.delete(peerId);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (e) {
        console.warn('[Voice] Failed to flush ICE candidate from', peerId, e);
      }
    }
  }, []);

  const getOrCreateAudioContext = useCallback((): AudioContext | null => {
    try {
      if (!sharedAudioCtxRef.current || sharedAudioCtxRef.current.state === 'closed') {
        sharedAudioCtxRef.current = new AudioContext();
      }
      if (sharedAudioCtxRef.current.state === 'suspended') {
        sharedAudioCtxRef.current.resume().catch(() => {});
      }
      return sharedAudioCtxRef.current;
    } catch (e) {
      console.warn('[Voice] AudioContext unavailable:', e);
      return null;
    }
  }, []);

  const createPeerConnection = useCallback((peerId: string): RTCPeerConnection => {
    // Clean up any stale connection for this peer first
    if (peersRef.current.has(peerId)) {
      cleanupPeer(peerId);
    }

    const pc = new RTCPeerConnection({
      iceServers: ICE_SERVERS,
      iceCandidatePoolSize: 4,
    });

    // Always establish a sendrecv audio transceiver so an RTCRtpSender exists
    // even when starting muted — unmuting then hot-swaps the track via replaceTrack()
    // without needing SDP renegotiation.
    const localTrack = localStreamRef.current?.getAudioTracks()[0] ?? null;
    if (localTrack && localStreamRef.current) {
      const sender = pc.addTrack(localTrack, localStreamRef.current);
      audioSendersRef.current.set(peerId, sender);
    } else {
      const transceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
      audioSendersRef.current.set(peerId, transceiver.sender);
    }

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        sendSignal(peerId, {
          type: 'ice-candidate',
          candidate: event.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (event) => {
      const remoteStream = event.streams[0] || new MediaStream([event.track]);
      let audio = audioElementsRef.current.get(peerId);
      if (!audio) {
        audio = document.createElement('audio');
        audio.autoplay = true;
        (audio as any).playsInline = true;
        audioElementsRef.current.set(peerId, audio);
      }
      audio.srcObject = remoteStream;
      audio.muted = isSpeakerMutedRef.current;
      audio.play().catch((err) => {
        console.warn('[Voice] Audio autoplay deferred for', peerId, err);
      });

      const ctx = getOrCreateAudioContext();
      if (ctx) {
        try {
          const source = ctx.createMediaStreamSource(remoteStream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          const buffer = new Uint8Array(analyser.frequencyBinCount) as Uint8Array<ArrayBuffer>;
          analyserNodesRef.current.set(peerId, { analyser, buffer });
        } catch (e) {
          console.warn('[Voice] Could not create analyser for', peerId, e);
        }
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        console.warn('[Voice] ICE failed for', peerId, '— attempting ICE restart');
        try {
          pc.restartIce();
        } catch (_) {}
      }
    };

    peersRef.current.set(peerId, pc);
    return pc;
  }, [cleanupPeer, sendSignal, getOrCreateAudioContext]);

  // ─── Initiate connection (works whether muted or unmuted) ─────────────────

  const connectToPeer = useCallback(async (peerId: string) => {
    if (peersRef.current.has(peerId)) return;

    const pc = createPeerConnection(peerId);
    makingOfferRef.current.set(peerId, true);

    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
      if (pc.signalingState !== 'stable') return;
      await pc.setLocalDescription(offer);
      sendSignal(peerId, { type: 'offer', sdp: pc.localDescription });
    } catch (e) {
      console.error('[Voice] Failed to create offer for', peerId, e);
    } finally {
      makingOfferRef.current.set(peerId, false);
    }
  }, [createPeerConnection, sendSignal]);

  // ─── Handle incoming signaling messages (Polite Peer + ICE buffering) ──────

  const handleSignal = useCallback(async (payload: any) => {
    const { type, fromPlayerId, sdp, candidate } = payload;
    if (!fromPlayerId || fromPlayerId === currentPlayerId) return;

    // Cancel any fallback timer since the peer is actively signaling us
    const pendingTimer = fallbackTimersRef.current.get(fromPlayerId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      fallbackTimersRef.current.delete(fromPlayerId);
    }

    let pc = peersRef.current.get(fromPlayerId);
    const polite = currentPlayerId < fromPlayerId;

    if (type === 'offer') {
      if (!pc) {
        pc = createPeerConnection(fromPlayerId);
      }

      const makingOffer = makingOfferRef.current.get(fromPlayerId) ?? false;
      const offerCollision = makingOffer || pc.signalingState !== 'stable';
      const ignoreOffer = !polite && offerCollision;
      ignoreOfferRef.current.set(fromPlayerId, ignoreOffer);

      if (ignoreOffer) {
        return;
      }

      try {
        if (offerCollision) {
          await pc.setLocalDescription({ type: 'rollback' });
        }
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await flushPendingCandidates(fromPlayerId, pc);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal(fromPlayerId, { type: 'answer', sdp: pc.localDescription });
      } catch (e) {
        console.error('[Voice] Failed to handle offer from', fromPlayerId, e);
      }
    } else if (type === 'answer') {
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        await flushPendingCandidates(fromPlayerId, pc);
      } catch (e) {
        console.error('[Voice] Failed to handle answer from', fromPlayerId, e);
      }
    } else if (type === 'ice-candidate') {
      if (!candidate) return;
      if (!pc || !pc.remoteDescription) {
        // Buffer candidate until peer connection and remoteDescription are ready
        if (!ignoreOfferRef.current.get(fromPlayerId)) {
          const list = pendingCandidatesRef.current.get(fromPlayerId) ?? [];
          list.push(candidate);
          pendingCandidatesRef.current.set(fromPlayerId, list);
        }
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (e) {
        if (!ignoreOfferRef.current.get(fromPlayerId)) {
          console.warn('[Voice] Failed to add ICE candidate from', fromPlayerId, e);
        }
      }
    }
  }, [currentPlayerId, createPeerConnection, flushPendingCandidates, sendSignal]);

  // ─── Speaking detection loop ──────────────────────────────────────────────

  const startSpeakingDetection = useCallback(() => {
    if (speakingIntervalRef.current) return;
    speakingIntervalRef.current = setInterval(() => {
      const updates: Record<string, boolean> = {};
      analyserNodesRef.current.forEach(({ analyser, buffer }, peerId) => {
        analyser.getByteFrequencyData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) sum += buffer[i];
        const avg = sum / buffer.length;
        updates[peerId] = avg > 8;
      });
      setSpeakingStates((prev) => {
        const prevKeys = Object.keys(prev);
        const nextKeys = Object.keys(updates);
        const changed =
          prevKeys.length !== nextKeys.length ||
          nextKeys.some((k) => prev[k] !== updates[k]);
        return changed ? updates : prev;
      });
    }, 250);
  }, []);

  const stopSpeakingDetection = useCallback(() => {
    if (speakingIntervalRef.current) {
      clearInterval(speakingIntervalRef.current);
      speakingIntervalRef.current = null;
    }
    setSpeakingStates({});
  }, []);

  // ─── Tear down all peer connections ───────────────────────────────────────

  const closePeers = useCallback(() => {
    Array.from(peersRef.current.keys()).forEach((peerId) => cleanupPeer(peerId));
    fallbackTimersRef.current.forEach((t) => clearTimeout(t));
    fallbackTimersRef.current.clear();
    stopSpeakingDetection();
    if (sharedAudioCtxRef.current && sharedAudioCtxRef.current.state !== 'closed') {
      sharedAudioCtxRef.current.close().catch(() => {});
      sharedAudioCtxRef.current = null;
    }
  }, [cleanupPeer, stopSpeakingDetection]);

  const stopLocalStream = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
  }, []);

  // ─── Schedule mesh connection to a peer without offer glare ───────────────

  const schedulePeerConnection = useCallback((peerId: string, delayMs: number) => {
    if (peersRef.current.has(peerId)) return;
    if (currentPlayerId < peerId) {
      // Deterministic initiator: lower ID sends the offer immediately (staggered)
      setTimeout(() => {
        if (!peersRef.current.has(peerId)) {
          connectToPeer(peerId);
        }
      }, delayMs);
    } else if (!fallbackTimersRef.current.has(peerId)) {
      // Higher ID waits briefly for the lower ID's offer; if none arrives (e.g. peer
      // enabled voice later), it initiates as a fallback so no player is stranded.
      const timer = setTimeout(() => {
        fallbackTimersRef.current.delete(peerId);
        if (!peersRef.current.has(peerId)) {
          connectToPeer(peerId);
        }
      }, 2200 + delayMs);
      fallbackTimersRef.current.set(peerId, timer);
    }
  }, [currentPlayerId, connectToPeer]);

  // ─── Enable voice ─────────────────────────────────────────────────────────

  const enableVoice = useCallback(async () => {
    if (!gameId || !connected) return;

    const startingMuted = isMutedRef.current;

    if (!startingMuted && !localStreamRef.current) {
      try {
        const stream = await acquireMicStream();
        localStreamRef.current = stream;
        setHasPermission(true);
      } catch (e: any) {
        if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
          setHasPermission(false);
          console.warn('[Voice] Microphone permission denied');
        } else {
          console.error('[Voice] getUserMedia error:', e);
        }
        return;
      }
    }

    setIsVoiceEnabled(true);

    // Subscribe to our private signaling topic
    if (stompClientRef.current && !signalSubRef.current) {
      signalSubRef.current = stompClientRef.current.subscribe(
        `/topic/game/${gameId}/voice/${currentPlayerId}`,
        (message) => {
          try {
            handleSignal(JSON.parse(message.body));
          } catch (e) {
            console.error('[Voice] Failed to parse signal', e);
          }
        }
      );
    }

    startSpeakingDetection();

    // Connect to all other human players (works even when starting muted!)
    humanPlayerIds
      .filter((id) => id !== currentPlayerId)
      .forEach((peerId, i) => {
        schedulePeerConnection(peerId, i * 150);
      });
  }, [gameId, connected, stompClientRef, currentPlayerId, humanPlayerIds, acquireMicStream, handleSignal, startSpeakingDetection, schedulePeerConnection]);

  // ─── Disable voice ────────────────────────────────────────────────────────

  const disableVoice = useCallback(() => {
    closePeers();
    stopLocalStream();
    if (signalSubRef.current) {
      try { signalSubRef.current.unsubscribe(); } catch (_) {}
      signalSubRef.current = null;
    }
    setIsVoiceEnabled(false);
  }, [closePeers, stopLocalStream]);

  // ─── Public controls ──────────────────────────────────────────────────────

  const toggleVoice = useCallback(() => {
    if (isVoiceEnabled) {
      disableVoice();
    } else {
      enableVoice();
    }
  }, [isVoiceEnabled, enableVoice, disableVoice]);

  // Mute physically releases the OS mic hardware and clears senders with null;
  // unmute re-acquires the mic and hot-swaps senders across all active peers.
  const toggleMute = useCallback(async () => {
    const nextMuted = !isMutedRef.current;

    if (nextMuted) {
      const clearPromises: Promise<void>[] = [];
      audioSendersRef.current.forEach((sender) => {
        clearPromises.push(sender.replaceTrack(null).catch(() => {}));
      });
      await Promise.all(clearPromises);

      stopLocalStream();
      setIsMuted(true);
    } else {
      try {
        const newStream = await acquireMicStream();
        localStreamRef.current = newStream;
        setHasPermission(true);

        const newTrack = newStream.getAudioTracks()[0];
        if (!newTrack) {
          setIsMuted(true);
          return;
        }

        const replacePromises: Promise<void>[] = [];
        peersRef.current.forEach((pc, peerId) => {
          const sender =
            audioSendersRef.current.get(peerId) ??
            pc.getTransceivers().find((t) => t.receiver.track?.kind === 'audio')?.sender ??
            pc.getSenders()[0];

          if (sender) {
            audioSendersRef.current.set(peerId, sender);
            replacePromises.push(
              sender.replaceTrack(newTrack).catch((e) => {
                console.warn('[Voice] replaceTrack failed for', peerId, e);
              })
            );
          } else {
            const addedSender = pc.addTrack(newTrack, newStream);
            audioSendersRef.current.set(peerId, addedSender);
          }
        });

        await Promise.all(replacePromises);
        setIsMuted(false);
      } catch (e: any) {
        console.error('[Voice] Failed to re-acquire mic on unmute:', e);
        if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
          setHasPermission(false);
        }
        setIsMuted(true);
      }
    }
  }, [acquireMicStream, stopLocalStream]);

  const toggleSpeakerMute = useCallback(() => {
    setIsSpeakerMuted((prev) => {
      const nextMuted = !prev;
      audioElementsRef.current.forEach((audio) => {
        audio.muted = nextMuted;
      });
      return nextMuted;
    });
  }, []);

  // ─── Sync peer mesh when players join or leave ────────────────────────────

  useEffect(() => {
    if (!isVoiceEnabled) return;

    const activePeerSet = new Set(humanPlayerIds.filter((id) => id !== currentPlayerId));

    // Clean up peers that left the room
    Array.from(peersRef.current.keys()).forEach((existingId) => {
      if (!activePeerSet.has(existingId)) {
        cleanupPeer(existingId);
      }
    });

    // Connect to newly joined human players (even if we are currently muted)
    let delayIndex = 0;
    activePeerSet.forEach((peerId) => {
      if (!peersRef.current.has(peerId)) {
        schedulePeerConnection(peerId, delayIndex * 150);
        delayIndex++;
      }
    });
  }, [isVoiceEnabled, humanPlayerIds, currentPlayerId, cleanupPeer, schedulePeerConnection]);

  // ─── Auto-join voice chat when match starts / connects ────────────────────

  useEffect(() => {
    const isBatterySaver = localStorage.getItem('batterySaverEnabled') === 'true';
    if (isOffline) {
      return;
    }
    if (isBatterySaver) {
      return;
    }
    if (connected && gameId && !isVoiceEnabled) {
      enableVoice();
    }
  }, [connected, gameId, enableVoice, isVoiceEnabled, isOffline]);

  // ─── Cleanup on unmount ───────────────────────────────────────────────────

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
