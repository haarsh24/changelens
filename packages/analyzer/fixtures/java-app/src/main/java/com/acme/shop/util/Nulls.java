package com.acme.shop.util;

import org.jspecify.annotations.Nullable;

public final class Nulls {
    public static String join(String first, @Nullable Object @Nullable ... rest) {
        return first;
    }

    public static byte @Nullable [] bytes(int size) {
        return null;
    }

    public static String after() {
        return "still here";
    }
}
