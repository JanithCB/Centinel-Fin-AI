package com.centinel.finai.ai;

import com.centinel.finai.ai.dto.CommerceExtractionRequestDTO;
import com.centinel.finai.ai.dto.CommerceExtractionResponseDTO;
import com.centinel.finai.common.CurrentUserResolver;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/ai")
public class CommerceExtractionController {

    private final GeminiCommerceExtractionService extractionService;
    private final CurrentUserResolver currentUserResolver;

    public CommerceExtractionController(
            GeminiCommerceExtractionService extractionService,
            CurrentUserResolver currentUserResolver) {
        this.extractionService = extractionService;
        this.currentUserResolver = currentUserResolver;
    }

    @PostMapping("/extract-commerce-context")
    public ResponseEntity<CommerceExtractionResponseDTO> extractCommerceContext(
            @Valid @RequestBody CommerceExtractionRequestDTO request,
            Authentication authentication) {

        String userKey = resolveRateLimitKey(authentication);
        CommerceExtractionResponseDTO response = extractionService.extractCommerceContext(request, userKey);
        return ResponseEntity.ok(response);
    }

    private String resolveRateLimitKey(Authentication authentication) {
        Long userId = currentUserResolver.getCurrentUserId();
        if (userId != null) {
            return "user:" + userId;
        }
        if (authentication != null && authentication.getName() != null && !authentication.getName().isBlank()) {
            return "principal:" + authentication.getName();
        }
        return "anonymous";
    }
}
