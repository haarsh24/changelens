import { afterEach, describe, expect, it } from "vitest";
import { EgressBlocked, installEgressGuard } from "@changelens/shared";
import { githubRemote, guardRemote, resolveRef } from "../src/git";

const holder = globalThis as unknown as { changelensEgress?: unknown };
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
  delete holder.changelensEgress;
});

function watch() {
  const events: { host: string; blocked: boolean }[] = [];
  installEgressGuard((e) => events.push(e), {});
  return events;
}

describe("git is held to the same allow-list as fetch", () => {
  it("counts a lookup or fetch from GitHub", () => {
    const events = watch();
    guardRemote(githubRemote("pallets", "itsdangerous"), ["ls-remote", "--", "x"]);
    guardRemote(githubRemote("pallets", "itsdangerous"), ["-C", "/tmp/x", "fetch", "--quiet", "origin", "main"]);
    expect(events).toEqual([
      { host: "github.com", blocked: false },
      { host: "github.com", blocked: false },
    ]);
  });

  it("does not count commands that stay on this machine", () => {
    const events = watch();
    guardRemote(githubRemote("a", "b"), ["-C", "/tmp/x", "checkout", "--detach", "FETCH_HEAD"]);
    guardRemote(githubRemote("a", "b"), ["init", "--quiet", "/tmp/x"]);
    expect(events).toEqual([]);
  });

  it("refuses any other host before git runs, and counts the refusal", async () => {
    const events = watch();
    await expect(resolveRef({ url: "https://evil.example/owner/repo.git" })).rejects.toBeInstanceOf(EgressBlocked);
    await expect(resolveRef({ url: "https://github.com.evil.example/o/r.git" }, "main")).rejects.toBeInstanceOf(EgressBlocked);
    expect(events).toEqual([
      { host: "evil.example", blocked: true },
      { host: "github.com.evil.example", blocked: true },
    ]);
  });

  it("leaves a folder on this machine alone (tests clone from one)", () => {
    const events = watch();
    expect(() => guardRemote({ url: "/tmp/some-origin", allowLocal: true }, ["fetch", "origin"])).not.toThrow();
    expect(events).toEqual([]);
  });
});
