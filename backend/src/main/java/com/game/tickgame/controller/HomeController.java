package com.game.tickgame.controller;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class HomeController {

    @GetMapping({"/", "/status"})
    public String home() {
        return "FiveCards Backend is Running";
    }

    @GetMapping(value = {"/privacy", "/privacy.html"}, produces = MediaType.TEXT_HTML_VALUE)
    public String privacyPolicy() throws IOException {
        ClassPathResource resource = new ClassPathResource("static/privacy.html");
        return resource.getContentAsString(StandardCharsets.UTF_8);
    }
}
