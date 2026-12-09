package com.acme.shop.service;

import com.acme.shop.model.Owner;
import com.acme.shop.repo.OwnerRepository;

class OwnerServiceTest {
    private OwnerServiceImpl service;

    void findsAnOwner(OwnerRepository repo) {
        service = new OwnerServiceImpl(repo);
        Owner owner = service.find(1);
        service.rename(1, "Ada");
    }
}
