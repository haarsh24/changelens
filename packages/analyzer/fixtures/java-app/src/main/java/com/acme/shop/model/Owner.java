package com.acme.shop.model;

import jakarta.persistence.Entity;

@Entity
public class Owner extends BaseEntity {
    private String lastName;

    public String getLastName() {
        return lastName;
    }

    public void setLastName(String lastName) {
        this.lastName = lastName;
    }
}
