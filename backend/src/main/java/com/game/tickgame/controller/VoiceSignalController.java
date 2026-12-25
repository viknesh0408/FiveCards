package com.game.tickgame.controller;

import com.game.tickgame.model.Game;
import com.game.tickgame.service.GameEngine;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.messaging.handler.annotation.DestinationVariable;
import org.springframework.messaging.handler.annotation.MessageMapping;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.springframework.stereotype.Controller;

import java.util.Map;

/**
 * Relay-only WebRTC signaling controller.
 *
 * The server never processes audio — it simply forwards small JSON packets
 * (SDP offers/answers and ICE candidates) between peers so they can establish
 * a direct WebRTC connection for voice chat.
 *
 * Message flow:
 *   Client A → /app/game/{gameId}/voice/signal → server
 *           → /topic/game/{gameId}/voice/{targetPlayerId} → Client B
 */
@Controller
public class VoiceSignalController {

    @Autowired
    private SimpMessagingTemplate messagingTemplate;

    @Autowired
    private GameEngine gameEngine;

    /**
     * Relay a WebRTC signaling message to a specific player.
     *
     * Expected payload keys:
     *   - type         : "offer" | "answer" | "ice-candidate"
     *   - fromPlayerId : sender's player ID
     *   - targetPlayerId : recipient's player ID
     *   - sdp           : SDP string (for offer/answer)
     *   - candidate     : ICE candidate object (for ice-candidate)
     */
    @MessageMapping("/game/{gameId}/voice/signal")
    public void relayVoiceSignal(
            @DestinationVariable String gameId,
            Map<String, Object> payload) {

        if (payload == null || gameId == null) {
            return;
        }

        Object rawTarget = payload.get("targetPlayerId");
        Object rawSender = payload.get("fromPlayerId");
        if (!(rawTarget instanceof String) || ((String) rawTarget).isEmpty()) {
            return; // Invalid message — drop silently
        }
        if (!(rawSender instanceof String) || ((String) rawSender).isEmpty()) {
            return;
        }
        String targetPlayerId = (String) rawTarget;
        String senderPlayerId = (String) rawSender;
        if (targetPlayerId.equals(senderPlayerId)) {
            return; // Ignore self-targeted signal
        }

        Game game = gameEngine.getGame(gameId);
        if (game == null || game.getPlayerById(senderPlayerId) == null || game.getPlayerById(targetPlayerId) == null) {
            return; // Drop signals for unknown rooms or non-participants
        }

        // Forward the entire payload to the target player's private voice topic
        messagingTemplate.convertAndSend(
                "/topic/game/" + gameId + "/voice/" + targetPlayerId,
                (Object) payload
        );
    }
}
