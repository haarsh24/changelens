/** Starts everything for local development: database, worker and web app. */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb } from "@changelens/db";
import { migrateDb } from "@changelens/db/migrate";
import { startPostgres } from "./postgres";

const root = fileURLToPath(new URL("..", import.meta.url));
if (existsSync(join(root, ".env"))) process.loadEnvFile(join(root, ".env"));

const children: ChildProcess[] = [];
let postgres: Awaited<ReturnType<typeof startPostgres>> | undefined;
let stopping = false;

async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  await Promise.all(
    children.map((child) => child.exitCode !== null || new Promise((resolve) => child.once("exit", resolve))),
  );
  await postgres?.stop();
  process.exit(code);
}

function start(name: string, command: string, args: string[], cwd: string) {
  const child = spawn(command, args, { cwd, stdio: "inherit", env: process.env });
  child.once("exit", (code) => {
    if (!stopping) console.error(`${name} stopped (${code}).`);
    void stop(code ?? 1);
  });
  children.push(child);
}

async function main() {
  if (!process.env.DATABASE_URL) {
    postgres = await startPostgres(join(root, ".data"));
    process.env.DATABASE_URL = postgres.url;
  }
  // Higher than production, so local work is not cut off after three tries.
  process.env.ANON_ANALYSES_PER_HOUR ??= "100";
  process.env.NEXT_TELEMETRY_DISABLED = "1";
  await migrateDb();
  await closeDb();

  start("Worker", process.execPath, ["--import", "tsx", "apps/worker/src/main.ts"], root);
  start("Web", process.execPath, [join(root, "node_modules/next/dist/bin/next"), "dev", "-p", process.env.PORT || "3000"], join(root, "apps/web"));
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => void stop(0));

main().catch((error) => {
  console.error(error);
  void stop(1);
});
