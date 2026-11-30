package com.centinel.finai.ai.dto;

import java.math.BigDecimal;

public class CommerceExtractionItemDTO {

    private String title;
    private BigDecimal unitPrice;
    private Integer quantity;

    public CommerceExtractionItemDTO() {
    }

    public CommerceExtractionItemDTO(String title, BigDecimal unitPrice, Integer quantity) {
        this.title = title;
        this.unitPrice = unitPrice;
        this.quantity = quantity;
    }

    public String getTitle() {
        return title;
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public BigDecimal getUnitPrice() {
        return unitPrice;
    }

    public void setUnitPrice(BigDecimal unitPrice) {
        this.unitPrice = unitPrice;
    }

    public Integer getQuantity() {
        return quantity;
    }

    public void setQuantity(Integer quantity) {
        this.quantity = quantity;
    }
}
