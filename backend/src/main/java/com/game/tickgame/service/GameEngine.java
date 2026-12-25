package com.game.tickgame.service;

import com.game.tickgame.model.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Consumer;

@Service
public class GameEngine {

    @Autowired
    private AiEngine aiEngine;

    @Autowired
    private ScoreEngine scoreEngine;

    // In-memory store of active game sessions and their last access timestamps
    private final ConcurrentHashMap<String, Game> activeGames = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> gameLastActivity = new ConcurrentHashMap<>();
    private Consumer<String> onGameRemoved;

    public void setOnGameRemoved(Consumer<String> onGameRemoved) {
        this.onGameRemoved = onGameRemoved;
    }

    private static final long FINISHED_GAME_TTL_MS = 15 * 60 * 1000L; // 15 min
    private static final long STALE_GAME_TTL_MS = 2 * 60 * 60 * 1000L; // 2 hours

    public Game createGame(String gameId, int maxRounds) {
        if (gameId == null || gameId.trim().isEmpty()) {
            gameId = UUID.randomUUID().toString().substring(0, 6).toUpperCase();
        }
        Game game = new Game();
        game.setGameId(gameId);
        game.setMaxRounds(maxRounds > 0 ? maxRounds : 20);
        game.setStatus(GameStatus.WAITING_FOR_PLAYERS);
        activeGames.put(gameId, game);
        gameLastActivity.put(gameId, System.currentTimeMillis());
        return game;
    }

    public Game getGame(String gameId) {
        Game game = activeGames.get(gameId);
        if (game != null) {
            gameLastActivity.put(gameId, System.currentTimeMillis());
        }
        return game;
    }

    public void removeGame(String gameId) {
        activeGames.remove(gameId);
        gameLastActivity.remove(gameId);
        if (onGameRemoved != null) {
            onGameRemoved.accept(gameId);
        }
    }

    /**
     * Periodically evicts finished or abandoned games from in-memory cache (DB keeps persisted history).
     */
    @Scheduled(fixedRate = 300_000)
    public void evictStaleGames() {
        long now = System.currentTimeMillis();
        for (Map.Entry<String, Game> entry : activeGames.entrySet()) {
            String id = entry.getKey();
            Game game = entry.getValue();
            long lastSeen = gameLastActivity.getOrDefault(id, now);
            long age = now - lastSeen;
            boolean isFinished = game.getStatus() == GameStatus.GAME_OVER;
            if ((isFinished && age > FINISHED_GAME_TTL_MS) || age > STALE_GAME_TTL_MS) {
                removeGame(id);
            }
        }
    }

    public Player addPlayer(String gameId, String playerId, String name, boolean isAi, AiLevel aiLevel, String avatar, String avatarPic) {
        Game game = activeGames.get(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found: " + gameId);
        }

        // Check if player already exists first so reconnects/duplicate joins are idempotent
        Player existing = game.getPlayerById(playerId);
        if (existing != null) {
            return existing;
        }

        if (game.getStatus() != GameStatus.WAITING_FOR_PLAYERS) {
            throw new IllegalStateException("Game already started or finished");
        }

        if (game.getPlayers().size() >= 6) {
            throw new IllegalStateException("Game lobby is full (max 6 players)");
        }

        Player player = new Player();
        player.setId(playerId);
        player.setName(name);
        player.setAi(isAi);
        player.setAiLevel(aiLevel);
        player.setRoundScore(0);
        player.setTotalScore(0);
        player.setReady(isAi); // AI is always ready
        player.setHand(new ArrayList<>());
        player.setAvatar(avatar != null ? avatar : "none");
        player.setAvatarPic(avatarPic != null ? avatarPic : "none");

        if (game.getPlayers().isEmpty()) {
            game.setHostId(playerId);
        }
        game.getPlayers().add(player);
        return player;
    }

    public Spectator addSpectator(String gameId, String playerId, String name) {
        Game game = activeGames.get(gameId);
        if (game == null) {
            throw new IllegalArgumentException("Game not found: " + gameId);
        }

        if (game.getSpectators() == null) {
            game.setSpectators(new ArrayList<>());
        }

        Spectator existing = game.getSpectators().stream()
                .filter(s -> s.getId().equals(playerId))
                .findFirst()
                .orElse(null);
        if (existing != null) {
            return existing;
        }

        if (game.getPlayerById(playerId) != null) {
            throw new IllegalStateException("Cannot spectate if you are an active player in the game");
        }

        Spectator spectator = new Spectator(playerId, name, System.currentTimeMillis());
        game.getSpectators().add(spectator);
        return spectator;
    }

