package com.game.tickgame.controller;

import com.game.tickgame.dto.GameAction;
import com.game.tickgame.dto.SanitizedGame;
import com.game.tickgame.model.*;
import com.game.tickgame.service.AiEngine;
import com.game.tickgame.service.GameEngine;
import com.game.tickgame.service.GamePersistenceService;
import com.game.tickgame.service.MatchmakingService;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.messaging.handler.annotation.DestinationVariable;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Controller;
import org.springframework.messaging.simp.SimpMessageHeaderAccessor;
import org.springframework.web.socket.messaging.SessionDisconnectEvent;
import org.springframework.context.event.EventListener;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.*;
import java.util.regex.Pattern;


@Controller
public class GameWebSocketController {

    private static final Set<String> ALLOWED_REACTIONS = Set.of("😂", "😡", "😲", "👏", "🔥", "🎉");
    private static final Pattern PROFANITY_PATTERN = Pattern.compile(
            "(?i)\\b(fuck\\w*|shit\\w*|bitch\\w*|asshole\\w*|bastard\\w*|dick\\w*|cunt\\w*|slut\\w*|whore\\w*|nigg\\w*|fagg\\w*)\\b"
    );

    @Autowired
    private SimpMessagingTemplate messagingTemplate;

    @Autowired
    private GameEngine gameEngine;

    @Autowired
    private AiEngine aiEngine;

    @Autowired
    private GamePersistenceService gamePersistenceService;

    // Executor for handling AI turns asynchronously with realistic pacing delays
    private final ScheduledExecutorService aiExecutor = Executors.newScheduledThreadPool(4);
    
    // Set to track active AI loops to avoid concurrent AI threads for the same game
    private final Set<String> activeAiGames = ConcurrentHashMap.newKeySet();

    // Map to track active human turn timers
    private final ConcurrentHashMap<String, ScheduledFuture<?>> activeTurnTimers = new ConcurrentHashMap<>();

    // Scoped keys: "{gameId}:{playerId}" so a player leaving one room cannot disrupt another
    private final Set<String> connectedPlayers = ConcurrentHashMap.newKeySet();
    private final ConcurrentHashMap<String, String> activePlayerSessions = new ConcurrentHashMap<>();

    @PostConstruct
    public void init() {
        gameEngine.setOnGameRemoved(this::cleanupGameResources);
    }

    @EventListener
    public void onMatchCreated(MatchmakingService.MatchCreatedEvent event) {
        if (event == null || event.gameId() == null) return;
        Game game = gameEngine.getGame(event.gameId());
        if (game == null) return;
        synchronized (game) {
            Round r = game.getCurrentRound();
            if (r != null && !r.isRoundEnded() && game.getPlayers() != null && !game.getPlayers().isEmpty()) {
                Player starter = game.getPlayers().get(r.getCurrentPlayerIndex());
                if (starter != null) {
                    if (starter.isAi()) {
                        triggerAiTurnIfNecessary(event.gameId());
                    } else {
                        startTurnTimer(event.gameId(), starter.getId(), "DISCARD");
                    }
                }
            }
        }
    }

    private String connectionKey(String gameId, String playerId) {
        return gameId + ":" + playerId;
    }

    private void cleanupGameResources(String gameId) {
        if (gameId == null) return;
        cancelTurnTimer(gameId);
        activeAiGames.remove(gameId);
        String prefix = gameId + ":";
        connectedPlayers.removeIf(k -> k.startsWith(prefix));
        activePlayerSessions.keySet().removeIf(k -> k.startsWith(prefix));
    }

    private String maskProfanity(String input) {
        return PROFANITY_PATTERN.matcher(input).replaceAll(m -> "*".repeat(m.group().length()));
    }

