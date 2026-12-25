package com.game.tickgame.service;

import com.game.tickgame.model.AiLevel;
import com.game.tickgame.model.Game;
import com.game.tickgame.model.Player;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Manages the global matchmaking queue.
 * <p>
 * Players who call {@link #enqueue} are added to a shared queue.
 * A game starts immediately when 4 humans are queued, or after a 15-second
 * countdown (whichever comes first) — remaining slots are filled with AI bots.
 * When a match is formed, each human player receives a WebSocket push on
 * {@code /topic/matchmaking/{playerId}} with payload {@code { "type": "MATCH_FOUND", "gameId": "..." }},
 * and {@link #getStatusSnapshot} also exposes {@code matchedGameId} as a REST fallback.
 * </p>
 */
@Service
public class MatchmakingService {

    /** Maximum humans per matchmade game. */
    public static final int MAX_PLAYERS = 4;

    /** Seconds to wait for humans before filling with bots. */
    private static final long BOT_FILL_DELAY_SEC = 15;

    /** Retention window for REST matchedGameId fallback lookup. */
    private static final long MATCH_RESULT_TTL_MS = 120_000L;

    @Autowired
    private SimpMessagingTemplate messagingTemplate;

    @Autowired(required = false)
    private ApplicationEventPublisher eventPublisher;

    public record MatchCreatedEvent(String gameId) {}

    @Autowired
    private GameEngine gameEngine;

    @Autowired
    private GamePersistenceService gamePersistenceService;

    // Waiting queue & recent match lookup for missed WS push fallback
    private final ConcurrentLinkedDeque<QueueEntry> queue = new ConcurrentLinkedDeque<>();
    private final ConcurrentHashMap<String, MatchedEntry> recentMatches = new ConcurrentHashMap<>();

    // Scheduler for bot-fill countdown
    private final ScheduledExecutorService scheduler = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "matchmaking-scheduler");
        t.setDaemon(true);
        return t;
    });

    // Reference to the current countdown task and deadline
    private final AtomicReference<ScheduledFuture<?>> countdownTask = new AtomicReference<>(null);
    private volatile long countdownEndsAtMs = 0L;

    // Lock to synchronise queue mutations + match creation
    private final Object lock = new Object();

    // ── Public API ───────────────────────────────────────────────────────────

    /**
     * Adds a player to the matchmaking queue and triggers match logic.
     *
     * @return current queue size after adding
     */
    public int enqueue(String playerId, String name, String avatar, String avatarPic) {
        return enqueueAndSnapshot(playerId, name, avatar, avatarPic).queueSize();
    }

    /**
     * Adds a player to the matchmaking queue and returns full queue/match snapshot.
     */
    public MatchmakingSnapshot enqueueAndSnapshot(String playerId, String name, String avatar, String avatarPic) {
        synchronized (lock) {
            pruneStaleEntries();
            recentMatches.remove(playerId);

            // Prevent duplicate entries; refresh profile if re-joining
            queue.removeIf(e -> e.playerId.equals(playerId));
            queue.addLast(new QueueEntry(playerId, name, avatar, avatarPic));
            System.out.println("[MATCHMAKING] Enqueued: " + name + " (" + playerId + "). Queue size: " + queue.size());

            int size = queue.size();
            String createdGameId = null;

            if (size >= MAX_PLAYERS) {
                cancelCountdown();
                createdGameId = createMatch();
            } else if (countdownTask.get() == null) {
                // Start 15s timer only when first player starts the lobby so countdown never jumps backwards
                startCountdown();
            }

            return buildSnapshotLocked(playerId, createdGameId);
        }
    }

    /**
     * Removes a player from the queue (e.g., they cancelled search).
     */
    public void dequeue(String playerId) {
        synchronized (lock) {
            boolean removed = queue.removeIf(e -> e.playerId.equals(playerId));
            if (removed) {
                System.out.println("[MATCHMAKING] Dequeued (cancel): " + playerId + ". Queue size: " + queue.size());
            }
            if (queue.isEmpty()) {
                cancelCountdown();
            }
        }
    }

    /**
     * Returns the current number of players waiting in the queue.
     */
    public int getQueueSize() {
        return queue.size();
    }

    /**
     * Returns the queue position of a given player (1-based), or -1 if not queued.
     */
    public int getQueuePosition(String playerId) {
        int pos = 0;
        for (QueueEntry e : queue) {
            pos++;
            if (e.playerId.equals(playerId)) return pos;
        }
        return -1;
    }

    /**
     * Returns a synchronized snapshot of queue state + matched game fallback for REST polling.
     */
    public MatchmakingSnapshot getStatusSnapshot(String playerId) {
        synchronized (lock) {
            pruneStaleEntries();
            MatchedEntry matched = recentMatches.get(playerId);
            String matchedGameId = matched != null ? matched.gameId : null;
            return buildSnapshotLocked(playerId, matchedGameId);
        }
    }

    // ── Internal ─────────────────────────────────────────────────────────────

    private void pruneStaleEntries() {
        long now = System.currentTimeMillis();
        long queueCutoff = now - 180_000L;
        queue.removeIf(e -> e.enqueuedAt < queueCutoff);
        long matchCutoff = now - MATCH_RESULT_TTL_MS;
        recentMatches.entrySet().removeIf(entry -> entry.getValue().matchedAtMs < matchCutoff);
        if (queue.isEmpty()) {
            cancelCountdown();
        }
    }

    private MatchmakingSnapshot buildSnapshotLocked(String playerId, String matchedGameId) {
        int pos = 0;
        int playerPos = -1;
        List<Map<String, String>> queuedPlayers = new ArrayList<>();
        for (QueueEntry e : queue) {
            pos++;
            if (e.playerId.equals(playerId)) {
                playerPos = pos;
            }
            Map<String, String> info = new HashMap<>();
            info.put("playerId", e.playerId);
            info.put("name", e.name);
            info.put("avatarPic", e.avatarPic);
            queuedPlayers.add(info);
        }

        boolean inQueue = playerPos > 0;
        int remainingSec = 0;
        if (countdownEndsAtMs > 0L) {
            long diff = countdownEndsAtMs - System.currentTimeMillis();
            remainingSec = diff > 0 ? (int) Math.ceil(diff / 1000.0) : 0;
        }

        return new MatchmakingSnapshot(
                inQueue,
                Math.max(0, playerPos),
                queue.size(),
                MAX_PLAYERS,
                remainingSec,
                queuedPlayers,
                inQueue ? null : matchedGameId
        );
    }

    private void startCountdown() {
        cancelCountdown();
        countdownEndsAtMs = System.currentTimeMillis() + BOT_FILL_DELAY_SEC * 1000L;
        ScheduledFuture<?> task = scheduler.schedule(() -> {
            synchronized (lock) {
                countdownTask.set(null);
                countdownEndsAtMs = 0L;
                if (!queue.isEmpty()) {
                    System.out.println("[MATCHMAKING] Bot-fill countdown expired. Creating match with " + queue.size() + " human(s) + bots.");
                    createMatch();
                }
            }
        }, BOT_FILL_DELAY_SEC, TimeUnit.SECONDS);
        countdownTask.set(task);
    }

    private void cancelCountdown() {
        countdownEndsAtMs = 0L;
        ScheduledFuture<?> existing = countdownTask.getAndSet(null);
        if (existing != null) {
            existing.cancel(false);
        }
    }

    /**
     * Drains up to MAX_PLAYERS entries from the queue, creates a game, fills
     * remaining slots with AI bots, persists it, and notifies each human.
     */
    private String createMatch() {
        List<QueueEntry> participants = new ArrayList<>();
        while (!queue.isEmpty() && participants.size() < MAX_PLAYERS) {
            participants.add(queue.pollFirst());
        }

        if (participants.isEmpty()) return null;

        // If additional humans remain queued beyond 4, start a new countdown for them
        if (!queue.isEmpty()) {
            startCountdown();
        }

        String gameId = UUID.randomUUID().toString().substring(0, 6).toUpperCase();
        Game game = gameEngine.createGame(gameId, 10);
        game.setMultiplayer(true);
        game.setGameMode("MATCHMAKING");

        for (QueueEntry entry : participants) {
            try {
                Player p = gameEngine.addPlayer(gameId, entry.playerId, entry.name, false, null, entry.avatar, entry.avatarPic);
                if (p != null) {
                    p.setReady(true);
                }
            } catch (Exception ex) {
                System.err.println("[MATCHMAKING] Failed to add player " + entry.playerId + ": " + ex.getMessage());
            }
        }

        int botsNeeded = MAX_PLAYERS - participants.size();
        String[] botNames = { "Arun", "Priya", "Ravi", "Maya" };
        for (int i = 0; i < botsNeeded; i++) {
            String botId = "BOT_" + UUID.randomUUID().toString().substring(0, 5).toUpperCase();
            String botName = botNames[i % botNames.length];
            try {
                gameEngine.addPlayer(gameId, botId, botName, true, AiLevel.MEDIUM, "none", "none");
            } catch (Exception ex) {
                System.err.println("[MATCHMAKING] Failed to add bot: " + ex.getMessage());
            }
        }

        if (game.getPlayers().size() >= 2) {
            gameEngine.startNewGame(gameId);
        }

        gamePersistenceService.saveGame(game);

        if (eventPublisher != null) {
            eventPublisher.publishEvent(new MatchCreatedEvent(gameId));
        }

        System.out.println("[MATCHMAKING] Match created: " + gameId + " | " + participants.size() + " human(s) + " + botsNeeded + " bot(s)");

        long now = System.currentTimeMillis();
        for (QueueEntry entry : participants) {
            recentMatches.put(entry.playerId, new MatchedEntry(gameId, now));
            Map<String, String> payload = new HashMap<>();
            payload.put("type", "MATCH_FOUND");
            payload.put("gameId", gameId);
            messagingTemplate.convertAndSend("/topic/matchmaking/" + entry.playerId, (Object) payload);
            System.out.println("[MATCHMAKING] Notified player: " + entry.playerId + " → game " + gameId);
        }

        return gameId;
    }

    // ── Inner ─────────────────────────────────────────────────────────────────

    public record MatchmakingSnapshot(
            boolean inQueue,
            int position,
            int queueSize,
            int maxPlayers,
            int remainingSec,
            List<Map<String, String>> players,
            String matchedGameId
    ) {}

    private static class QueueEntry {
        final String playerId;
        final String name;
        final String avatar;
        final String avatarPic;
        final long enqueuedAt;

        QueueEntry(String playerId, String name, String avatar, String avatarPic) {
            this.playerId = playerId;
            this.name = name;
            this.avatar = avatar != null ? avatar : "none";
            this.avatarPic = avatarPic != null ? avatarPic : "none";
            this.enqueuedAt = System.currentTimeMillis();
        }
    }

    private static class MatchedEntry {
        final String gameId;
        final long matchedAtMs;

        MatchedEntry(String gameId, long matchedAtMs) {
            this.gameId = gameId;
            this.matchedAtMs = matchedAtMs;
        }
    }

    @PreDestroy
    public void shutdown() {
        scheduler.shutdownNow();
    }
}