    public void removeSpectator(String gameId, String playerId) {
        Game game = activeGames.get(gameId);
        if (game == null) return;

        if (game.getSpectators() != null) {
            game.getSpectators().removeIf(s -> s.getId().equals(playerId));
        }
    }

    public void startNewGame(String gameId) {
        Game game = activeGames.get(gameId);
        if (game == null) return;
        if (game.getPlayers() == null || game.getPlayers().size() < 2) {
            throw new IllegalStateException("At least 2 players are required to start a game.");
        }

        game.setCurrentRoundNumber(0);
        game.setNextRoundStartIndex(0); // Round 1 always starts with player 0 (index 0)
        game.setWinnerId(null);
        game.getRounds().clear();
        for (Player p : game.getPlayers()) {
            p.setTotalScore(0);
            p.setRoundScore(0);
            p.setTimeoutCount(0);
            p.setDeclaredTick(false);
            p.setReady(p.isAi());
        }
        startNextRound(gameId);
    }

    public void startNextRound(String gameId) {
        Game game = activeGames.get(gameId);
        if (game == null || game.getPlayers() == null || game.getPlayers().isEmpty()) return;

        int nextRoundNumber = game.getCurrentRoundNumber() + 1;
        System.out.println("[startNextRound] currentRound=" + game.getCurrentRoundNumber() + ", maxRounds=" + game.getMaxRounds() + ", nextRoundNumber=" + nextRoundNumber);
        if (nextRoundNumber > game.getMaxRounds()) {
            endGame(game);
            return;
        }

        game.setCurrentRoundNumber(nextRoundNumber);
        game.setStatus(GameStatus.IN_PROGRESS);
        for (Player p : game.getPlayers()) {
            p.setDeclaredTick(false);
            p.setReady(p.isAi());
        }

        // 1. Create and Shuffle standard 52-card deck
        List<Card> deck = createStandardDeck();
        Collections.shuffle(deck);

        // 2. Select Joker card for the round
        Card jokerCard = deck.remove(0); // Reveal one card from the deck
        Rank jokerRank;
        if (jokerCard.isJoker()) {
            jokerRank = Rank.ACE;
        } else {
            jokerRank = jokerCard.getRank();
        }

        // Mark all remaining deck cards of the same rank as Jokers
        for (Card card : deck) {
            if (card.getRank() == jokerRank) {
                card.setJoker(true);
            }
        }
        // The revealed jokerCard is set aside and not in play, so no need to flag it

        // 3. Clear players' hands and reset round status
        for (Player p : game.getPlayers()) {
            p.clearHand();
            if (!p.isAi()) {
                p.setReady(false); // Reset readiness for humans so they must click ready for next round
            }
        }

        // 4. Deal 5 cards to each player
        for (int i = 0; i < 5; i++) {
            for (Player p : game.getPlayers()) {
                p.addCard(deck.remove(0));
            }
        }

        // 5. Setup Round object
        Round round = new Round();
        round.setRoundNumber(nextRoundNumber);
        round.setJokerCard(jokerCard);
        round.setJokerRank(jokerRank);
        round.setDrawPile(deck);
        round.setRoundEnded(false);

        // 6. Create discard pile with one open card
        List<Card> discardPile = new ArrayList<>();
        discardPile.add(round.getDrawPile().remove(0));
        round.setDiscardPile(discardPile);

        // 7. Choose starting player: always the next player clockwise from last round's starter.
        int playerCount = game.getPlayers().size();
        int startingPlayerIndex = Math.floorMod(game.getNextRoundStartIndex(), playerCount);
        round.setCurrentPlayerIndex(startingPlayerIndex);
        round.setTurnStartedAt(System.currentTimeMillis());

        // Advance pointer NOW so the round AFTER this one starts with the next player clockwise.
        int nextStart = (startingPlayerIndex + 1) % playerCount;
        game.setNextRoundStartIndex(nextStart);
        System.out.println("[startNextRound] Round " + nextRoundNumber + " starts with player index " + startingPlayerIndex + " (" + game.getPlayers().get(startingPlayerIndex).getName() + "). Next round will start with index " + nextStart);

        game.setCurrentRound(round);
    }

