/** A private Postgres for local development and tests. Production uses DATABASE_URL instead. */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

export async function startPostgres(dir: string): Promise<{ url: string; stop: () => Promise<void> }> {
  await mkdir(dir, { recursive: true });
  const passwordFile = join(dir, "password");
  if (!existsSync(passwordFile)) await writeFile(passwordFile, randomBytes(18).toString("base64url"), { mode: 0o600 });
  const password = (await readFile(passwordFile, "utf8")).trim();
  const databaseDir = join(dir, "data");
  const port = await freePort();
  const postgres = new EmbeddedPostgres({
    databaseDir,
    port,
    user: "changelens",
    password,
    persistent: true,
    initdbFlags: ["--encoding=UTF8", "--locale=C"],
    // TCP on this machine only. Unix sockets break on long folder paths.
    postgresFlags: ["-c", "listen_addresses=127.0.0.1", "-c", "unix_socket_directories="],
    onLog: () => {},
    onError: (message) => {
      const text = String(message);
      if (/FATAL|PANIC/.test(text)) console.error(text.trim());
    },
  });
  const fresh = !existsSync(join(databaseDir, "PG_VERSION"));
  if (fresh) await postgres.initialise();
  await postgres.start();
  const client = postgres.getPgClient("postgres", "127.0.0.1");
  await client.connect();
  const existing = await client.query("select 1 from pg_database where datname = 'changelens'");
  await client.end();
  if (!existing.rowCount) await postgres.createDatabase("changelens");
  return {
    url: `postgres://changelens:${password}@127.0.0.1:${port}/changelens`,
    stop: () => postgres.stop(),
  };
}