    @MessageMapping("/game/{gameId}/action")
    public void handleGameAction(@DestinationVariable String gameId, GameAction action, SimpMessageHeaderAccessor headerAccessor) {
        if (gameId == null || action == null || action.getPlayerId() == null || action.getPlayerId().isBlank() || action.getType() == null) {
            return;
        }

        String type = action.getType();
        String playerId = action.getPlayerId();

        Game game = gameEngine.getGame(gameId);
        if (game == null) {
            game = gamePersistenceService.loadGame(gameId);
            if (game == null) {
                messagingTemplate.convertAndSend("/topic/game/" + gameId + "/player/" + playerId,
                        (Object) Collections.singletonMap("error", "ROOM_NOT_FOUND"));
                return;
            }
        }

        synchronized (game) {
            Player activePlayerUser = game.getPlayerById(playerId);
            boolean isPlayer = activePlayerUser != null;
            boolean isSpectator = game.getSpectators() != null && game.getSpectators().stream().anyMatch(s -> playerId.equals(s.getId()));

            if (!isPlayer && !isSpectator) {
                if ("REJOIN".equals(type)) {
                    messagingTemplate.convertAndSend("/topic/game/" + gameId + "/player/" + playerId,
                            (Object) Map.of("kicked", true, "error", "You were removed from the match due to inactivity."));
                } else if (!"LEAVE".equals(type)) {
                    messagingTemplate.convertAndSend("/topic/game/" + gameId + "/player/" + playerId,
                            (Object) Collections.singletonMap("error", "Spectators or non-participants cannot perform game actions."));
                }
                return;
            }

            if (headerAccessor.getSessionAttributes() != null) {
                headerAccessor.getSessionAttributes().put("gameId", gameId);
                headerAccessor.getSessionAttributes().put("playerId", playerId);
            }

            String connKey = connectionKey(gameId, playerId);
            connectedPlayers.add(connKey);
            if (game.getDisconnectedPlayerIds() != null) {
                game.getDisconnectedPlayerIds().remove(playerId);
            }
            String sessionId = headerAccessor.getSessionId();
            if (sessionId != null) {
                activePlayerSessions.put(connKey, sessionId);
            }

            if (!isPlayer && !"REJOIN".equals(type) && !"LEAVE".equals(type)) {
                messagingTemplate.convertAndSend("/topic/game/" + gameId + "/player/" + playerId,
                        (Object) Collections.singletonMap("error", "Spectators cannot perform game actions."));
                return;
            }

            // Reset timeout count on manual gameplay action
            if (activePlayerUser != null && !"REJOIN".equals(type) && !"LEAVE".equals(type)) {
                activePlayerUser.setTimeoutCount(0);
            }

            try {
                switch (type) {
                    case "READY":
                        Player player = game.getPlayerById(playerId);
                        if (player != null) {
                            if (game.getStatus() == GameStatus.WAITING_FOR_PLAYERS || game.getStatus() == GameStatus.ROUND_OVER) {
                                player.setReady(!player.isReady());
                            } else {
                                player.setReady(true);
                            }

                            boolean allReady = game.getPlayers().stream().allMatch(Player::isReady);
                            if (allReady && game.getPlayers().size() >= 2) {
                                if (game.getStatus() == GameStatus.WAITING_FOR_PLAYERS) {
                                    gameEngine.startNewGame(gameId);
                                } else if (game.getStatus() == GameStatus.ROUND_OVER) {
                                    if (game.getCurrentRoundNumber() >= game.getMaxRounds()) {
                                        gameEngine.endGame(gameId);
                                    } else {
                                        gameEngine.startNextRound(gameId);
                                    }
                                }

                                Round r = game.getCurrentRound();
                                if (game.getStatus() == GameStatus.IN_PROGRESS && r != null && !r.isRoundEnded()) {
                                    Player startingPlayer = game.getPlayers().get(r.getCurrentPlayerIndex());
                                    startTurnTimer(gameId, startingPlayer.getId(), "DISCARD");
                                } else {
                                    cancelTurnTimer(gameId);
                                }
                            }
                        }
                        break;

                    case "DRAW":
                        gameEngine.drawCard(gameId, playerId, action.isFromDiscard());
                        autoEndTurnIfComplete(game, playerId);
                        Round rDraw = game.getCurrentRound();
                        if (rDraw != null && !rDraw.isRoundEnded()) {
                            Player nextPlayer = game.getPlayers().get(rDraw.getCurrentPlayerIndex());
                            startTurnTimer(gameId, nextPlayer.getId(), "DISCARD");
                        } else {
                            cancelTurnTimer(gameId);
                        }
                        break;

                    case "DISCARD":
                        gameEngine.discardCard(gameId, playerId, action.getCard());
                        autoEndTurnIfComplete(game, playerId);
                        handlePostDiscardTimer(game, gameId, playerId);
                        break;

                    case "DISCARD_MULTI":
                        gameEngine.discardMultipleCards(gameId, playerId, action.getCards());
                        autoEndTurnIfComplete(game, playerId);
                        handlePostDiscardTimer(game, gameId, playerId);
                        break;

                    case "TICK":
                        gameEngine.declareTick(gameId, playerId);
                        cancelTurnTimer(gameId);
                        break;

                    case "END_TURN":
                        gameEngine.endTurn(gameId, playerId);
                        Round rEnd = game.getCurrentRound();
                        if (rEnd != null && !rEnd.isRoundEnded()) {
                            Player nextPlayer = game.getPlayers().get(rEnd.getCurrentPlayerIndex());
                            startTurnTimer(gameId, nextPlayer.getId(), "DISCARD");
                        } else {
                            cancelTurnTimer(gameId);
                        }
                        break;

                    case "REJOIN":
                        Round rRejoin = game.getCurrentRound();
                        if (rRejoin != null && !rRejoin.isRoundEnded() && game.getStatus() == GameStatus.IN_PROGRESS) {
                            Player activeP = game.getPlayers().get(rRejoin.getCurrentPlayerIndex());
                            if (activeP != null && !activeP.isAi() && !activeTurnTimers.containsKey(gameId)) {
                                String phase = rRejoin.isHasDiscardedThisTurn() ? "DRAW" : "DISCARD";
                                startTurnTimer(gameId, activeP.getId(), phase);
                            }
                        }
                        break;

                    case "START":
                        if (game.isMultiplayer() && game.getHostId() != null && !playerId.equals(game.getHostId())) {
                            throw new IllegalStateException("Only the host can start the game.");
                        }
                        gameEngine.startNewGame(gameId);
                        Round rStart = game.getCurrentRound();
                        if (rStart != null && !rStart.isRoundEnded()) {
                            Player startingPlayer = game.getPlayers().get(rStart.getCurrentPlayerIndex());
                            startTurnTimer(gameId, startingPlayer.getId(), "DISCARD");
                        }
                        break;

                    case "START_NEXT_ROUND":
                        if (playerId.equals(game.getHostId()) && game.getStatus() == GameStatus.ROUND_OVER) {
                            if (game.getCurrentRoundNumber() >= game.getMaxRounds()) {
                                gameEngine.endGame(gameId);
                                cancelTurnTimer(gameId);
                            } else {
                                gameEngine.startNextRound(gameId);
                                Round rNext = game.getCurrentRound();
                                if (rNext != null && !rNext.isRoundEnded()) {
                                    Player startingPlayer = game.getPlayers().get(rNext.getCurrentPlayerIndex());
                                    startTurnTimer(gameId, startingPlayer.getId(), "DISCARD");
                                }
                            }
                        }
                        break;

                    case "END_GAME":
                        boolean isFinalRoundOver = game.getStatus() == GameStatus.ROUND_OVER && game.getCurrentRoundNumber() >= game.getMaxRounds();
                        if (game.isMultiplayer() && !isFinalRoundOver && game.getHostId() != null && !playerId.equals(game.getHostId())) {
                            throw new IllegalStateException("Only the host can end the game.");
                        }
                        gameEngine.endGame(gameId);
                        cancelTurnTimer(gameId);
                        activeAiGames.remove(gameId);
                        break;

                    case "LEAVE":
                        if (isPlayer) {
                            handlePlayerLeave(gameId, playerId);
                        } else {
                            gameEngine.removeSpectator(gameId, playerId);
                        }
                        if (gameEngine.getGame(gameId) == null) {
                            return;
                        }
                        break;
                }

                broadcastGameState(game);
                triggerAiTurnIfNecessary(gameId);

            } catch (Exception e) {
                // Send private error to the sender
                messagingTemplate.convertAndSend("/topic/game/" + gameId + "/player/" + playerId, 
                        (Object) Collections.singletonMap("error", e.getMessage()));
            }
        }
    }

