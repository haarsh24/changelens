package com.acme.shop.util;

public final class Strings {
    public static final int MAX = 40;

    private Strings() {}

    public static String slug(String value) {
        return value.toLowerCase().replace(' ', '-');
    }
}
