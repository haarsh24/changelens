/**
 * The whole app for the browser tests: a throwaway database, the worker, the built web app, and local
 * stand-ins for GitHub and the AI service, so the tests need no network and no keys.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createCipheriv, createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeDirectory } from "@changelens/analyzer";
import { computeImpact } from "@changelens/analyzer/impact";
import { buildOverview } from "@changelens/analyzer/overview";
import * as db from "@changelens/db";
import { migrateDb } from "@changelens/db/migrate";
import { startPostgres } from "./postgres";

const root = fileURLToPath(new URL("..", import.meta.url));
const sample = join(root, "packages/analyzer/fixtures/sample-app");
export const SEED_FILE = join(root, "node_modules/.cache/changelens-e2e.json");

function listen(handler: Parameters<typeof createServer>[1]): Promise<{ server: Server; url: string }> {
  const server = createServer(handler);
  return new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` })),
  );
}

/** Only Alice's token can see the private repository. */
const fakeGitHub = () =>
  listen(async (request, response) => {
    const allowed = request.headers.authorization === "Bearer token-alice";
    const url = new URL(request.url!, "http://github.invalid");
    if (allowed && url.pathname === "/repos/acme/secret") {
      return response.setHeader("content-type", "application/json").end(JSON.stringify({ private: true, default_branch: "main" }));
    }
    const file = url.pathname.match(/^\/repos\/acme\/secret\/contents\/(src\/[\w./-]+)$/)?.[1];
    if (allowed && file && !file.includes("..")) return response.end(await readFile(join(sample, file), "utf8"));
    response.statusCode = 404;
    response.end("{}");
  });

const fakeAi = () =>
  listen((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      const body = JSON.parse(raw) as { system: string; messages: { content: string }[] };
      const input = body.messages[0]!.content;
      const answer = body.system.includes("plans to make") || body.system.includes("plan to make") || input.startsWith("<request>")
        ? { targets: [{ ref: input.match(/^(n\d+) \| function \| getUser \|/m)?.[1] ?? "n0", change_type: "signature", reason: "Loads a user" }] }
        : { summary: "`listOrders` calls `getUser`, so it needs the new argument.", what_to_test: ["Run `tests/users.test.ts`."] };
      response.setHeader("content-type", "application/json").end(
        JSON.stringify({
          id: "msg_e2e",
          type: "message",
          role: "assistant",
          model: "claude-opus-5-5",
          stop_reason: "end_turn",
          usage: { input_tokens: 1, output_tokens: 1 },
          content: [{ type: "text", text: JSON.stringify(answer) }],
        }),
      );
    });
  });

/** The same sealing the web app uses for a signed-in user's GitHub token. */
function seal(secret: string, text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", createHash("sha256").update(secret).digest(), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString("base64url")).join(".");
}

async function seedPrivate(secret: string) {
  const people = { alice: 1, bob: 2 };
  const ids: Record<string, string> = {};
  for (const [login, githubId] of Object.entries(people)) {
    const user = await db.upsertUser(githubId, login);
    ids[login] = user.id;
    const hash = createHash("sha256").update(`${login}-session`).digest("hex");
    await db.createSession(hash, user.id, seal(secret, `token-${login}`), new Date(Date.now() + 3_600_000));
  }
  const repo = await db.upsertRepo({ owner: "acme", name: "secret", isPrivate: true, installationId: 7 });
  await db.linkUserRepo(ids.alice!, repo.id);

  const result = await analyzeDirectory(sample);
  const analysisId = await db.createAnalysis({ repoId: repo.id });
  const sha = "a".repeat(40);
  await db.updateAnalysis(analysisId, { status: "running", sha, branch: "main" });
  await db.saveAnalysisResult(analysisId, result, buildOverview(result));
  const report = computeImpact(result.graph, [{ nodeId: "sym:src/lib/users.ts#getUser", changeType: "signature" }]);
  report.analysisId = analysisId;
  report.commitSha = sha;
  const reportId = await db.createReport({ repoId: repo.id, analysisId, data: report });
  await mkdir(join(root, "node_modules/.cache"), { recursive: true });
  await writeFile(SEED_FILE, JSON.stringify({ analysisId, reportId, repoId: repo.id }));
}

async function main() {
  const dir = await mkdtemp(join(tmpdir(), "changelens-e2e-"));
  const postgres = await startPostgres(dir);
  const [github, ai] = await Promise.all([fakeGitHub(), fakeAi()]);
  const secret = randomBytes(30).toString("base64url");
  const children: ChildProcess[] = [];

  let stopping = false;
  const stop = async (code: number) => {
    if (stopping) return;
    stopping = true;
    for (const child of children) child.kill("SIGTERM");
    await Promise.all(children.map((c) => c.exitCode !== null || new Promise((done) => c.once("exit", done))));
    github.server.close();
    ai.server.close();
    await db.closeDb();
    await postgres.stop();
    await rm(dir, { recursive: true, force: true });
    process.exit(code);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => void stop(0));

  Object.assign(process.env, {
    DATABASE_URL: postgres.url,
    GITHUB_API_URL: github.url,
    GITHUB_RAW_URL: github.url,
    GITHUB_APP_ID: "1",
    GITHUB_APP_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    GITHUB_APP_CLIENT_ID: "e2e-client",
    GITHUB_APP_CLIENT_SECRET: "e2e-secret",
    SESSION_SECRET: secret,
    ANTHROPIC_API_KEY: "e2e-not-a-real-key",
    ANTHROPIC_BASE_URL: ai.url,
    NEXT_TELEMETRY_DISABLED: "1",
    CHANGELENS_EXPOSED: "0",
  });
  // A real token on this machine must not reach the stand-in.
  delete process.env.GITHUB_TOKEN;
  delete process.env.ANTHROPIC_AUTH_TOKEN;

  await migrateDb();
  await seedPrivate(secret);

  const start = (args: string[], cwd: string) => {
    const child = spawn(process.execPath, args, { cwd, stdio: "inherit", env: process.env });
    child.once("exit", (code) => void stop(code ?? 1));
    children.push(child);
  };
  start(["--import", "tsx", "apps/worker/src/main.ts"], root);
  start([join(root, "node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", process.env.E2E_PORT || "3100"], join(root, "apps/web"));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