    @MessageMapping("/game/{gameId}/reaction")
    public void handleReaction(@DestinationVariable String gameId, Map<String, String> payload) {
        if (payload == null || gameId == null) return;
        String senderId = payload.get("playerId");
        String emoji = payload.get("emoji");
        if (senderId == null || emoji == null || !ALLOWED_REACTIONS.contains(emoji)) return;
        Game game = gameEngine.getGame(gameId);
        if (game == null || game.getPlayerById(senderId) == null) return;
        messagingTemplate.convertAndSend("/topic/game/" + gameId + "/reactions", (Object) Map.of("playerId", senderId, "emoji", emoji));
    }

    @MessageMapping("/game/{gameId}/chat")
    public void handleChat(@DestinationVariable String gameId, Map<String, Object> payload) {
        if (payload == null || gameId == null) return;
        Object rawPlayerId = payload.get("playerId");
        Object rawMsg = payload.get("message");
        if (rawMsg == null || rawPlayerId == null) return;
        String senderId = rawPlayerId.toString();
        Game game = gameEngine.getGame(gameId);
        if (game == null) return;

        Player player = game.getPlayerById(senderId);
        boolean isSpectator = game.getSpectators() != null && game.getSpectators().stream().anyMatch(s -> senderId.equals(s.getId()));
        if (player == null && !isSpectator) return;

        String text = rawMsg.toString().replaceAll("[\\p{Cntrl}&&[^\r\n\t]]", "").trim();
        if (text.isEmpty()) return;
        if (text.length() > 200) {
            text = text.substring(0, 200);
        }
        text = maskProfanity(text);

        String displayName = player != null ? player.getName() : payload.getOrDefault("playerName", "Spectator").toString();
        Map<String, Object> sanitized = new java.util.HashMap<>();
        sanitized.put("id", payload.getOrDefault("id", java.util.UUID.randomUUID().toString()));
        sanitized.put("playerId", senderId);
        sanitized.put("playerName", displayName);
        sanitized.put("message", text);
        sanitized.put("timestamp", System.currentTimeMillis());
        messagingTemplate.convertAndSend("/topic/game/" + gameId + "/chat", (Object) sanitized);
    }

