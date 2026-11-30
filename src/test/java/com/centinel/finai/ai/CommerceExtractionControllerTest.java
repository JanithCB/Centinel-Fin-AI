package com.centinel.finai.ai;

import com.centinel.finai.ai.dto.CommerceExtractionItemDTO;
import com.centinel.finai.ai.dto.CommerceExtractionRequestDTO;
import com.centinel.finai.ai.dto.CommerceExtractionResponseDTO;
import com.centinel.finai.ai.exception.AiRateLimitExceededException;
import com.centinel.finai.ai.exception.AiServiceUnavailableException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.math.BigDecimal;
import java.util.Collections;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
class CommerceExtractionControllerTest {

    @Autowired
    private WebApplicationContext context;

    private MockMvc mockMvc;
    private final ObjectMapper objectMapper = new ObjectMapper();

    @MockitoBean
    private GeminiCommerceExtractionService extractionService;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @BeforeEach
    void setup() {
        this.mockMvc = MockMvcBuilders.webAppContextSetup(context)
                .apply(springSecurity())
                .build();
    }

    private CommerceExtractionRequestDTO validRequest() {
        return new CommerceExtractionRequestDTO(
                "https://www.aliexpress.com/p/shoppingcart/index.html",
                "www.aliexpress.com",
                "Shopping Cart",
                "CART",
                "LKR",
                "Estimated total Rs.14,156.55 Checkout (2)"
        );
    }

    @Test
    void extractCommerceContext_authenticatedValidRequest_returns200() throws Exception {
        CommerceExtractionResponseDTO response = new CommerceExtractionResponseDTO();
        response.setPageType("CART");
        response.setProductOrCartTitle("AliExpress Cart (2 Selected Items)");
        response.setCurrency("LKR");
        response.setGrandTotal(new BigDecimal("14156.55"));
        response.setSubtotal(new BigDecimal("13782.09"));
        response.setShipping(new BigDecimal("374.46"));
        response.setDiscount(new BigDecimal("15087.88"));
        response.setSelectedItemCount(2);
        response.setItems(List.of(
                new CommerceExtractionItemDTO("4K Digital Camcorder", new BigDecimal("9845.01"), 1)
        ));
        response.setConfidence(0.97);
        response.setCached(false);

        when(extractionService.extractCommerceContext(any(CommerceExtractionRequestDTO.class), anyString()))
                .thenReturn(response);

        mockMvc.perform(post("/api/v1/ai/extract-commerce-context")
                        .with(jwt().jwt(j -> j.subject("child-sub-123")
                                        .claim("app_metadata", Collections.singletonMap("role", "CHILD")))
                                .authorities(new SimpleGrantedAuthority("ROLE_CHILD")))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(validRequest())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pageType").value("CART"))
                .andExpect(jsonPath("$.currency").value("LKR"))
                .andExpect(jsonPath("$.grandTotal").value(14156.55))
                .andExpect(jsonPath("$.cached").value(false))
                .andExpect(jsonPath("$.items[0].title").value("4K Digital Camcorder"));
    }

    @Test
    void extractCommerceContext_unauthenticated_returns401() throws Exception {
        mockMvc.perform(post("/api/v1/ai/extract-commerce-context")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(validRequest())))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void extractCommerceContext_snapshotExceeds3000Chars_returns400() throws Exception {
        CommerceExtractionRequestDTO oversized = validRequest();
        oversized.setVisibleSnapshot("a".repeat(3001));

        mockMvc.perform(post("/api/v1/ai/extract-commerce-context")
                        .with(jwt().jwt(j -> j.subject("child-sub-123"))
                                .authorities(new SimpleGrantedAuthority("ROLE_CHILD")))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(oversized)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.validationErrors.visibleSnapshot").exists());
    }

    @Test
    void extractCommerceContext_rateLimitExceeded_returns429() throws Exception {
        when(extractionService.extractCommerceContext(any(CommerceExtractionRequestDTO.class), anyString()))
                .thenThrow(new AiRateLimitExceededException("Rate limit exceeded."));

        mockMvc.perform(post("/api/v1/ai/extract-commerce-context")
                        .with(jwt().jwt(j -> j.subject("child-sub-123"))
                                .authorities(new SimpleGrantedAuthority("ROLE_CHILD")))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(validRequest())))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.status").value(429));
    }

    @Test
    void extractCommerceContext_unconfiguredApiKey_returns503() throws Exception {
        when(extractionService.extractCommerceContext(any(CommerceExtractionRequestDTO.class), anyString()))
                .thenThrow(new AiServiceUnavailableException("AI commerce extraction service is not configured on the server."));

        mockMvc.perform(post("/api/v1/ai/extract-commerce-context")
                        .with(jwt().jwt(j -> j.subject("child-sub-123"))
                                .authorities(new SimpleGrantedAuthority("ROLE_CHILD")))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(validRequest())))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.status").value(503));
    }
}