    public Card drawCard(String gameId, String playerId, boolean fromDiscard) {
        Game game = activeGames.get(gameId);
        if (game == null) throw new IllegalArgumentException("Game not found");

        Round round = game.getCurrentRound();
        if (round == null || round.isRoundEnded()) {
            throw new IllegalStateException("Round is not active");
        }

        List<Player> players = game.getPlayers();
        Player currentPlayer = players.get(round.getCurrentPlayerIndex());

        if (!currentPlayer.getId().equals(playerId)) {
            throw new IllegalStateException("Not your turn!");
        }

        if (!round.isHasDiscardedThisTurn()) {
            throw new IllegalStateException("Must discard a card before drawing");
        }

        if (!round.isNeedsToDraw()) {
            throw new IllegalStateException("You matched the previous discard; no need to draw a card.");
        }

        Card drawnCard;
        if (fromDiscard) {
            int k = round.getCardsDiscardedThisTurn();
            if (k <= 0) {
                int handSize = currentPlayer.getHand().size();
                k = 5 - handSize; // fallback
            }
            int drawableIndex = round.getDiscardPile().size() - k - 1;
            if (drawableIndex < 0 || drawableIndex >= round.getDiscardPile().size()) {
                throw new IllegalStateException("No previous discard card available to draw.");
            }
            drawnCard = round.getDiscardPile().remove(drawableIndex);
        } else {
            if (round.getDrawPile().isEmpty()) {
                if (round.getDiscardPile() != null && round.getDiscardPile().size() > 1) {
                    Card topDiscard = round.getDiscardPile().remove(round.getDiscardPile().size() - 1);
                    round.getDrawPile().addAll(round.getDiscardPile());
                    round.getDiscardPile().clear();
                    round.getDiscardPile().add(topDiscard);
                    Collections.shuffle(round.getDrawPile());
                } else {
                    round.setEndCondition("DECK_EXHAUSTED");
                    endRound(game, round);
                    return null;
                }
            }
            drawnCard = round.getDrawPile().remove(0);
        }

        currentPlayer.addCard(drawnCard);
        round.setNeedsToDraw(false);
        return drawnCard;
    }

    public void discardCard(String gameId, String playerId, Card cardToDiscard) {
        Game game = activeGames.get(gameId);
        if (game == null) throw new IllegalArgumentException("Game not found");

        Round round = game.getCurrentRound();
        if (round == null || round.isRoundEnded()) {
            throw new IllegalStateException("Round is not active");
        }

        List<Player> players = game.getPlayers();
        Player currentPlayer = players.get(round.getCurrentPlayerIndex());

        if (!currentPlayer.getId().equals(playerId)) {
            throw new IllegalStateException("Not your turn!");
        }

        if (round.isHasDiscardedThisTurn()) {
            throw new IllegalStateException("Already discarded this turn.");
        }

        // Find card in hand
        Card handCard = null;
        for (Card c : currentPlayer.getHand()) {
            if (c.getRank() == cardToDiscard.getRank() && c.getSuit() == cardToDiscard.getSuit()) {
                handCard = c;
                break;
            }
        }

        if (handCard == null) {
            throw new IllegalArgumentException("Card not in hand: " + cardToDiscard);
        }

        Card previousTopCard = round.getTopDiscardCard();

        currentPlayer.removeCard(handCard);
        round.getDiscardPile().add(handCard);
        round.setHasDiscardedThisTurn(true);
        round.setCardsDiscardedThisTurn(1);

        // Check if matching the rank of previous top card of discard pile (or both are Jokers)
        if (previousTopCard != null && (handCard.getRank() == previousTopCard.getRank() || (handCard.isJoker() && previousTopCard.isJoker()))) {
            round.setNeedsToDraw(false);
        } else {
            round.setNeedsToDraw(true);
            round.setTurnStartedAt(System.currentTimeMillis());
        }

        // Check if player reaches 0 cards - but don't end round yet, player must draw first
        if (currentPlayer.getHand().isEmpty()) {
            // Player will draw from deck on next turn, don't end round yet
            // The endTurn will handle the round ending after drawing
            System.out.println("[discardCard] Player " + currentPlayer.getName() + " dropped all cards, will draw on next turn");
        }
    }