    private void broadcastGameState(Game game) {
        // Save state to database for persistence
        gamePersistenceService.saveGame(game);

        // Broadcast public state (hands hidden unless round is over)
        messagingTemplate.convertAndSend("/topic/game/" + game.getGameId() + "/state", 
                SanitizedGame.fromGame(game, null));

        // Send customized private state to each player
        for (Player p : game.getPlayers()) {
            if (!p.isAi()) {
                messagingTemplate.convertAndSend("/topic/game/" + game.getGameId() + "/player/" + p.getId(), 
                        SanitizedGame.fromGame(game, p.getId()));
            }
        }

        // Send customized private state to each spectator (hands revealed)
        if (game.getSpectators() != null) {
            for (Spectator s : game.getSpectators()) {
                messagingTemplate.convertAndSend("/topic/game/" + game.getGameId() + "/spectator/" + s.getId(), 
                        SanitizedGame.fromGame(game, s.getId(), true));
            }
        }
    }

    private void triggerAiTurnIfNecessary(String gameId) {
        Game game = gameEngine.getGame(gameId);
        if (game == null || game.getStatus() != GameStatus.IN_PROGRESS) return;

        Round round = game.getCurrentRound();
        if (round == null || round.isRoundEnded()) return;

        Player currentPlayer = game.getPlayers().get(round.getCurrentPlayerIndex());
        if (currentPlayer != null && currentPlayer.isAi()) {
            // Check if AI task is already running for this game to avoid duplicate schedulers
            if (activeAiGames.add(gameId)) {
                scheduleAiAction(gameId, currentPlayer.getId());
            }
        }
    }

