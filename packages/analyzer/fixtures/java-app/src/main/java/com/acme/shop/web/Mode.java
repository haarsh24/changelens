package com.acme.shop.web;

public enum Mode {
    FAST, SAFE;

    boolean risky() {
        return this == FAST;
    }
}
