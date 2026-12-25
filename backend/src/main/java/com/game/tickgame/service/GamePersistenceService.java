package com.game.tickgame.service;

import com.game.tickgame.entity.GameEntity;
import com.game.tickgame.entity.PlayerEntity;
import com.game.tickgame.entity.RoundEntity;
import com.game.tickgame.model.*;
import com.game.tickgame.repository.GameRepository;
import com.game.tickgame.repository.PlayerRepository;
import com.game.tickgame.repository.RoundRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import jakarta.annotation.PreDestroy;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.stream.Collectors;

@Service
public class GamePersistenceService {

    @Autowired
    private GameRepository gameRepository;

    @Autowired
    private PlayerRepository playerRepository;

    @Autowired
    private RoundRepository roundRepository;

    @Autowired
    private GameEngine gameEngine;

    @Autowired
    private PlatformTransactionManager transactionManager;

    private final ConcurrentHashMap<String, Object> saveLocks = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, CompletableFuture<Void>> pendingSaves = new ConcurrentHashMap<>();
    private final ExecutorService saveExecutor = Executors.newFixedThreadPool(4);

    @PreDestroy
    public void shutdown() {
        saveExecutor.shutdown();
    }

    public void saveGame(Game game) {
        if (game == null || game.getGameId() == null) return;

        final String gameId = game.getGameId();

        // 1. Map to entities synchronously in the caller thread (thread-safe snapshot)
        GameEntity gameEntity = new GameEntity(
                gameId,
                game.getStatus().name(),
                game.getCurrentRoundNumber(),
                game.getMaxRounds(),
                game.getWinnerId(),
                game.isMultiplayer(),
                game.getHostId(),
                game.getGameMode() != null ? game.getGameMode() : "ROOM",
                game.getNextRoundStartIndex()
        );

        List<PlayerEntity> playerEntities = new ArrayList<>();
        if (game.getPlayers() != null) {
            playerEntities = game.getPlayers().stream().map(p -> {
                String compositeId = gameId + "::" + p.getId();
                PlayerEntity pe = new PlayerEntity(
                        compositeId,
                        gameId,
                        p.getName(),
                        p.isAi(),
                        p.getAiLevel() != null ? p.getAiLevel().name() : null,
                        p.getTotalScore(),
                        p.getRoundScore(),
                        p.isReady(),
                        p.isDeclaredTick(),
                        p.getHand() != null ? new ArrayList<>(p.getHand()) : new ArrayList<>()
                );
                pe.setPlayerId(p.getId());
                pe.setTimeoutCount(p.getTimeoutCount());
                pe.setAvatar(p.getAvatar());
                pe.setAvatarPic(p.getAvatarPic());
                return pe;
            }).collect(Collectors.toList());
        }

        RoundEntity currentRoundEntity = null;
        if (game.getCurrentRound() != null) {
            currentRoundEntity = createRoundEntity(gameId, game.getCurrentRound());
        }

        // Clean up old rounds in database if we are starting a fresh game or lobby reset
        boolean shouldDeleteOldRounds = game.getCurrentRoundNumber() <= 1 && (game.getRounds() == null || game.getRounds().isEmpty());

        final List<PlayerEntity> finalPlayers = playerEntities;
        final RoundEntity finalRound = currentRoundEntity;

        // 2. Chain async DB write per gameId so writes execute sequentially and loadGame can await in-flight saves
        pendingSaves.compute(gameId, (id, prev) -> {
            CompletableFuture<Void> base = (prev != null) ? prev : CompletableFuture.completedFuture(null);
            return base.thenRunAsync(
                    () -> saveEntitiesSync(gameEntity, finalPlayers, finalRound, shouldDeleteOldRounds),
                    saveExecutor
            );
        });
    }

    private void saveEntitiesSync(GameEntity gameEntity, List<PlayerEntity> playerEntities, RoundEntity currentRoundEntity, boolean shouldDeleteOldRounds) {
        String gameId = gameEntity.getGameId();
        Object lock = saveLocks.computeIfAbsent(gameId, k -> new Object());
        synchronized (lock) {
            try {
                TransactionTemplate tx = new TransactionTemplate(transactionManager);
                tx.executeWithoutResult(status -> {
                    if (shouldDeleteOldRounds) {
                        roundRepository.deleteByGameId(gameId);
                    }

                    gameRepository.save(gameEntity);

                    // Remove players who left the room, then upsert current roster
                    Set<String> activeCompositeIds = new HashSet<>();
                    if (playerEntities != null) {
                        for (PlayerEntity pe : playerEntities) {
                            activeCompositeIds.add(pe.getId());
                        }
                    }
                    List<PlayerEntity> existingPlayers = playerRepository.findByGameId(gameId);
                    List<PlayerEntity> stalePlayers = existingPlayers.stream()
                            .filter(ep -> !activeCompositeIds.contains(ep.getId()))
                            .collect(Collectors.toList());
                    if (!stalePlayers.isEmpty()) {
                        playerRepository.deleteAll(stalePlayers);
                    }
                    if (playerEntities != null && !playerEntities.isEmpty()) {
                        playerRepository.saveAll(playerEntities);
                    }
                    if (currentRoundEntity != null) {
                        roundRepository.save(currentRoundEntity);
                    }
                });
            } catch (Exception e) {
                System.err.println("[GamePersistenceService] Async database save failed for game " + gameId + ": " + e.getMessage());
            }
        }
    }

