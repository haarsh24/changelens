/**
 * Starts everything on this computer: database, worker and web app.
 * `--production` serves a built app instead of the development server.
 * It listens on this computer only unless HOST says otherwise (see docs/data-boundary.md).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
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

const production = process.argv.includes("--production");
const host = process.env.HOST || "127.0.0.1";
const port = process.env.PORT || "3000";
const thisComputer = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i.test(host);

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
    process.env.CHANGELENS_STORAGE = "embedded";
  }
  // Set on purpose, so that a value from the shell cannot say the opposite.
  process.env.CHANGELENS_EXPOSED = thisComputer ? "0" : "1";
  if (!thisComputer && !process.env.ACCESS_PASSWORD && process.env.ALLOW_OPEN_INSTANCE !== "1") {
    console.warn(`HOST=${host} lets other computers in, but ACCESS_PASSWORD is not set, so the server will answer nothing.`);
  }
  // Higher than production, so local work is not cut off after three tries.
  process.env.ANON_ANALYSES_PER_HOUR ??= "100";
  process.env.NEXT_TELEMETRY_DISABLED = "1";
  await migrateDb();
  await closeDb();

  start("Worker", process.execPath, ["--import", "tsx", "apps/worker/src/main.ts"], root);
  if (production && !existsSync(join(root, "apps/web/.next/BUILD_ID"))) {
    console.log("Building the app first (one time)...");
    const built = spawnSync("npm", ["run", "build", "-w", "apps/web"], { cwd: root, stdio: "inherit", env: process.env });
    if (built.status !== 0) throw new Error("The build failed.");
  }
  start(
    "Web",
    process.execPath,
    [join(root, "node_modules/next/dist/bin/next"), production ? "start" : "dev", "-H", host, "-p", port],
    join(root, "apps/web"),
  );
  const where = thisComputer ? "this computer only" : process.env.ACCESS_PASSWORD ? "locked with a password" : "waiting for ACCESS_PASSWORD";
  console.log(`\nChangeLens: http://${thisComputer ? "localhost" : host}:${port}  (${where})\n`);
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => void stop(0));

main().catch((error) => {
  console.error(error);
  void stop(1);
});
