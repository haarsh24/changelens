package com.acme.shop.service;

import static com.acme.shop.util.Strings.MAX;
import static com.acme.shop.util.Strings.slug;

import com.acme.shop.model.Owner;
import com.acme.shop.repo.OwnerRepository;
import java.util.List;
import org.springframework.stereotype.Service;

@Service
public class OwnerServiceImpl implements OwnerService {
    private final OwnerRepository repo;
    private final String region = System.getenv("SHOP_REGION");

    public OwnerServiceImpl(OwnerRepository repo) {
        this.repo = repo;
    }

    @Override
    public Owner find(int id) {
        return repo.findById(id).orElseThrow();
    }

    @Override
    public void rename(int id, String name) {
        Owner owner = find(id);
        owner.setLastName(slug(name).substring(0, MAX));
        repo.save(owner);
    }

    public List<Owner> byName(String name) {
        return repo.findByLastName(name);
    }

    String label(Owner owner) {
        return owner.getLastName();
    }

    String label(Owner owner, int width) {
        return label(owner).substring(0, width);
    }
}