    private void scheduleAiAction(String gameId, String aiPlayerId) {
        Game gameInstance = gameEngine.getGame(gameId);
        if (gameInstance == null) return;
        boolean isMulti = gameInstance.isMultiplayer();
        
        final long discardDelay = isMulti ? 600 : 1500;
        final long drawDelay = isMulti ? 500 : 1000;
        final long endTurnDelay = isMulti ? 500 : 1000;

        // Run AI turn asynchronously with delays to simulate human thinking
        aiExecutor.schedule(() -> {
            Game game = gameEngine.getGame(gameId);
            if (game == null || game.getStatus() != GameStatus.IN_PROGRESS) {
                activeAiGames.remove(gameId);
                return;
            }

            synchronized (game) {
                Round round = game.getCurrentRound();
                if (round == null || round.isRoundEnded()) {
                    activeAiGames.remove(gameId);
                    return;
                }

                Player aiPlayer = game.getPlayerById(aiPlayerId);
                // Verify AI player is indeed the current active player
                int activeIndex = round.getCurrentPlayerIndex();
                if (aiPlayer == null || !game.getPlayers().get(activeIndex).getId().equals(aiPlayerId)) {
                    activeAiGames.remove(gameId);
                    // Trigger again in case active player changed
                    triggerAiTurnIfNecessary(gameId);
                    return;
                }

                try {
                    // If resumed mid-turn after a DB reload, continue from draw/end-turn instead of re-discarding
                    if (!round.isHasDiscardedThisTurn()) {
                        boolean declareTick = aiEngine.shouldDeclareTick(aiPlayer, game, round);
                        if (declareTick) {
                            gameEngine.declareTick(gameId, aiPlayerId);
                            broadcastGameState(game);

                            try {
                                Map<String, String> reaction = Map.of(
                                    "playerId", aiPlayerId,
                                    "emoji", Math.random() > 0.5 ? "👏" : "😲"
                                );
                                messagingTemplate.convertAndSend("/topic/game/" + gameId + "/reactions", reaction);
                            } catch (Exception re) {
                                re.printStackTrace();
                            }

                            activeAiGames.remove(gameId);
                            triggerAiTurnIfNecessary(gameId);
                            return;
                        }

                        List<Card> discardChoices = aiEngine.chooseCardsToDiscard(aiPlayer, round);
                        if (discardChoices.size() > 1) {
                            gameEngine.discardMultipleCards(gameId, aiPlayerId, discardChoices);
                        } else if (!discardChoices.isEmpty()) {
                            gameEngine.discardCard(gameId, aiPlayerId, discardChoices.get(0));
                        }
                        broadcastGameState(game);

                        if (round.isRoundEnded() || game.getStatus() != GameStatus.IN_PROGRESS) {
                            activeAiGames.remove(gameId);
                            return;
                        }
                    }

                    // Check if AI needs to draw
                    if (round.isNeedsToDraw()) {
                        // Schedule DRAW action after delay
                        aiExecutor.schedule(() -> {
                            synchronized (game) {
                                Round rDraw = game.getCurrentRound();
                                if (rDraw == null || rDraw.isRoundEnded() || !game.getPlayers().get(rDraw.getCurrentPlayerIndex()).getId().equals(aiPlayerId)) {
                                    activeAiGames.remove(gameId);
                                    triggerAiTurnIfNecessary(gameId);
                                    return;
                                }

                                try {
                                    boolean fromDiscard = aiEngine.shouldDrawFromDiscard(aiPlayer, rDraw);
                                    gameEngine.drawCard(gameId, aiPlayerId, fromDiscard);
                                    broadcastGameState(game);

                                    // If round ended due to deck exhaustion, stop
                                    if (rDraw.isRoundEnded() || game.getStatus() != GameStatus.IN_PROGRESS) {
                                        cancelTurnTimer(gameId);
                                        activeAiGames.remove(gameId);
                                        return;
                                    }

                                    // Schedule End Turn after delay
                                    scheduleAiEndTurn(gameId, aiPlayerId, game, aiPlayer, endTurnDelay);

                                } catch (Exception e) {
                                    activeAiGames.remove(gameId);
                                    e.printStackTrace();
                                }
                            }
                        }, drawDelay, TimeUnit.MILLISECONDS);
                    } else {
                        // Matching card played; no need to draw. Schedule End Turn directly
                        scheduleAiEndTurn(gameId, aiPlayerId, game, aiPlayer, endTurnDelay);
                    }

                } catch (Exception e) {
                    activeAiGames.remove(gameId);
                    e.printStackTrace();
                }
            }
        }, discardDelay, TimeUnit.MILLISECONDS);
    }

    private void scheduleAiEndTurn(String gameId, String aiPlayerId, Game game, Player aiPlayer, long delay) {
        aiExecutor.schedule(() -> {
            synchronized (game) {
                Round r2 = game.getCurrentRound();
                if (r2 == null || r2.isRoundEnded() || !game.getPlayers().get(r2.getCurrentPlayerIndex()).getId().equals(aiPlayerId)) {
                    activeAiGames.remove(gameId);
                    triggerAiTurnIfNecessary(gameId);
                    return;
                }

                try {
                    gameEngine.endTurn(gameId, aiPlayerId);
                    broadcastGameState(game);

                    // AI turn complete for this player
                    activeAiGames.remove(gameId);

                    // If the turn passed to a human player, start their turn timer
                    Round rNext = game.getCurrentRound();
                    if (rNext != null && !rNext.isRoundEnded()) {
                        Player nextPlayer = game.getPlayers().get(rNext.getCurrentPlayerIndex());
                        if (nextPlayer != null && !nextPlayer.isAi()) {
                            startTurnTimer(gameId, nextPlayer.getId(), "DISCARD");
                        }
                    }

                    // If the turn passed to another AI, trigger it
                    triggerAiTurnIfNecessary(gameId);

                } catch (Exception e) {
                    activeAiGames.remove(gameId);
                    e.printStackTrace();
                }
            }
        }, delay, TimeUnit.MILLISECONDS);
    }

