package com.game.tickgame;

import com.game.tickgame.controller.HomeController;
import com.game.tickgame.dto.PlayerStatsDto;
import com.game.tickgame.model.*;
import com.game.tickgame.service.AiEngine;
import com.game.tickgame.service.GameEngine;
import com.game.tickgame.service.PlayerStatsService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class EngineHardeningTests {

    @Autowired
    private GameEngine gameEngine;

    @Autowired
    private AiEngine aiEngine;

    @Autowired
    private PlayerStatsService playerStatsService;

    @Autowired
    private HomeController homeController;

    @Test
    void testDiscardMultipleJokersAndMatchTopJoker() {
        Game game = gameEngine.createGame("MULTI_JOKER", 5);
        Player p1 = gameEngine.addPlayer("MULTI_JOKER", "P1", "Alice", false, null, "none", "none");
        gameEngine.addPlayer("MULTI_JOKER", "P2", "Bob", false, null, "none", "none");
        gameEngine.startNewGame("MULTI_JOKER");

        Round round = game.getCurrentRound();
        round.setCurrentPlayerIndex(0);
        round.setHasDiscardedThisTurn(false);
        round.setNeedsToDraw(false);

        Card j1 = new Card(null, null, true);
        Card j2 = new Card(null, null, true);
        Card k = new Card(Suit.SPADES, Rank.KING, false);
        p1.setHand(new ArrayList<>(List.of(j1, j2, k)));
        round.setDiscardPile(new ArrayList<>(List.of(new Card(Suit.HEARTS, Rank.ACE, true))));

        gameEngine.discardMultipleCards("MULTI_JOKER", "P1", List.of(j1, j2));
        assertFalse(round.isNeedsToDraw(), "Matching top Joker with multiple Jokers should skip draw");
        assertEquals(1, p1.getHand().size());
        gameEngine.removeGame("MULTI_JOKER");
    }

    @Test
    void testDrawPileReshufflesDiscardPileWhenMultipleDiscardsExist() {
        Game game = gameEngine.createGame("RESHUFFLE", 5);
        Player p1 = gameEngine.addPlayer("RESHUFFLE", "P1", "Alice", false, null, "none", "none");
        gameEngine.addPlayer("RESHUFFLE", "P2", "Bob", false, null, "none", "none");
        gameEngine.startNewGame("RESHUFFLE");

        Round round = game.getCurrentRound();
        round.setCurrentPlayerIndex(0);
        round.setHasDiscardedThisTurn(true);
        round.setNeedsToDraw(true);
        round.getDrawPile().clear();
        round.setDiscardPile(new ArrayList<>(List.of(
                new Card(Suit.CLUBS, Rank.FOUR, false),
                new Card(Suit.DIAMONDS, Rank.SEVEN, false),
                new Card(Suit.HEARTS, Rank.NINE, false)
        )));

        Card drawn = gameEngine.drawCard("RESHUFFLE", "P1", false);
        assertNotNull(drawn);
        assertFalse(round.isRoundEnded(), "Round should continue after reshuffling discard pile");
        assertEquals(1, round.getDiscardPile().size(), "Top discard card must stay in discard pile");
        assertEquals(1, round.getDrawPile().size(), "Remaining recycled card waits in draw pile");
        assertTrue(p1.getHand().size() >= 6);
        gameEngine.removeGame("RESHUFFLE");
    }

    @Test
    void testFinalRoundTransitionEndsGame() {
        Game game = gameEngine.createGame("FINAL_ROUND", 1);
        gameEngine.addPlayer("FINAL_ROUND", "P1", "Alice", false, null, "none", "none");
        gameEngine.addPlayer("FINAL_ROUND", "P2", "Bob", false, null, "none", "none");
        gameEngine.startNewGame("FINAL_ROUND");

        gameEngine.declareTick("FINAL_ROUND", "P1");
        assertEquals(GameStatus.ROUND_OVER, game.getStatus());

        gameEngine.startNextRound("FINAL_ROUND");
        assertEquals(GameStatus.GAME_OVER, game.getStatus());
        assertNotNull(game.getWinnerId());
        gameEngine.removeGame("FINAL_ROUND");
    }

    @Test
    void testAiDoesNotBurnPrintedJokerOnPrintedJokerMatchOrDumpTinyPairOverKing() {
        Player ai = new Player();
        ai.setId("AI1");
        ai.setAi(true);
        ai.setAiLevel(AiLevel.HARD);
        Card joker = new Card(null, null, true);
        Card a1 = new Card(Suit.SPADES, Rank.ACE, false);
        Card a2 = new Card(Suit.HEARTS, Rank.ACE, false);
        Card king = new Card(Suit.CLUBS, Rank.KING, false);
        ai.setHand(new ArrayList<>(List.of(joker, a1, a2, king)));

        Round round = new Round();
        round.setDiscardPile(new ArrayList<>(List.of(new Card(null, null, true))));

        List<Card> choice = aiEngine.chooseCardsToDiscard(ai, round);
        assertEquals(1, choice.size());
        assertEquals(Rank.KING, choice.get(0).getRank(), "AI should discard King (13) rather than 0-pt Joker or Ace pair (2)");
    }

    @Test
    void testStatsZeroLowestScorePreservedAndDeleteWorks() {
        String pid = "test_stats_zero_player";
        playerStatsService.deleteStats(pid);

        PlayerStatsDto first = new PlayerStatsDto();
        first.setPlayerId(pid);
        first.setPlayerName("Champ");
        first.setRoundsPlayed(1);
        first.setLowestRoundScore(0);
        first.setHighestRoundScore(0);
        playerStatsService.saveStats(pid, first);

        PlayerStatsDto second = new PlayerStatsDto();
        second.setPlayerId(pid);
        second.setPlayerName("Player");
        second.setRoundsPlayed(2);
        second.setLowestRoundScore(15);
        second.setHighestRoundScore(15);
        PlayerStatsDto merged = playerStatsService.saveStats(pid, second);

        assertEquals(0, merged.getLowestRoundScore(), "Valid 0-point round must not be overwritten by 15");
        assertEquals("Champ", merged.getPlayerName(), "Default 'Player' name must not overwrite custom name");
        assertTrue(playerStatsService.deleteStats(pid));
        assertNull(playerStatsService.getStats(pid));
    }

    @Test
    void testHomeRoomInviteRendersAppLauncherHtml() {
        var plain = homeController.home(null);
        assertEquals("FiveCards Backend is Running", plain.getBody());

        var invite = homeController.home("ab12cd<script>");
        String body = invite.getBody();
        assertNotNull(body);
        assertTrue(body.contains("AB12CDSCRIPT"));
        assertTrue(body.contains("fivecards://join?room=AB12CDSCRIPT"));
        assertTrue(body.contains("intent://join?room=AB12CDSCRIPT"));
    }
}
