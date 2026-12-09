import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "../src/proxy";

const get = (path: string, host = "changelens.example") => proxy(new NextRequest(`https://${host}${path}`, { headers: { host } }));

afterEach(() => vi.unstubAllEnvs());

describe("the lock page", () => {
  it("goes straight to the landing page when the server is open to everyone", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("ALLOW_OPEN_INSTANCE", "1");
    const response = await get("/lock?next=/repos");
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/");
    expect(new URL(response.headers.get("location")!).search).toBe("");
  });

  it("goes straight to the landing page when the server is only for this computer", async () => {
    const response = await get("/lock", "localhost:3000");
    expect(new URL(response.headers.get("location")!).pathname).toBe("/");
  });

  it("is still the way in while a password is set", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("ACCESS_PASSWORD", "a-password");
    const response = await get("/lock");
    expect(response.headers.get("location")).toBeNull();
    expect(response.status).toBe(200);
    // Everything else still sends a visitor without the password to it.
    const other = await get("/repos");
    expect(new URL(other.headers.get("location")!).pathname).toBe("/lock");
  });

  it("does not open a server that has neither a password nor been told to be open", async () => {
    vi.stubEnv("VERCEL", "1");
    expect((await get("/lock")).status).toBe(503);
    expect((await get("/")).status).toBe(503);
  });

  it("does not touch the landing page or other pages on an open server", async () => {
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("ALLOW_OPEN_INSTANCE", "1");
    expect((await get("/")).headers.get("location")).toBeNull();
    expect((await get("/repos")).headers.get("location")).toBeNull();
  });
});