    private void autoEndTurnIfComplete(Game game, String playerId) {
        Player p = game.getPlayerById(playerId);
        if (p != null && !p.isAi()) {
            Round round = game.getCurrentRound();
            if (round != null && round.isHasDiscardedThisTurn() && !round.isNeedsToDraw() && !round.isRoundEnded()) {
                gameEngine.endTurn(game.getGameId(), playerId);
            }
        }
    }

    private void startTurnTimer(String gameId, String playerId, String phase) {
        System.out.println("[TIMER] Attempting to start timer for game: " + gameId + ", player: " + playerId + ", phase: " + phase);
        ScheduledFuture<?> existing = activeTurnTimers.remove(gameId);
        if (existing != null) {
            System.out.println("[TIMER] Cancelled existing timer task for game: " + gameId);
            existing.cancel(false);
        }

        Game game = gameEngine.getGame(gameId);
        if (game == null) {
            System.out.println("[TIMER] Game not found");
            return;
        }
        if (game.getStatus() != GameStatus.IN_PROGRESS) {
            System.out.println("[TIMER] Game status is not IN_PROGRESS: " + game.getStatus());
            return;
        }
        Player player = game.getPlayerById(playerId);
        if (player == null) {
            System.out.println("[TIMER] Player not found: " + playerId);
            return;
        }
        if (player.isAi()) {
            System.out.println("[TIMER] Player is AI, not scheduling human timer: " + player.getName());
            return;
        }

        System.out.println("[TIMER] Scheduling 60s timeout task for player: " + player.getName());
        ScheduledFuture<?> task = aiExecutor.schedule(() -> {
            handleTimeout(gameId, playerId, phase);
        }, 60, TimeUnit.SECONDS);

        activeTurnTimers.put(gameId, task);
    }

    private void cancelTurnTimer(String gameId) {
        ScheduledFuture<?> task = activeTurnTimers.remove(gameId);
        if (task != null) {
            task.cancel(false);
        }
    }

    private void handlePostDiscardTimer(Game game, String gameId, String playerId) {
        Round r = game.getCurrentRound();
        if (r == null || r.isRoundEnded() || game.getStatus() != GameStatus.IN_PROGRESS) {
            cancelTurnTimer(gameId);
            return;
        }

        Player activePlayer = game.getPlayers().get(r.getCurrentPlayerIndex());
        if (activePlayer.getId().equals(playerId)) {
            if (r.isNeedsToDraw()) {
                startTurnTimer(gameId, playerId, "DRAW");
            }
        } else {
            startTurnTimer(gameId, activePlayer.getId(), "DISCARD");
        }
    }

