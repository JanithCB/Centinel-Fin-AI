package com.centinel.finai.ai.dto;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;

public class CommerceExtractionResponseDTO {

    private String pageType;
    private String productOrCartTitle;
    private String currency;
    private BigDecimal grandTotal;
    private BigDecimal subtotal;
    private BigDecimal shipping;
    private BigDecimal discount;
    private Integer selectedItemCount;
    private List<CommerceExtractionItemDTO> items = new ArrayList<>();
    private Double confidence;
    private boolean cached;

    public CommerceExtractionResponseDTO() {
    }

    public CommerceExtractionResponseDTO copyWithCached(boolean cachedFlag) {
        CommerceExtractionResponseDTO copy = new CommerceExtractionResponseDTO();
        copy.setPageType(this.pageType);
        copy.setProductOrCartTitle(this.productOrCartTitle);
        copy.setCurrency(this.currency);
        copy.setGrandTotal(this.grandTotal);
        copy.setSubtotal(this.subtotal);
        copy.setShipping(this.shipping);
        copy.setDiscount(this.discount);
        copy.setSelectedItemCount(this.selectedItemCount);
        copy.setItems(this.items != null ? new ArrayList<>(this.items) : new ArrayList<>());
        copy.setConfidence(this.confidence);
        copy.setCached(cachedFlag);
        return copy;
    }

    public String getPageType() {
        return pageType;
    }

    public void setPageType(String pageType) {
        this.pageType = pageType;
    }

    public String getProductOrCartTitle() {
        return productOrCartTitle;
    }

    public void setProductOrCartTitle(String productOrCartTitle) {
        this.productOrCartTitle = productOrCartTitle;
    }

    public String getCurrency() {
        return currency;
    }

    public void setCurrency(String currency) {
        this.currency = currency;
    }

    public BigDecimal getGrandTotal() {
        return grandTotal;
    }

    public void setGrandTotal(BigDecimal grandTotal) {
        this.grandTotal = grandTotal;
    }

    public BigDecimal getSubtotal() {
        return subtotal;
    }

    public void setSubtotal(BigDecimal subtotal) {
        this.subtotal = subtotal;
    }

    public BigDecimal getShipping() {
        return shipping;
    }

    public void setShipping(BigDecimal shipping) {
        this.shipping = shipping;
    }

    public BigDecimal getDiscount() {
        return discount;
    }

    public void setDiscount(BigDecimal discount) {
        this.discount = discount;
    }

    public Integer getSelectedItemCount() {
        return selectedItemCount;
    }

    public void setSelectedItemCount(Integer selectedItemCount) {
        this.selectedItemCount = selectedItemCount;
    }

    public List<CommerceExtractionItemDTO> getItems() {
        return items;
    }

    public void setItems(List<CommerceExtractionItemDTO> items) {
        this.items = items != null ? items : new ArrayList<>();
    }

    public Double getConfidence() {
        return confidence;
    }

    public void setConfidence(Double confidence) {
        this.confidence = confidence;
    }

    public boolean isCached() {
        return cached;
    }

    public void setCached(boolean cached) {
        this.cached = cached;
    }
}
