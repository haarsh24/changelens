import { randomBytes } from "node:crypto";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

// Kept on globalThis so that dev-server reloads do not open a new pool each time.
const holder = globalThis as unknown as { changelensDb?: { pool: pg.Pool; db: Db } };

/** True on Vercel (and when testing that setup): no worker, many short-lived processes. */
export const runsInline = () => !!process.env.VERCEL || process.env.ANALYSIS_MODE === "inline";

export function databaseUrl(): string {
  // Hosted database add-ons name it one way or the other.
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  return url;
}

export function getDb(): Db {
  if (!holder.changelensDb) {
    // A suspended function can wake to dead connections, so idle ones are dropped quickly there.
    const size = runsInline() ? { max: 4, idleTimeoutMillis: 5_000 } : { max: 10 };
    const pool = new pg.Pool({ connectionString: databaseUrl(), ...size });
    pool.on("error", (error) => console.error("Database connection error:", error.message));
    holder.changelensDb = { pool, db: drizzle(pool, { schema }) };
  }
  return holder.changelensDb.db;
}

export async function closeDb() {
  const current = holder.changelensDb;
  holder.changelensDb = undefined;
  await current?.pool.end();
}

/** 128 random bits: analysis and report links cannot be guessed. */
export const newId = () => randomBytes(16).toString("base64url");