    private void handleTimeout(String gameId, String playerId, String phase) {
        System.out.println("[TIMEOUT] handleTimeout triggered for game: " + gameId + ", player: " + playerId + ", phase: " + phase);
        Game game = gameEngine.getGame(gameId);
        if (game == null || game.getStatus() != GameStatus.IN_PROGRESS) {
            cancelTurnTimer(gameId);
            return;
        }

        synchronized (game) {
            Round round = game.getCurrentRound();
            if (round == null || round.isRoundEnded()) {
                cancelTurnTimer(gameId);
                return;
            }

            Player currentPlayer = game.getPlayers().get(round.getCurrentPlayerIndex());
            if (currentPlayer == null || !currentPlayer.getId().equals(playerId)) {
                return;
            }

            try {
                // Only increment strike count on DISCARD phase so one slow turn does not double-strike (DISCARD -> DRAW)
                if ("DISCARD".equals(phase)) {
                    currentPlayer.setTimeoutCount(currentPlayer.getTimeoutCount() + 1);
                    System.out.println("[TIMEOUT] Player " + currentPlayer.getName() + " timeout count: " + currentPlayer.getTimeoutCount());

                    if (currentPlayer.getTimeoutCount() >= 2) {
                        System.out.println("[TIMEOUT] Kicking player " + currentPlayer.getName() + " due to inactivity");
                        handlePlayerLeave(gameId, playerId);
                        return;
                    }
                }

                if ("DISCARD".equals(phase)) {
                    if (!round.isHasDiscardedThisTurn()) {
                        Card highestCard = null;
                        int maxVal = -1;
                        for (Card c : currentPlayer.getHand()) {
                            if (c.getValue() > maxVal) {
                                maxVal = c.getValue();
                                highestCard = c;
                            }
                        }

                        if (highestCard != null) {
                            System.out.println("[TIMEOUT] Auto-discarding highest card: " + highestCard);
                            gameEngine.discardCard(gameId, playerId, highestCard);
                            
                            if (round.isRoundEnded() || game.getStatus() != GameStatus.IN_PROGRESS) {
                                System.out.println("[TIMEOUT] Round or Game ended immediately after discard");
                                cancelTurnTimer(gameId);
                                broadcastGameState(game);
                                return;
                            }

                            if (round.isNeedsToDraw()) {
                                System.out.println("[TIMEOUT] Player needs to draw, starting DRAW timer");
                                startTurnTimer(gameId, playerId, "DRAW");
                            } else {
                                System.out.println("[TIMEOUT] Player matched discard, auto-ending turn");
                                autoEndTurnIfComplete(game, playerId);
                                Round rNext = game.getCurrentRound();
                                if (rNext != null && !rNext.isRoundEnded()) {
                                    Player nextPlayer = game.getPlayers().get(rNext.getCurrentPlayerIndex());
                                    System.out.println("[TIMEOUT] Next turn starting for: " + nextPlayer.getName());
                                    startTurnTimer(gameId, nextPlayer.getId(), "DISCARD");
                                } else {
                                    cancelTurnTimer(gameId);
                                }
                            }
                        } else {
                            System.out.println("[TIMEOUT] Hand is empty, cannot discard");
                        }
                    } else {
                        System.out.println("[TIMEOUT] Player has already discarded this turn");
                    }
                } else if ("DRAW".equals(phase)) {
                    if (round.isNeedsToDraw()) {
                        System.out.println("[TIMEOUT] Auto-drawing card from deck");
                        gameEngine.drawCard(gameId, playerId, false);
                        autoEndTurnIfComplete(game, playerId);
                        Round rNext = game.getCurrentRound();
                        if (rNext != null && !rNext.isRoundEnded()) {
                            Player nextPlayer = game.getPlayers().get(rNext.getCurrentPlayerIndex());
                            System.out.println("[TIMEOUT] Next turn starting for: " + nextPlayer.getName());
                            startTurnTimer(gameId, nextPlayer.getId(), "DISCARD");
                        } else {
                            cancelTurnTimer(gameId);
                        }
                    } else {
                        System.out.println("[TIMEOUT] Player does not need to draw");
                    }
                }

                broadcastGameState(game);
                triggerAiTurnIfNecessary(gameId);

            } catch (Exception e) {
                e.printStackTrace();
            }
        }
    }

    @EventListener
    public void handleWebSocketDisconnectListener(SessionDisconnectEvent event) {
        SimpMessageHeaderAccessor headers = SimpMessageHeaderAccessor.wrap(event.getMessage());
        String sessionId = headers.getSessionId();
        Map<String, Object> sessionAttributes = headers.getSessionAttributes();
        if (sessionAttributes != null) {
            String gameId = (String) sessionAttributes.get("gameId");
            String playerId = (String) sessionAttributes.get("playerId");

            if (gameId != null && playerId != null && sessionId != null) {
                String connKey = connectionKey(gameId, playerId);
                String activeSession = activePlayerSessions.get(connKey);
                if (sessionId.equals(activeSession)) {
                    connectedPlayers.remove(connKey);
                    activePlayerSessions.remove(connKey);
                    System.out.println("[DISCONNECT] Active session disconnected for player " + playerId + ". Scheduling 60s grace period.");
                    Game liveGame = gameEngine.getGame(gameId);
                    if (liveGame != null) {
                        synchronized (liveGame) {
                            if (liveGame.getPlayerById(playerId) != null && liveGame.getDisconnectedPlayerIds() != null) {
                                liveGame.getDisconnectedPlayerIds().add(playerId);
                                broadcastGameState(liveGame);
                            }
                        }
                    }
                } else {
                    System.out.println("[DISCONNECT] Old/Inactive session " + sessionId + " disconnected for player " + playerId + ". Ignoring.");
                    return;
                }

                // Schedule a grace period check to allow rejoining on refresh
                aiExecutor.schedule(() -> {
                    Game game = gameEngine.getGame(gameId);
                    if (game == null) {
                        game = gamePersistenceService.loadGame(gameId);
                    }
                    if (game == null) return;

                    synchronized (game) {
                        if (!connectedPlayers.contains(connKey)) {
                            System.out.println("[DISCONNECT] Client " + playerId + " did not reconnect after 60s. Kicking.");
                            if (game.getPlayerById(playerId) != null) {
                                handlePlayerLeave(gameId, playerId);
                            } else {
                                gameEngine.removeSpectator(gameId, playerId);
                                broadcastGameState(game);
                            }
                        } else {
                            if (game.getDisconnectedPlayerIds() != null) {
                                game.getDisconnectedPlayerIds().remove(playerId);
                            }
                            System.out.println("[DISCONNECT] Client " + playerId + " successfully reconnected during 60s grace period.");
                        }
                    }
                }, 60, TimeUnit.SECONDS);
            }
        }
    }

