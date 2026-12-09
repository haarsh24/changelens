import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { pack, type Header } from "tar-stream";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeImpact } from "@changelens/analyzer/impact";
import type { Repo } from "@changelens/db";
import { archiveSource, safePath, SERVERLESS_LIMITS, unpack } from "../src/archive";

let origin: string;
let server: Server;
let sha: string;

const git = (...args: string[]) =>
  execFileSync("git", ["-C", origin, "-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args]);

const repo = { owner: "test", name: "shop", isPrivate: false } as Repo;

beforeAll(async () => {
  origin = await mkdtemp(join(tmpdir(), "cl-origin-"));
  git("init", "--quiet", "-b", "main");
  const files = {
    "package.json": '{ "name": "shop" }\n',
    "tsconfig.json": '{ "compilerOptions": { "paths": { "@/*": ["./web/src/*"] } } }\n',
    "web/src/users.ts": "export function getUser(id: string) {\n  return id;\n}\n",
    "web/src/orders.ts": "import { getUser } from '@/users';\nexport const listOrders = (id: string) => getUser(id);\n",
    "api/app.py": "def health():\n    return True\n",
    "assets/logo.png": "not really a picture",
  };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(origin, path)), { recursive: true });
    await writeFile(join(origin, path), content);
  }
  git("add", "-A");
  git("commit", "--quiet", "-m", "start");
  git("tag", "-a", "v1", "-m", "v1");
  sha = git("rev-parse", "HEAD").toString().trim();

  // Stands in for github.com and codeload.github.com, serving what git itself produces.
  server = createServer((request, response) => {
    if (request.url === "/test/shop.git/info/refs?service=git-upload-pack") {
      const header = "# service=git-upload-pack\n";
      const refs = execFileSync("git", ["upload-pack", "--stateless-rpc", "--advertise-refs", origin]);
      response.write(`${(header.length + 4).toString(16).padStart(4, "0")}${header}0000`);
      return response.end(refs);
    }
    if (request.url === `/test/shop/tar.gz/${sha}`) {
      return response.end(git("archive", "--format=tar.gz", `--prefix=shop-${sha}/`, sha));
    }
    response.statusCode = 404;
    response.end();
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.GITHUB_WEB_URL = url;
  process.env.GITHUB_CODELOAD_URL = url;
});

afterAll(() => {
  delete process.env.GITHUB_WEB_URL;
  delete process.env.GITHUB_CODELOAD_URL;
  server?.close();
});

const checkouts = async () => (await readdir(tmpdir())).filter((n) => n.startsWith("changelens-"));

describe("reading a repository without git", () => {
  it("resolves the default branch, a branch and an annotated tag", async () => {
    const source = archiveSource();
    expect(await source.resolve(repo)).toEqual({ sha, branch: "main" });
    expect(await source.resolve(repo, "main")).toEqual({ sha, branch: "main" });
    expect(await source.resolve(repo, "v1")).toEqual({ sha, branch: "v1" });
    await expect(source.resolve(repo, "nope")).rejects.toThrow("That branch or tag does not exist.");
    await expect(source.resolve({ ...repo, name: "missing" })).rejects.toThrow("Repository not found");
  });

  it("analyses the archive, says history is missing, and cleans up", async () => {
    const before = await checkouts();
    const result = await archiveSource().analyze(repo, sha, "");
    expect(result.stats.files).toBe(3);
    expect(result.coverage).toMatchObject({ filesTotal: 4, noHistory: true });
    const report = computeImpact(result.graph, [{ nodeId: "sym:web/src/users.ts#getUser", changeType: "signature" }], {
      coverage: result.coverage,
    });
    expect(report.affected.map((i) => i.nodeId)).toContain("sym:web/src/orders.ts#listOrders");
    expect(report.blindSpots.join(" ")).toContain("Change history was not read");
    expect(await checkouts()).toEqual(before);
  });

  it("limits itself to a subfolder, still reading the config above it", async () => {
    const result = await archiveSource().analyze(repo, sha, "web");
    expect(result.stats.files).toBe(2);
    expect(result.coverage.importsResolved).toBe(result.coverage.importsTotal);
    await expect(archiveSource().analyze(repo, sha, "nowhere")).rejects.toThrow("That subfolder does not exist");
  });

  it("gives a reason for a commit that is not there, and for a repository over the limit", async () => {
    await expect(archiveSource().analyze(repo, "0".repeat(40), "")).rejects.toThrow("That branch or commit does not exist.");
    await expect(archiveSource({ ...SERVERLESS_LIMITS, maxSourceFiles: 2 }).analyze(repo, sha, "")).rejects.toThrow(
      "The limit is 2",
    );
    await expect(archiveSource({ ...SERVERLESS_LIMITS, maxWrittenBytes: 20 }).analyze(repo, sha, "")).rejects.toThrow(
      "too large",
    );
  });
});

async function hostileArchive(entries: [Partial<Header> & { name: string }, string?][]) {
  const archive = pack();
  for (const [header, content] of entries) archive.entry(header, content ?? "");
  archive.finalize();
  const chunks: Buffer[] = [];
  for await (const chunk of archive) chunks.push(chunk as Buffer);
  return Readable.from([gzipSync(Buffer.concat(chunks))]);
}

describe("a hostile archive", () => {
  it("cannot name a path outside the folder", () => {
    for (const name of ["top/../evil.ts", "top/a/../../evil.ts", "/etc/passwd", "top/.git/config", "top/a\\b.ts", "top"]) {
      expect(safePath(name), name).toBeNull();
    }
    expect(safePath("top/src/a.ts")).toBe("src/a.ts");
  });

  it("writes only ordinary files, inside the folder", async () => {
    const outer = await mkdtemp(join(tmpdir(), "cl-unpack-"));
    const dir = join(outer, "inner");
    await mkdir(dir);
    await unpack(
      await hostileArchive([
        [{ name: "top/ok.ts" }, "export const ok = 1;\n"],
        [{ name: "top/../escaped.ts" }, "bad"],
        [{ name: "top/link", type: "symlink", linkname: "/etc" }],
        [{ name: "top/hard", type: "link", linkname: "top/ok.ts" }],
        [{ name: "top/link/inside.ts" }, "export const inside = 1;\n"],
      ]),
      dir,
    );
    expect(await readdir(outer)).toEqual(["inner"]);
    expect((await readdir(dir, { recursive: true })).sort()).toEqual(["link", "link/inside.ts", "ok.ts"]);
  });

  it("is stopped when it unpacks to far more than it should", async () => {
    const dir = await mkdtemp(join(tmpdir(), "cl-bomb-"));
    const bomb = await hostileArchive([[{ name: "top/zeros.bin" }, "0".repeat(2_000_000)]]);
    await expect(unpack(bomb, dir, "", { ...SERVERLESS_LIMITS, maxUnpackedBytes: 100_000 })).rejects.toThrow("too large");
  });
});