    /**
     * Allows a player to discard multiple cards of the SAME rank at once.
     * The rank-match rule applies: if the rank matches the current top discard, no draw needed.
     */
    public void discardMultipleCards(String gameId, String playerId, List<Card> cardsToDiscard) {
        if (cardsToDiscard == null || cardsToDiscard.isEmpty()) {
            throw new IllegalArgumentException("No cards provided to discard.");
        }

        Game game = activeGames.get(gameId);
        if (game == null) throw new IllegalArgumentException("Game not found");

        Round round = game.getCurrentRound();
        if (round == null || round.isRoundEnded()) {
            throw new IllegalStateException("Round is not active");
        }

        List<Player> players = game.getPlayers();
        Player currentPlayer = players.get(round.getCurrentPlayerIndex());

        if (!currentPlayer.getId().equals(playerId)) {
            throw new IllegalStateException("Not your turn!");
        }

        if (round.isHasDiscardedThisTurn()) {
            throw new IllegalStateException("Already discarded this turn.");
        }

        // Validate all cards share the same rank (or all are Jokers)
        boolean allJokers = cardsToDiscard.stream().allMatch(Card::isJoker);
        Rank targetRank = cardsToDiscard.get(0).getRank();
        if (!allJokers) {
            if (targetRank == null) {
                throw new IllegalArgumentException("All discarded cards must share the same rank.");
            }
            for (Card c : cardsToDiscard) {
                if (c.getRank() != targetRank) {
                    throw new IllegalArgumentException("All discarded cards must share the same rank.");
                }
            }
        }

        // Find and remove each card from hand
        List<Card> handCopy = new ArrayList<>(currentPlayer.getHand());
        List<Card> resolvedCards = new ArrayList<>();
        for (Card cd : cardsToDiscard) {
            int foundIndex = -1;
            for (int i = 0; i < handCopy.size(); i++) {
                Card handCard = handCopy.get(i);
                if (handCard.getRank() == cd.getRank() && 
                    handCard.getSuit() == cd.getSuit() && 
                    handCard.isJoker() == cd.isJoker()) {
                    foundIndex = i;
                    break;
                }
            }
            if (foundIndex == -1) {
                throw new IllegalArgumentException("Card not in hand: " + cd);
            }
            resolvedCards.add(handCopy.remove(foundIndex));
        }

        Card previousTopCard = round.getTopDiscardCard();

        // Remove all resolved cards from hand and add to discard pile
        for (Card resolved : resolvedCards) {
            currentPlayer.removeCard(resolved);
            round.getDiscardPile().add(resolved);
        }
        round.setHasDiscardedThisTurn(true);
        round.setCardsDiscardedThisTurn(resolvedCards.size());

        // Check rank-match rule: if discarded cards match the previous top card rank (or both are Jokers), no draw needed
        if (previousTopCard != null && ((allJokers && previousTopCard.isJoker()) || (!allJokers && !previousTopCard.isJoker() && previousTopCard.getRank() == targetRank))) {
            round.setNeedsToDraw(false);
        } else {
            round.setNeedsToDraw(true);
            round.setTurnStartedAt(System.currentTimeMillis());
        }

        // Check if player runs out of cards - but don't end round yet, player must draw first
        if (currentPlayer.getHand().isEmpty()) {
            // Player will draw from deck on next turn, don't end round yet
            System.out.println("[discardMultipleCards] Player " + currentPlayer.getName() + " dropped all cards, will draw on next turn");
        }
    }

    public void declareTick(String gameId, String playerId) {
        Game game = activeGames.get(gameId);
        if (game == null) throw new IllegalArgumentException("Game not found");

        Round round = game.getCurrentRound();
        if (round == null || round.isRoundEnded()) {
            throw new IllegalStateException("Round is not active");
        }

        List<Player> players = game.getPlayers();
        Player currentPlayer = players.get(round.getCurrentPlayerIndex());

        if (!currentPlayer.getId().equals(playerId)) {
            throw new IllegalStateException("Not your turn!");
        }

        if (round.isHasDiscardedThisTurn()) {
            throw new IllegalStateException("Cannot declare Tick after discarding/drawing cards");
        }

        currentPlayer.setDeclaredTick(true);
        round.setTickPlayerId(playerId);
        round.setEndCondition("TICK");
        endRound(game, round);
    }

