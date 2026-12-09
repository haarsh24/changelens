import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { computeImpact } from "@changelens/analyzer/impact";
import {
  closeDb,
  createAnalysis,
  createReport,
  deleteRepo,
  getAnalysis,
  getDb,
  getReport,
  loadAnalysisData,
  upsertRepo,
  type Repo,
} from "@changelens/db";
import { migrateDb } from "@changelens/db/migrate";
import { startPostgres } from "../../../scripts/postgres";
import { gitSource } from "../src/git-source";
import { processAnalysis, processPullRequest, type JobDeps } from "../src/jobs";

let postgres: Awaited<ReturnType<typeof startPostgres>>;
let origin: string;
let repo: Repo;
let deps: JobDeps;
let base: string;
let head: string;

const git = (...args: string[]) =>
  execFileSync("git", ["-C", origin, "-c", "user.name=test", "-c", "user.email=test@example.invalid", ...args], {
    encoding: "utf8",
  }).trim();

async function commit(files: Record<string, string>, message: string) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(origin, path)), { recursive: true });
    await writeFile(join(origin, path), content);
  }
  git("add", "-A");
  git("commit", "--quiet", "-m", message);
  return git("rev-parse", "HEAD");
}

beforeAll(async () => {
  postgres = await startPostgres(await mkdtemp(join(tmpdir(), "cl-pg-")));
  process.env.DATABASE_URL = postgres.url;
  await migrateDb();

  origin = await mkdtemp(join(tmpdir(), "cl-origin-"));
  git("init", "--quiet", "-b", "main");
  git("config", "uploadpack.allowFilter", "true");
  git("config", "uploadpack.allowAnySHA1InWant", "true");
  base = await commit(
    {
      "src/users.ts": "export function getUser(id: string): string {\n  return id;\n}\n",
      "src/orders.ts": "import { getUser } from './users';\nexport const listOrders = (id: string) => getUser(id);\n",
      "src/admin.ts": "import { getUser } from './users';\nexport const admin = () => getUser('root');\n",
    },
    "start",
  );
  git("checkout", "--quiet", "-b", "feature");
  head = await commit(
    {
      "src/users.ts": "export function getUser(id: string, org: string): string {\n  return org + id;\n}\n",
      "src/orders.ts": "import { getUser } from './users';\nexport const listOrders = (id: string) => getUser(id, 'a');\n",
    },
    "add org",
  );
  git("checkout", "--quiet", "main");

  repo = await upsertRepo({ owner: "test", name: "shop" });
  deps = {
    source: gitSource(async () => ({ url: pathToFileURL(origin).href, allowLocal: true })),
    pullRequest: async () => ({
      title: "Add organisation",
      url: "https://github.com/test/shop/pull/1",
      baseRef: "main",
      baseSha: base,
      headSha: head,
      mergeBaseSha: base,
      files: ["src/users.ts", "src/orders.ts"],
    }),
  };
});

afterAll(async () => {
  await closeDb();
  await postgres?.stop();
});

const checkouts = async () => (await readdir(tmpdir())).filter((n) => n.startsWith("changelens-"));

describe("analysis pipeline", () => {
  let first: string;

  it("clones, analyses, stores the map and deletes the checkout", async () => {
    const before = await checkouts();
    first = await createAnalysis({ repoId: repo.id });
    await processAnalysis(first, deps);

    const stored = (await getAnalysis(first))!.analysis;
    expect(stored.error).toBeNull();
    expect(stored).toMatchObject({ status: "ready", sha: base, branch: "main" });
    expect(stored.stats?.files).toBe(3);
    expect(await checkouts()).toEqual(before);

    const data = (await loadAnalysisData(first))!;
    const report = computeImpact(data.graph, [{ nodeId: "sym:src/users.ts#getUser", changeType: "signature" }]);
    const mustPaths = new Set(report.affected.filter((i) => i.tier === "must_update").map((i) => report.nodes[i.nodeId].path));
    expect([...mustPaths].sort()).toEqual(["src/admin.ts", "src/orders.ts"]);
  });

  it("stores no source code", async () => {
    const rows = await getDb().execute("select * from nodes");
    expect(JSON.stringify(rows.rows)).not.toContain("return id");
    expect(JSON.stringify(rows.rows)).not.toContain("id: string");
  });

  it("reuses the analysis of the same commit", async () => {
    const second = await createAnalysis({ repoId: repo.id });
    await processAnalysis(second, deps);
    expect((await getAnalysis(second))!.analysis).toMatchObject({ status: "duplicate", sameAs: first });
  });

  it("explains a missing branch", async () => {
    const id = await createAnalysis({ repoId: repo.id, ref: "nope" });
    await processAnalysis(id, deps);
    expect((await getAnalysis(id))!.analysis).toMatchObject({
      status: "failed",
      error: "That branch or tag does not exist.",
    });
  });

  it("downloads only the chosen subfolder", async () => {
    const id = await createAnalysis({ repoId: repo.id, subfolder: "src" });
    await processAnalysis(id, deps);
    expect((await getAnalysis(id))!.analysis).toMatchObject({ status: "ready" });
  });

  it("reports what a pull request affects but did not touch", async () => {
    const id = await createReport({ repoId: repo.id, status: "pending", prNumber: 1 });
    await processPullRequest(id, deps);
    const { report } = (await getReport(id))!;
    expect(report.error).toBeNull();
    expect(report.status).toBe("ready");
    expect(report.analysisId).toBe(first);
    expect(report.data!.verdict).toBe("1 file must change but is not in this pull request.");
    expect(report.data!.pr).toMatchObject({ missed: 1, filesChanged: 2 });
    const missed = report.data!.affected.filter((i) => i.tier === "must_update" && !i.updatedInPr);
    expect(missed.map((i) => i.nodeId)).toEqual(["sym:src/admin.ts#admin"]);
  });

  it("deleting a repository removes everything about it", async () => {
    await deleteRepo(repo.id);
    for (const table of ["analyses", "nodes", "edges", "reports"]) {
      expect((await getDb().execute(`select count(*)::int as n from ${table}`)).rows[0].n).toBe(0);
    }
  });
});
