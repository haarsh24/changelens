package com.acme.shop.model;

import jakarta.persistence.MappedSuperclass;

@MappedSuperclass
public abstract class BaseEntity {
    protected Integer id;

    public Integer getId() {
        return id;
    }
}