    private RoundEntity createRoundEntity(String gameId, Round r) {
        return new RoundEntity(
                gameId + "_" + r.getRoundNumber(),
                gameId,
                r.getRoundNumber(),
                r.getJokerCard(),
                r.getJokerRank() != null ? r.getJokerRank().name() : null,
                r.getDrawPile() != null ? new ArrayList<>(r.getDrawPile()) : new ArrayList<>(),
                r.getDiscardPile() != null ? new ArrayList<>(r.getDiscardPile()) : new ArrayList<>(),
                r.getCurrentPlayerIndex(),
                r.isRoundEnded(),
                r.getTickPlayerId(),
                r.getEndCondition(),
                r.isHasDiscardedThisTurn(),
                r.isNeedsToDraw(),
                r.getCardsDiscardedThisTurn(),
                r.isFirstTurnCompleted(),
                r.getPlayerScores() != null ? new HashMap<>(r.getPlayerScores()) : new HashMap<>()
        );
    }

    @Transactional
    public Game loadGame(String gameId) {
        CompletableFuture<Void> pending = pendingSaves.get(gameId);
        if (pending != null) {
            try {
                pending.join();
            } catch (Exception ignored) {
            }
        }
        // 1. Fetch GameEntity
        GameEntity gameEntity = gameRepository.findById(gameId).orElse(null);
        if (gameEntity == null) {
            return null;
        }

        // 2. Fetch Players
        List<PlayerEntity> playerEntities = playerRepository.findByGameId(gameId);
        List<Player> players = playerEntities.stream().map(pe -> {
            String logicalId = pe.getPlayerId();
            if (logicalId == null || logicalId.isBlank()) {
                logicalId = pe.getId();
                if (logicalId != null && logicalId.startsWith(gameId + "::")) {
                    logicalId = logicalId.substring(gameId.length() + 2);
                }
            }
            Player p = new Player(
                    logicalId,
                    pe.getName(),
                    pe.isAi(),
                    pe.getAiLevel() != null ? AiLevel.valueOf(pe.getAiLevel()) : null,
                    pe.getHand() != null ? pe.getHand() : new ArrayList<>(),
                    pe.getRoundScore(),
                    pe.getTotalScore(),
                    pe.isReady(),
                    pe.isDeclaredTick()
            );
            p.setTimeoutCount(pe.getTimeoutCount());
            p.setAvatar(pe.getAvatar());
            p.setAvatarPic(pe.getAvatarPic());
            return p;
        }).collect(Collectors.toList());

        // 3. Fetch Rounds
        List<RoundEntity> roundEntities = roundRepository.findByGameId(gameId);
        List<Round> rounds = roundEntities.stream().map(re -> new Round(
                re.getRoundNumber(),
                re.getJokerCard(),
                re.getJokerRank() != null ? Rank.valueOf(re.getJokerRank()) : null,
                re.getDrawPile() != null ? re.getDrawPile() : new ArrayList<>(),
                re.getDiscardPile() != null ? re.getDiscardPile() : new ArrayList<>(),
                re.getCurrentPlayerIndex(),
                re.isRoundEnded(),
                re.getTickPlayerId(),
                re.getEndCondition(),
                re.isHasDiscardedThisTurn(),
                re.isNeedsToDraw(),
                re.getCardsDiscardedThisTurn(),
                null, // turnStartedAt
                re.isFirstTurnCompleted(),
                re.getPlayerScores() != null ? re.getPlayerScores() : new HashMap<>()
        )).sorted(Comparator.comparingInt(Round::getRoundNumber))
          .collect(Collectors.toList());

        // 4. Assemble Game domain model
        Game game = new Game();
        game.setGameId(gameEntity.getGameId());
        game.setStatus(GameStatus.valueOf(gameEntity.getStatus()));
        game.setCurrentRoundNumber(gameEntity.getCurrentRoundNumber());
        game.setMaxRounds(gameEntity.getMaxRounds());
        game.setWinnerId(gameEntity.getWinnerId());
        game.setMultiplayer(gameEntity.isMultiplayer());
        game.setHostId(gameEntity.getHostId());
        game.setGameMode(gameEntity.getGameMode() != null ? gameEntity.getGameMode() : "ROOM");
        game.setNextRoundStartIndex(gameEntity.getNextRoundStartIndex());
        game.setPlayers(players);
        game.setRounds(rounds.stream().filter(Round::isRoundEnded).collect(Collectors.toList()));

        // Set current active round
        Round currentRound = rounds.stream()
                .filter(r -> r.getRoundNumber() == gameEntity.getCurrentRoundNumber())
                .findFirst()
                .orElse(null);
        game.setCurrentRound(currentRound);

        // Put in GameEngine active map so in-memory actions can resume
        Game activeGame = gameEngine.createGame(game.getGameId(), game.getMaxRounds());
        activeGame.setPlayers(game.getPlayers());
        activeGame.setStatus(game.getStatus());
        activeGame.setCurrentRoundNumber(game.getCurrentRoundNumber());
        activeGame.setCurrentRound(game.getCurrentRound());
        activeGame.setRounds(game.getRounds());
        activeGame.setWinnerId(game.getWinnerId());
        activeGame.setMultiplayer(game.isMultiplayer());
        activeGame.setHostId(game.getHostId());
        activeGame.setGameMode(game.getGameMode());
        activeGame.setNextRoundStartIndex(game.getNextRoundStartIndex());

        return activeGame;
    }
}
