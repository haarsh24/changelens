/** Runs before the web app is built on Vercel: creates the tables and prepares the bundled sample. */
import { analyzeDirectory } from "@changelens/analyzer";
import { closeDb, databaseUrl } from "@changelens/db";
import { migrateDb } from "@changelens/db/migrate";
import { seedSample } from "../apps/worker/src/seed";

/**
 * When the build is refused, says which related settings it can see, so a misnamed or wrongly scoped variable shows up.
 * Names only, never values: this goes into a build log.
 */
function whatThisBuildCanSee(env: NodeJS.ProcessEnv = process.env): string {
  const related = Object.keys(env)
    .filter((name) => /DATABASE|POSTGRES|NEON|PGHOST|STORAGE|ACCESS_PASSWORD|ALLOW_OPEN/i.test(name))
    .sort();
  return [
    `This build runs for the "${env.VERCEL_ENV ?? "unknown"}" environment, so a variable must have that environment ticked.`,
    related.length
      ? `Related variables it can see (names only): ${related.join(", ")}.`
      : "It can see no variable whose name mentions a database, Postgres, Neon, storage or a password.",
  ].join("\n");
}

async function main() {
  // Everything this server needs before it may hold anyone's data, listed together.
  const missing: string[] = [];
  if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
    missing.push(
      "No database. In Vercel, open the project's Storage tab, create a free Neon database, connect it to this project (leave Custom Prefix empty).",
    );
  }
  if (!process.env.ACCESS_PASSWORD && process.env.ALLOW_OPEN_INSTANCE !== "1") {
    missing.push(
      "No ACCESS_PASSWORD. Add it under Settings, Environment Variables, so that only people you give the password to can open this server. (ALLOW_OPEN_INSTANCE=1 makes it public instead: use that only for public repositories.)",
    );
  }
  if (missing.length) {
    console.error(`Not ready to build:\n${missing.map((line, i) => `  ${i + 1}. ${line}`).join("\n")}\nThen redeploy.`);
    console.error(whatThisBuildCanSee());
    process.exit(1);
  }
  // Table changes go over a direct connection when the host offers one.
  process.env.DATABASE_URL = process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || databaseUrl();
  await migrateDb();
  await seedSample(analyzeDirectory);
  await closeDb();
  console.log("Database ready.");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
