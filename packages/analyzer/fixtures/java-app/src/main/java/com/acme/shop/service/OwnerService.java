package com.acme.shop.service;

import com.acme.shop.model.Owner;

public interface OwnerService {
    Owner find(int id);

    void rename(int id, String name);
}
