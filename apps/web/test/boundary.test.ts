import { describe, expect, it } from "vitest";
import {
  accessMode,
  checkAccessToken,
  exposed,
  hostAllowed,
  isLoopbackHost,
  makeAccessToken,
  passwordMatches,
} from "../src/server/boundary";

describe("who may reach the server", () => {
  it("answers this computer only by default", () => {
    expect(exposed({})).toBe(false);
    expect(accessMode({})).toBe("this-computer");
  });

  it("is exposed on Vercel, or when started with a HOST that is not this computer", () => {
    expect(exposed({ VERCEL: "1" })).toBe(true);
    expect(exposed({ CHANGELENS_EXPOSED: "1" })).toBe(true);
    expect(exposed({ CHANGELENS_EXPOSED: "0" })).toBe(false);
  });

  it("answers nothing when exposed with no password and no say-so", () => {
    expect(accessMode({ VERCEL: "1" })).toBe("unconfigured");
    expect(accessMode({ CHANGELENS_EXPOSED: "1", ALLOW_OPEN_INSTANCE: "0" })).toBe("unconfigured");
  });

  it("is locked when exposed with a password, and open only when told to be", () => {
    expect(accessMode({ VERCEL: "1", ACCESS_PASSWORD: "x" })).toBe("password");
    expect(accessMode({ VERCEL: "1", ALLOW_OPEN_INSTANCE: "1" })).toBe("open");
    // A password wins over the open flag.
    expect(accessMode({ VERCEL: "1", ACCESS_PASSWORD: "x", ALLOW_OPEN_INSTANCE: "1" })).toBe("password");
  });

  it("does not let a password or the open flag unlock a server that is only on this computer", () => {
    expect(accessMode({ ACCESS_PASSWORD: "x" })).toBe("this-computer");
    expect(accessMode({ ALLOW_OPEN_INSTANCE: "1" })).toBe("this-computer");
  });
});

describe("Host header (DNS rebinding)", () => {
  it.each(["localhost", "localhost:3000", "127.0.0.1:3000", "127.0.0.1", "[::1]:3000", "[::1]", "LOCALHOST:3100", "127.1.2.3"])(
    "allows %s",
    (host) => expect(hostAllowed(host)).toBe(true),
  );

  it.each([
    null,
    "",
    "evil.example",
    "evil.example:3000",
    "localhost.evil.example",
    "127.0.0.1.evil.example",
    "192.168.1.20:3000",
    "0.0.0.0:3000",
    "localhost@evil.example",
    "[::2]:3000",
  ])("refuses %s", (host) => expect(hostAllowed(host)).toBe(false));

  it("knows loopback names", () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("::1")).toBe(true);
    expect(isLoopbackHost("10.0.0.1")).toBe(false);
  });
});

describe("password lock", () => {
  it("accepts a fresh token for the same password", async () => {
    const token = await makeAccessToken("correct horse");
    expect(await checkAccessToken("correct horse", token)).toBe(true);
  });

  it("rejects a token for a different password, so changing the password locks everyone out", async () => {
    const token = await makeAccessToken("correct horse");
    expect(await checkAccessToken("another password", token)).toBe(false);
  });

  it("rejects an expired token", async () => {
    const issued = Date.now() - 13 * 3_600_000;
    const token = await makeAccessToken("pw", issued);
    expect(await checkAccessToken("pw", token)).toBe(false);
  });

  it("rejects a token whose expiry was edited", async () => {
    const [, signature] = (await makeAccessToken("pw")).split(".");
    const forged = `${Date.now() + 10 * 365 * 24 * 3_600_000}.${signature}`;
    expect(await checkAccessToken("pw", forged)).toBe(false);
  });

  it.each(["", "garbage", "1.2.3", "abc.def", `${Date.now() + 1000}.${"0".repeat(63)}`, `${Date.now() + 1000}.${"g".repeat(64)}`])(
    "rejects malformed token %j",
    async (token) => expect(await checkAccessToken("pw", token)).toBe(false),
  );

  it("compares passwords exactly", async () => {
    expect(await passwordMatches("secret", "secret")).toBe(true);
    expect(await passwordMatches("secret", "secret ")).toBe(false);
    expect(await passwordMatches("", "secret")).toBe(false);
    expect(await passwordMatches("a".repeat(5000), "secret")).toBe(false);
  });
});
