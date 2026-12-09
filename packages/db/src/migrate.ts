/** Kept apart from the client so the web bundle never pulls in the migrator. */
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { getDb } from "./client";

export async function migrateDb() {
  await migrate(getDb(), { migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)) });
}