    private void handlePlayerLeave(String gameId, String playerId) {
        Game game = gameEngine.getGame(gameId);
        if (game == null) return;

        synchronized (game) {
            int removedIndex = -1;
            for (int i = 0; i < game.getPlayers().size(); i++) {
                if (game.getPlayers().get(i).getId().equals(playerId)) {
                    removedIndex = i;
                    break;
                }
            }

            if (removedIndex == -1) return;

            game.getPlayers().remove(removedIndex);
            String connKey = connectionKey(gameId, playerId);
            connectedPlayers.remove(connKey);
            activePlayerSessions.remove(connKey);
            if (game.getDisconnectedPlayerIds() != null) {
                game.getDisconnectedPlayerIds().remove(playerId);
            }

            // Reassign host to first remaining human player if host left
            if (playerId.equals(game.getHostId())) {
                String newHost = game.getPlayers().stream()
                        .filter(p -> !p.isAi())
                        .map(Player::getId)
                        .findFirst()
                        .orElse(null);
                game.setHostId(newHost);
            }

            boolean hasHumansLeft = game.getPlayers().stream().anyMatch(p -> !p.isAi());
            if (game.getPlayers().isEmpty() || !hasHumansLeft) {
                gamePersistenceService.saveGame(game);
                gameEngine.removeGame(gameId);
                return;
            }

            // Adjust nextRoundStartIndex so future round starters shift safely
            int nextStart = game.getNextRoundStartIndex();
            if (removedIndex < nextStart) {
                nextStart--;
            }
            game.setNextRoundStartIndex(Math.floorMod(nextStart, game.getPlayers().size()));

            gamePersistenceService.saveGame(game);

            // Check if multiplayer game should end
            if (game.isMultiplayer() && game.getStatus() != GameStatus.GAME_OVER && game.getStatus() != GameStatus.WAITING_FOR_PLAYERS) {
                if (game.getPlayers().size() <= 1) {
                    game.setStatus(GameStatus.GAME_OVER);
                    game.setWinnerId(game.getPlayers().get(0).getId());
                    cancelTurnTimer(gameId);
                    broadcastGameState(game);
                    return;
                }
            }

            // Adjust active round state and end round early if fewer than 2 players hold cards
            if (game.getStatus() == GameStatus.IN_PROGRESS) {
                Round round = game.getCurrentRound();
                if (round != null && !round.isRoundEnded()) {
                    if (gameEngine.getPlayersWithCardsCount(game) < 2) {
                        gameEngine.finishRoundEarly(game, round, "OUT_OF_CARDS");
                        cancelTurnTimer(gameId);
                        broadcastGameState(game);
                        return;
                    }

                    int activeIndex = round.getCurrentPlayerIndex();
                    if (removedIndex < activeIndex) {
                        round.setCurrentPlayerIndex(activeIndex - 1);
                        gameEngine.skipEmptyHandedPlayers(round, game.getPlayers());
                    } else if (removedIndex == activeIndex) {
                        int nextIndex = activeIndex % game.getPlayers().size();
                        round.setCurrentPlayerIndex(nextIndex);
                        gameEngine.skipEmptyHandedPlayers(round, game.getPlayers());
                        round.setHasDiscardedThisTurn(false);
                        round.setNeedsToDraw(false);
                        round.setTurnStartedAt(System.currentTimeMillis());

                        Player newActivePlayer = game.getPlayers().get(round.getCurrentPlayerIndex());
                        startTurnTimer(gameId, newActivePlayer.getId(), "DISCARD");
                    }
                }
            }

            broadcastGameState(game);
            triggerAiTurnIfNecessary(gameId);
        }
    }

    @PreDestroy
    public void shutdown() {
        aiExecutor.shutdownNow();
    }
}
