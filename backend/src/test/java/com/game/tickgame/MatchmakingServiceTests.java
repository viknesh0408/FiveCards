package com.game.tickgame;

import com.game.tickgame.service.MatchmakingService;
import com.game.tickgame.service.MatchmakingService.MatchmakingSnapshot;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
public class MatchmakingServiceTests {

    @Autowired
    private MatchmakingService matchmakingService;

    @Test
    public void testMatchmakingQueueSnapshotDequeueAndFourPlayerMatchFallback() {
        String p1 = "mm_test_p1";
        String p2 = "mm_test_p2";
        String p3 = "mm_test_p3";
        String p4 = "mm_test_p4";

        try {
            MatchmakingSnapshot snap1 = matchmakingService.enqueueAndSnapshot(p1, "Alice", "none", "fox");
            assertTrue(snap1.inQueue());
            assertEquals(1, snap1.queueSize());
            assertTrue(snap1.remainingSec() > 0 && snap1.remainingSec() <= 15);
            assertNull(snap1.matchedGameId());
            assertEquals("Alice", snap1.players().get(0).get("name"));
            assertEquals("fox", snap1.players().get(0).get("avatarPic"));

            // Dequeue cancels queue cleanly
            matchmakingService.dequeue(p1);
            MatchmakingSnapshot afterLeave = matchmakingService.getStatusSnapshot(p1);
            assertFalse(afterLeave.inQueue());
            assertEquals(0, afterLeave.queueSize());

            // 4-player fill creates match immediately and exposes matchedGameId fallback for all players
            matchmakingService.enqueueAndSnapshot(p1, "Alice", "none", "fox");
            matchmakingService.enqueueAndSnapshot(p2, "Bob", "none", "panda");
            matchmakingService.enqueueAndSnapshot(p3, "Cara", "none", "robot");
            MatchmakingSnapshot snap4 = matchmakingService.enqueueAndSnapshot(p4, "Dan", "none", "alien");

            assertFalse(snap4.inQueue());
            assertEquals(0, snap4.queueSize());
            assertNotNull(snap4.matchedGameId());
            assertEquals(snap4.matchedGameId(), matchmakingService.getStatusSnapshot(p1).matchedGameId());
            assertEquals(snap4.matchedGameId(), matchmakingService.getStatusSnapshot(p2).matchedGameId());
            assertEquals(snap4.matchedGameId(), matchmakingService.getStatusSnapshot(p3).matchedGameId());
        } finally {
            matchmakingService.dequeue(p1);
            matchmakingService.dequeue(p2);
            matchmakingService.dequeue(p3);
            matchmakingService.dequeue(p4);
        }
    }
}
