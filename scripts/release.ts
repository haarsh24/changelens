/** Runs before the web app is built on Vercel: creates the tables and prepares the bundled sample. */
import { analyzeDirectory } from "@changelens/analyzer";
import { closeDb, databaseUrl } from "@changelens/db";
import { migrateDb } from "@changelens/db/migrate";
import { seedSample } from "../apps/worker/src/seed";

async function main() {
  if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
    console.error(
      "No database. In Vercel, open the project's Storage tab, create a free Neon database, connect it to this project (leave Custom Prefix empty), then redeploy.",
    );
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
