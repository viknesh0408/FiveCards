package com.game.tickgame.controller;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HomeController {

    private static final String PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.yuvina.app";

    @Value("${ANDROID_SHA256_CERT_FINGERPRINT:}")
    private String androidCertFingerprint;

    @GetMapping("/status")
    public String status() {
        return "FiveCards Backend is Running";
    }

    @GetMapping("/")
    public ResponseEntity<String> home(@RequestParam(value = "room", required = false) String room) {
        if (room == null || room.isBlank()) {
            return ResponseEntity.ok()
                    .contentType(MediaType.TEXT_PLAIN)
                    .body("FiveCards Backend is Running");
        }

        String safeRoom = room.trim().toUpperCase().replaceAll("[^A-Z0-9_-]", "");
        if (safeRoom.length() > 16) {
            safeRoom = safeRoom.substring(0, 16);
        }
        if (safeRoom.isEmpty()) {
            return ResponseEntity.ok()
                    .contentType(MediaType.TEXT_PLAIN)
                    .body("FiveCards Backend is Running");
        }

        String encodedRoom = URLEncoder.encode(safeRoom, StandardCharsets.UTF_8);
        String customSchemeUrl = "fivecards://join?room=" + encodedRoom;
        String encodedPlayUrl = URLEncoder.encode(PLAY_STORE_URL, StandardCharsets.UTF_8);
        String intentUrl = "intent://join?room=" + encodedRoom
                + "#Intent;scheme=fivecards;package=com.yuvina.app;S.browser_fallback_url="
                + encodedPlayUrl + ";end";

        String html = """
                <!doctype html>
                <html lang="en">
                  <head>
                    <meta charset="UTF-8" />
                    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
                    <title>Join Room %s - Five Cards</title>
                    <meta property="og:title" content="Join Room %s on Five Cards!" />
                    <meta property="og:description" content="Tap to open Five Cards and join this multiplayer card match." />
                    <meta property="og:type" content="website" />
                    <style>
                      body {
                        margin: 0;
                        min-height: 100vh;
                        display: flex;
                        align-items: center;
                        justify-content: center;
                        padding: 20px;
                        background: radial-gradient(circle at top, #0f3a2a 0%%, #040814 70%%);
                        color: #f8fafc;
                        font-family: 'Roboto', system-ui, -apple-system, sans-serif;
                      }
                      .card {
                        width: 100%%;
                        max-width: 380px;
                        background: rgba(13, 21, 39, 0.92);
                        border: 1px solid rgba(34, 211, 238, 0.28);
                        border-radius: 22px;
                        padding: 28px 22px;
                        text-align: center;
                        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.55);
                      }
                      .badge {
                        display: inline-block;
                        padding: 5px 12px;
                        border-radius: 999px;
                        background: rgba(251, 191, 36, 0.14);
                        border: 1px solid rgba(251, 191, 36, 0.35);
                        color: #fbbf24;
                        font-size: 0.78rem;
                        font-weight: 700;
                        letter-spacing: 0.5px;
                      }
                      h1 {
                        margin: 14px 0 6px;
                        font-size: 1.55rem;
                        color: #f8fafc;
                      }
                      .room-code {
                        margin: 14px 0 18px;
                        padding: 12px 16px;
                        border-radius: 14px;
                        background: rgba(34, 211, 238, 0.08);
                        border: 1px dashed rgba(34, 211, 238, 0.45);
                        font-size: 1.75rem;
                        font-weight: 800;
                        letter-spacing: 4px;
                        color: #22d3ee;
                      }
                      p {
                        color: #cbd5e1;
                        font-size: 0.92rem;
                        line-height: 1.5;
                        margin: 0 0 22px;
                      }
                      .btn {
                        display: block;
                        width: 100%%;
                        box-sizing: border-box;
                        padding: 14px 18px;
                        border-radius: 14px;
                        font-weight: 800;
                        font-size: 1rem;
                        text-decoration: none;
                        margin-bottom: 12px;
                      }
                      .btn-primary {
                        background: linear-gradient(135deg, #22d3ee 0%%, #0891b2 100%%);
                        color: #040814;
                      }
                      .btn-secondary {
                        background: rgba(255, 255, 255, 0.06);
                        border: 1px solid rgba(255, 255, 255, 0.16);
                        color: #f8fafc;
                      }
                    </style>
                  </head>
                  <body>
                    <main class="card">
                      <span class="badge">FIVE CARDS INVITE</span>
                      <h1>Join Multiplayer Room</h1>
                      <div class="room-code">%s</div>
                      <p>Tap below to launch Five Cards and jump directly into this match.</p>
                      <a id="open-app" class="btn btn-primary" href="%s">Open in Five Cards App</a>
                      <a class="btn btn-secondary" href="%s">Get Five Cards on Google Play</a>
                    </main>
                    <script>
                      (function () {
                        var isAndroid = /Android/i.test(navigator.userAgent || '');
                        if (isAndroid) {
                          window.location.href = %s;
                        }
                      })();
                    </script>
                  </body>
                </html>
                """.formatted(
                safeRoom,
                safeRoom,
                safeRoom,
                intentUrl,
                PLAY_STORE_URL,
                "\"" + customSchemeUrl + "\""
        );

        return ResponseEntity.ok()
                .contentType(MediaType.TEXT_HTML)
                .body(html);
    }

    @GetMapping(value = {"/privacy", "/privacy.html"}, produces = MediaType.TEXT_HTML_VALUE)
    public String privacyPolicy() throws IOException {
        ClassPathResource resource = new ClassPathResource("static/privacy.html");
        return resource.getContentAsString(StandardCharsets.UTF_8);
    }

    @GetMapping(value = "/.well-known/assetlinks.json", produces = MediaType.APPLICATION_JSON_VALUE)
    public List<Map<String, Object>> assetLinks() {
        if (androidCertFingerprint == null || androidCertFingerprint.isBlank()) {
            return List.of();
        }
        List<String> fingerprints = java.util.Arrays.stream(androidCertFingerprint.split(","))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();
        return List.of(Map.of(
                "relation", List.of("delegate_permission/common.handle_all_urls"),
                "target", Map.of(
                        "namespace", "android_app",
                        "package_name", "com.yuvina.app",
                        "sha256_cert_fingerprints", fingerprints
                )
        ));
    }
}
