package com.acme.shop.web;

import com.acme.shop.model.Owner;
import com.acme.shop.service.OwnerService;
import com.acme.shop.util.Paths;
import java.util.Comparator;
import java.util.List;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/owners")
public class OwnerController {
    private static final String SEARCH = "/search";
    private final OwnerService service;

    public OwnerController(OwnerService service) {
        this.service = service;
    }

    @GetMapping("/{id}")
    public Owner show(@PathVariable int id) {
        Mode mode = Mode.FAST;
        Runnable audit = () -> service.find(id);
        audit.run();
        return service.find(id);
    }

    @PostMapping
    public void rename(@RequestBody Owner owner) {
        service.rename(owner.getId(), owner.getLastName());
    }

    @RequestMapping(value = SEARCH, method = RequestMethod.GET)
    public List<Owner> search() {
        Comparator<Owner> byName = new Comparator<Owner>() {
            @Override
            public int compare(Owner a, Owner b) {
                return a.getLastName().compareTo(b.getLastName());
            }
        };
        return List.of();
    }

    @GetMapping(Paths.HEALTH)
    public String health() {
        return "ok";
    }
}
