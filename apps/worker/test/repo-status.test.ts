import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publicRepoStatus } from "../src/github";

let server: Server;
const before = process.env.GITHUB_API_URL;

beforeAll(async () => {
  server = createServer((request, response) => {
    const path = request.url!;
    if (path === "/repos/acme/open") return response.end(JSON.stringify({ private: false }));
    if (path === "/repos/acme/closed") return response.end(JSON.stringify({ private: true }));
    if (path === "/repos/acme/limited") return void response.writeHead(403).end("{}");
    response.writeHead(404).end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  process.env.GITHUB_API_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  if (before === undefined) delete process.env.GITHUB_API_URL;
  else process.env.GITHUB_API_URL = before;
});

describe("whether a visitor can see a repository", () => {
  it("says public for a public repository", async () => {
    expect(await publicRepoStatus("acme", "open")).toBe("public");
  });

  it("says missing for one that does not exist, and the same for one that is private", async () => {
    expect(await publicRepoStatus("acme", "nope")).toBe("missing");
    expect(await publicRepoStatus("acme", "closed")).toBe("missing");
  });

  it("says unknown when GitHub cannot answer, so a request limit never blocks anyone", async () => {
    expect(await publicRepoStatus("acme", "limited")).toBe("unknown");
    process.env.GITHUB_API_URL = "http://127.0.0.1:1";
    expect(await publicRepoStatus("acme", "open")).toBe("unknown");
  });
});
