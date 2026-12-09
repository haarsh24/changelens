/**
 * We store the map, not the code: names, paths, line numbers, links and hashes.
 * Nothing here holds a line of source.
 */
import { bigint, boolean, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp } from "drizzle-orm/pg-core";
import type { Coverage, ImpactReport, Overview, Progress, Stats } from "@changelens/shared";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  githubId: bigint("github_id", { mode: "number" }).notNull().unique(),
  login: text("login").notNull(),
  createdAt: createdAt(),
});

export const sessions = pgTable("sessions", {
  /** SHA-256 of the cookie value; the cookie itself is never stored. */
  idHash: text("id_hash").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** The user's GitHub token, encrypted with SESSION_SECRET. */
  token: text("token").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const installations = pgTable("installations", {
  id: bigint("id", { mode: "number" }).primaryKey(),
  account: text("account").notNull(),
  createdAt: createdAt(),
});

export const repos = pgTable("repos", {
  id: text("id").primaryKey(),
  /** Lower-cased "owner/name". */
  slug: text("slug").notNull().unique(),
  owner: text("owner").notNull(),
  name: text("name").notNull(),
  /** "github", or "sample" for the bundled demo project. */
  source: text("source").notNull().default("github"),
  isPrivate: boolean("is_private").notNull().default(false),
  installationId: bigint("installation_id", { mode: "number" }),
  createdAt: createdAt(),
});

export const userRepos = pgTable(
  "user_repos",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    repoId: text("repo_id").notNull().references(() => repos.id, { onDelete: "cascade" }),
    /** AI is off for private repositories until this user turns it on. */
    aiEnabled: boolean("ai_enabled").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.repoId] })],
);

export const analyses = pgTable(
  "analyses",
  {
    id: text("id").primaryKey(),
    repoId: text("repo_id").notNull().references(() => repos.id, { onDelete: "cascade" }),
    ref: text("ref"),
    branch: text("branch"),
    sha: text("sha"),
    subfolder: text("subfolder").notNull().default(""),
    analyzerVersion: text("analyzer_version").notNull(),
    /** queued | running | ready | failed | duplicate */
    status: text("status").notNull().default("queued"),
    sameAs: text("same_as"),
    progress: jsonb("progress").$type<Progress>(),
    coverage: jsonb("coverage").$type<Coverage>(),
    stats: jsonb("stats").$type<Stats>(),
    overview: jsonb("overview").$type<Overview>(),
    error: text("error"),
    ipHash: text("ip_hash"),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("analyses_cache").on(t.repoId, t.sha, t.subfolder), index("analyses_ip").on(t.ipHash, t.createdAt)],
);

export const nodes = pgTable(
  "nodes",
  {
    analysisId: text("analysis_id").notNull().references(() => analyses.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    path: text("path"),
    line: integer("line"),
    parentId: text("parent_id"),
    exported: boolean("exported"),
    sigHash: text("sig_hash"),
    bodyHash: text("body_hash"),
    version: text("version"),
  },
  (t) => [primaryKey({ columns: [t.analysisId, t.id] })],
);

export const edges = pgTable(
  "edges",
  {
    analysisId: text("analysis_id").notNull().references(() => analyses.id, { onDelete: "cascade" }),
    fromId: text("from_id").notNull(),
    toId: text("to_id").notNull(),
    kind: text("kind").notNull(),
    confidence: text("confidence").notNull(),
    typeOnly: boolean("type_only").notNull(),
    reexport: boolean("reexport").notNull().default(false),
    file: text("file").notNull(),
    line: integer("line").notNull(),
  },
  (t) => [index("edges_analysis").on(t.analysisId)],
);

export const cochanges = pgTable(
  "cochanges",
  {
    analysisId: text("analysis_id").notNull().references(() => analyses.id, { onDelete: "cascade" }),
    file: text("file").notNull(),
    other: text("other").notNull(),
    count: integer("count").notNull(),
    ratio: real("ratio").notNull(),
  },
  (t) => [index("cochanges_analysis").on(t.analysisId)],
);

export const reports = pgTable(
  "reports",
  {
    id: text("id").primaryKey(),
    repoId: text("repo_id").notNull().references(() => repos.id, { onDelete: "cascade" }),
    analysisId: text("analysis_id").references(() => analyses.id, { onDelete: "cascade" }),
    /** pending | ready | failed (only pull request reports are ever pending) */
    status: text("status").notNull().default("ready"),
    stage: text("stage"),
    error: text("error"),
    prNumber: integer("pr_number"),
    data: jsonb("data").$type<ImpactReport>(),
    ai: jsonb("ai").$type<{ summary: string; whatToTest: string[] }>(),
    ipHash: text("ip_hash"),
    createdAt: createdAt(),
  },
  (t) => [index("reports_analysis").on(t.analysisId)],
);

/** Which hosts this server has contacted, and how often. Hosts only: never a path, a body or a name. */
export const egress = pgTable("egress", {
  host: text("host").primaryKey(),
  requests: integer("requests").notNull().default(0),
  blocked: integer("blocked").notNull().default(0),
  lastAt: timestamp("last_at", { withTimezone: true }).notNull().defaultNow(),
});
