package com.centinel.finai.ai.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public class CommerceExtractionRequestDTO {

    @NotBlank(message = "url is required")
    private String url;

    @NotBlank(message = "hostname is required")
    private String hostname;

    private String pageTitle;

    private String pageModeHint;

    private String currencyHint;

    @NotBlank(message = "visibleSnapshot is required")
    @Size(max = 3000, message = "visibleSnapshot must not exceed 3000 characters")
    private String visibleSnapshot;

    public CommerceExtractionRequestDTO() {
    }

    public CommerceExtractionRequestDTO(
            String url,
            String hostname,
            String pageTitle,
            String pageModeHint,
            String currencyHint,
            String visibleSnapshot) {
        this.url = url;
        this.hostname = hostname;
        this.pageTitle = pageTitle;
        this.pageModeHint = pageModeHint;
        this.currencyHint = currencyHint;
        this.visibleSnapshot = visibleSnapshot;
    }

    public String getUrl() {
        return url;
    }

    public void setUrl(String url) {
        this.url = url;
    }

    public String getHostname() {
        return hostname;
    }

    public void setHostname(String hostname) {
        this.hostname = hostname;
    }

    public String getPageTitle() {
        return pageTitle;
    }

    public void setPageTitle(String pageTitle) {
        this.pageTitle = pageTitle;
    }

    public String getPageModeHint() {
        return pageModeHint;
    }

    public void setPageModeHint(String pageModeHint) {
        this.pageModeHint = pageModeHint;
    }

    public String getCurrencyHint() {
        return currencyHint;
    }

    public void setCurrencyHint(String currencyHint) {
        this.currencyHint = currencyHint;
    }

    public String getVisibleSnapshot() {
        return visibleSnapshot;
    }

    public void setVisibleSnapshot(String visibleSnapshot) {
        this.visibleSnapshot = visibleSnapshot;
    }
}
