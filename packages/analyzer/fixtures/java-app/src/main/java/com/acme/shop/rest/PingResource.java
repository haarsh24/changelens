package com.acme.shop.rest;

import jakarta.ws.rs.GET;
import jakarta.ws.rs.Path;

@Path("/ping")
public class PingResource {
    @GET
    @Path("/{n}")
    public String ping() {
        return "pong";
    }
}
