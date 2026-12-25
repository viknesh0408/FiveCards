package com.game.tickgame.controller;

import com.game.tickgame.service.MatchmakingService;
import com.game.tickgame.service.MatchmakingService.MatchmakingSnapshot;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.Map;

/**
 * REST endpoints for the global matchmaking queue.
 *
 * POST   /api/matchmaking/join    — join the queue
 * DELETE /api/matchmaking/leave   — leave the queue (cancel search)
 * GET    /api/matchmaking/status  — poll queue position, size, countdown & match fallback
 */
@RestController
@RequestMapping("/api/matchmaking")
public class MatchmakingController {

    @Autowired
    private MatchmakingService matchmakingService;

    /**
     * Join the matchmaking queue.
     * Body (JSON): { playerId, name, avatar?, avatarPic? }
     */
    @PostMapping("/join")
    public ResponseEntity<?> joinQueue(@RequestBody Map<String, String> body) {
        String playerId = body.get("playerId");
        String name     = body.get("name");
        String avatar   = body.getOrDefault("avatar", "none");
        String avatarPic = body.getOrDefault("avatarPic", "none");

        if (playerId == null || playerId.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "playerId is required"));
        }
        if (name == null || name.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "name is required"));
        }

        MatchmakingSnapshot snapshot = matchmakingService.enqueueAndSnapshot(playerId, name, avatar, avatarPic);

        Map<String, Object> response = new HashMap<>();
        response.put("queueSize", snapshot.queueSize());
        response.put("maxPlayers", snapshot.maxPlayers());
        response.put("remainingSec", snapshot.remainingSec());
        response.put("estimatedWaitSec", snapshot.remainingSec());
        response.put("players", snapshot.players());
        if (snapshot.matchedGameId() != null) {
            response.put("matchedGameId", snapshot.matchedGameId());
        }
        return ResponseEntity.ok(response);
    }

    /**
     * Leave the matchmaking queue (cancel search).
     */
    @DeleteMapping("/leave")
    public ResponseEntity<?> leaveQueue(@RequestParam String playerId) {
        if (playerId == null || playerId.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "playerId is required"));
        }
        matchmakingService.dequeue(playerId);
        return ResponseEntity.ok(Map.of("status", "left"));
    }

    /**
     * Poll current queue status for a player.
     */
    @GetMapping("/status")
    public ResponseEntity<?> getStatus(@RequestParam String playerId) {
        if (playerId == null || playerId.isBlank()) {
            return ResponseEntity.badRequest().body(Map.of("error", "playerId is required"));
        }
        MatchmakingSnapshot snapshot = matchmakingService.getStatusSnapshot(playerId);

        Map<String, Object> response = new HashMap<>();
        response.put("inQueue", snapshot.inQueue());
        response.put("position", snapshot.position());
        response.put("queueSize", snapshot.queueSize());
        response.put("maxPlayers", snapshot.maxPlayers());
        response.put("remainingSec", snapshot.remainingSec());
        response.put("players", snapshot.players());
        if (snapshot.matchedGameId() != null) {
            response.put("matchedGameId", snapshot.matchedGameId());
        }
        return ResponseEntity.ok(response);
    }
}