    public void endTurn(String gameId, String playerId) {
        Game game = activeGames.get(gameId);
        if (game == null) throw new IllegalArgumentException("Game not found");

        Round round = game.getCurrentRound();
        if (round == null || round.isRoundEnded()) {
            throw new IllegalStateException("Round is not active");
        }

        List<Player> players = game.getPlayers();
        Player currentPlayer = players.get(round.getCurrentPlayerIndex());

        if (!currentPlayer.getId().equals(playerId)) {
            throw new IllegalStateException("Not your turn!");
        }

        if (!round.isHasDiscardedThisTurn()) {
            throw new IllegalStateException("Must discard a card before ending turn");
        }

        // If player has 0 cards after discarding AND matched (needsToDraw = false), they get 0 points
        if (currentPlayer.getHand().isEmpty()) {
            if (!round.isNeedsToDraw()) {
                // Player matched - no draw needed, they get 0 points
                // End round when only one player remains with cards
                long activePlayersCount = getPlayersWithCardsCount(game);
                if (activePlayersCount < 2) {
                    round.setEndCondition("OUT_OF_CARDS");
                    endRound(game, round);
                    return;
                }
            } else {
                // Player didn't match - must draw first
                throw new IllegalStateException("You have no cards! You must draw before ending your turn.");
            }
        }

        if (round.isNeedsToDraw()) {
            throw new IllegalStateException("Must draw a card before ending turn");
        }

        // Reset turn state variables for the next player
        round.setHasDiscardedThisTurn(false);
        round.setNeedsToDraw(false);
        round.setFirstTurnCompleted(true);

        // Advance turn to next player (skipping any who ran out of cards)
        int nextPlayerIndex = (round.getCurrentPlayerIndex() + 1) % players.size();
        int attempts = 0;
        while (players.get(nextPlayerIndex).getHand().isEmpty() && attempts < players.size()) {
            nextPlayerIndex = (nextPlayerIndex + 1) % players.size();
            attempts++;
        }
        round.setCurrentPlayerIndex(nextPlayerIndex);
        round.setTurnStartedAt(System.currentTimeMillis());
    }

    public void finishRoundEarly(Game game, Round round, String endCondition) {
        if (game == null || round == null || round.isRoundEnded()) return;
        round.setEndCondition(endCondition);
        endRound(game, round);
    }

    private void endRound(Game game, Round round) {
        round.setRoundEnded(true);
        scoreEngine.calculateRoundScores(game, round);
        game.getRounds().add(round);

        if (game.getCurrentRoundNumber() >= game.getMaxRounds()) {
            // For last round, still show ROUND_OVER first so players can see scores
            game.setStatus(GameStatus.ROUND_OVER);
        } else {
            game.setStatus(GameStatus.ROUND_OVER);
        }
    }

    public void endGame(String gameId) {
        Game game = activeGames.get(gameId);
        if (game == null) return;
        System.out.println("[endGame] END_GAME called! Current status: " + game.getStatus() + ", currentRound=" + game.getCurrentRoundNumber());
        endGame(game);
    }

    private void endGame(Game game) {
        game.setStatus(GameStatus.GAME_OVER);

        // Find player with the minimum total score
        Player winner = null;
        int minTotalScore = Integer.MAX_VALUE;
        for (Player p : game.getPlayers()) {
            if (p.getTotalScore() < minTotalScore) {
                minTotalScore = p.getTotalScore();
                winner = p;
            }
        }

        // Check for draw - if multiple players have the same lowest score
        int drawCount = 0;
        for (Player p : game.getPlayers()) {
            if (p.getTotalScore() == minTotalScore) {
                drawCount++;
            }
        }

        // If there's a draw (more than one player with same lowest score), set winnerId to "DRAW"
        if (drawCount > 1) {
            game.setWinnerId("DRAW");
            System.out.println("[endGame] DRAW! " + drawCount + " players tied with " + minTotalScore + " points");
        } else if (winner != null) {
            game.setWinnerId(winner.getId());
            System.out.println("[endGame] Winner: " + winner.getName() + " with " + minTotalScore + " points");
        }
    }

    private List<Card> createStandardDeck() {
        List<Card> deck = new ArrayList<>();
        for (Suit suit : Suit.values()) {
            for (Rank rank : Rank.values()) {
                deck.add(new Card(suit, rank, false));
            }
        }
        // Add 2 printed Jokers
        deck.add(new Card(null, null, true));
        deck.add(new Card(null, null, true));

        // Add 20 extra cards from a second deck to increase draw pile size
        List<Card> extraDeck = new ArrayList<>();
        for (Suit suit : Suit.values()) {
            for (Rank rank : Rank.values()) {
                extraDeck.add(new Card(suit, rank, false));
            }
        }
        Collections.shuffle(extraDeck);
        deck.addAll(extraDeck.subList(0, 20));

        return deck;
    }

    public void skipEmptyHandedPlayers(Round round, List<Player> players) {
        if (players == null || players.isEmpty()) return;
        int currIndex = round.getCurrentPlayerIndex();
        int index = currIndex % players.size();
        int attempts = 0;
        while (players.get(index).getHand().isEmpty() && attempts < players.size()) {
            index = (index + 1) % players.size();
            attempts++;
        }
        round.setCurrentPlayerIndex(index);
    }

    public long getPlayersWithCardsCount(Game game) {
        if (game == null || game.getPlayers() == null) return 0;
        return game.getPlayers().stream()
                .filter(p -> p.getHand() != null && !p.getHand().isEmpty())
                .count();
    }
}
