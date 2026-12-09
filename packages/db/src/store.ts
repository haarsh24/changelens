import { and, count, desc, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import {
  ANALYZER_VERSION,
  type AnalysisResult,
  type CoChange,
  type Coverage,
  type Graph,
  type GraphEdge,
  type GraphNode,
  type ImpactReport,
  type Overview,
  type Progress,
} from "@changelens/shared";
import { getDb, newId } from "./client";
import { analyses, cochanges, edges, egress, installations, nodes, reports, repos, sessions, userRepos, users } from "./schema";

export type Repo = typeof repos.$inferSelect;
export type Analysis = typeof analyses.$inferSelect;
export type Report = typeof reports.$inferSelect;
export type User = typeof users.$inferSelect;

export const repoSlug = (owner: string, name: string) => `${owner}/${name}`.toLowerCase();

export async function upsertRepo(input: {
  owner: string;
  name: string;
  source?: "github" | "sample";
  isPrivate?: boolean;
  installationId?: number | null;
}): Promise<Repo> {
  const slug = repoSlug(input.owner, input.name);
  const changes = {
    ...(input.isPrivate === undefined ? {} : { isPrivate: input.isPrivate }),
    ...(input.installationId === undefined ? {} : { installationId: input.installationId }),
  };
  const insert = getDb()
    .insert(repos)
    .values({ id: newId(), slug, owner: input.owner, name: input.name, source: input.source ?? "github", ...changes });
  await (Object.keys(changes).length
    ? insert.onConflictDoUpdate({ target: repos.slug, set: changes })
    : insert.onConflictDoNothing());
  return (await findRepo(input.owner, input.name))!;
}

export async function findRepo(owner: string, name: string): Promise<Repo | undefined> {
  const [row] = await getDb().select().from(repos).where(eq(repos.slug, repoSlug(owner, name)));
  return row;
}

export async function getRepo(id: string): Promise<Repo | undefined> {
  const [row] = await getDb().select().from(repos).where(eq(repos.id, id));
  return row;
}

export async function updateRepo(id: string, changes: { isPrivate?: boolean; installationId?: number | null }) {
  await getDb().update(repos).set(changes).where(eq(repos.id, id));
}

export async function deleteRepo(id: string) {
  graphCache.clear();
  await getDb().delete(repos).where(eq(repos.id, id));
}

export async function createAnalysis(input: {
  repoId: string;
  ref?: string;
  subfolder?: string;
  ipHash?: string | null;
}): Promise<string> {
  const id = newId();
  await getDb().insert(analyses).values({
    id,
    repoId: input.repoId,
    ref: input.ref ?? null,
    subfolder: input.subfolder ?? "",
    ipHash: input.ipHash ?? null,
    analyzerVersion: ANALYZER_VERSION,
    progress: { stage: "queued" },
  });
  return id;
}

export async function getAnalysis(id: string): Promise<{ analysis: Analysis; repo: Repo } | undefined> {
  const [row] = await getDb()
    .select({ analysis: analyses, repo: repos })
    .from(analyses)
    .innerJoin(repos, eq(analyses.repoId, repos.id))
    .where(eq(analyses.id, id));
  return row;
}

export async function updateAnalysis(
  id: string,
  changes: Partial<Pick<Analysis, "status" | "sha" | "branch" | "sameAs" | "error">> & { progress?: Progress },
) {
  const finished = changes.status === "failed" || changes.status === "duplicate";
  await getDb()
    .update(analyses)
    .set({ ...changes, ...(finished ? { finishedAt: new Date() } : {}) })
    .where(eq(analyses.id, id));
}

/** The cache key is repo, commit, subfolder and analyzer version. */
export async function findReadyAnalysis(repoId: string, sha: string, subfolder = ""): Promise<Analysis | undefined> {
  const [row] = await getDb()
    .select()
    .from(analyses)
    .where(
      and(
        eq(analyses.repoId, repoId),
        eq(analyses.sha, sha),
        eq(analyses.subfolder, subfolder),
        eq(analyses.analyzerVersion, ANALYZER_VERSION),
        eq(analyses.status, "ready"),
      ),
    )
    .limit(1);
  return row;
}

export async function latestReadyAnalysis(repoId: string, subfolder = ""): Promise<Analysis | undefined> {
  const [row] = await getDb()
    .select()
    .from(analyses)
    .where(
      and(
        eq(analyses.repoId, repoId),
        eq(analyses.subfolder, subfolder),
        eq(analyses.analyzerVersion, ANALYZER_VERSION),
        eq(analyses.status, "ready"),
      ),
    )
    .orderBy(desc(analyses.createdAt))
    .limit(1);
  return row;
}

const batches = <T>(items: T[], size = 1000) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

export async function saveAnalysisResult(id: string, result: AnalysisResult, overview: Overview) {
  await getDb().transaction(async (tx) => {
    for (const batch of batches(result.graph.nodes)) {
      // Parameter lists and return types stay out of the database: they are code.
      await tx.insert(nodes).values(
        batch.map((n) => ({
          analysisId: id,
          id: n.id,
          kind: n.kind,
          name: n.name,
          path: n.path,
          line: n.line,
          parentId: n.parentId ?? null,
          exported: n.exported ?? null,
          sigHash: n.sigHash ?? null,
          bodyHash: n.bodyHash ?? null,
          version: n.version ?? null,
        })),
      );
    }
    for (const batch of batches(result.graph.edges)) {
      await tx.insert(edges).values(
        batch.map((e) => ({
          analysisId: id,
          fromId: e.from,
          toId: e.to,
          kind: e.kind,
          confidence: e.confidence,
          typeOnly: e.typeOnly,
          reexport: e.reexport ?? false,
          file: e.file,
          line: e.line,
        })),
      );
    }
    for (const batch of batches(result.cochanges)) {
      await tx.insert(cochanges).values(batch.map((c) => ({ analysisId: id, ...c })));
    }
    await tx
      .update(analyses)
      .set({
        status: "ready",
        coverage: result.coverage,
        stats: result.stats,
        overview,
        finishedAt: new Date(),
        progress: {
          stage: "done",
          filesFound: result.stats.files,
          filesParsed: result.stats.files,
          links: result.graph.edges.length,
        },
      })
      .where(eq(analyses.id, id));
  });
}

export interface AnalysisData {
  graph: Graph;
  cochanges: CoChange[];
  coverage: Coverage;
}

/** A ready analysis never changes, so a few graphs are kept in memory. */
const graphCache = new Map<string, AnalysisData>();
const GRAPH_CACHE_SIZE = 8;

export async function loadAnalysisData(id: string): Promise<AnalysisData | undefined> {
  const cached = graphCache.get(id);
  const db = getDb();
  const [analysis] = await db
    .select({ status: analyses.status, coverage: analyses.coverage })
    .from(analyses)
    .where(eq(analyses.id, id));
  if (analysis?.status !== "ready") {
    graphCache.delete(id);
    return undefined;
  }
  if (cached) {
    graphCache.delete(id);
    graphCache.set(id, cached);
    return cached;
  }
  const [nodeRows, edgeRows, changeRows] = await Promise.all([
    db.select().from(nodes).where(eq(nodes.analysisId, id)),
    db.select().from(edges).where(eq(edges.analysisId, id)),
    db.select().from(cochanges).where(eq(cochanges.analysisId, id)),
  ]);
  const data: AnalysisData = {
    coverage: analysis.coverage!,
    graph: {
      nodes: nodeRows.map(({ analysisId: _, ...row }) => {
        // Optional fields are absent rather than null; path and line are always present.
        const filled = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null));
        return { ...filled, path: row.path, line: row.line } as GraphNode;
      }),
      edges: edgeRows.map(({ analysisId: _, fromId, toId, ...e }) => ({ from: fromId, to: toId, ...e }) as GraphEdge),
    },
    cochanges: changeRows.map(({ analysisId: _, ...c }) => c),
  };
  graphCache.set(id, data);
  if (graphCache.size > GRAPH_CACHE_SIZE) graphCache.delete(graphCache.keys().next().value!);
  return data;
}

export async function createReport(input: {
  repoId: string;
  analysisId?: string | null;
  status?: "ready" | "pending";
  data?: ImpactReport;
  prNumber?: number;
  ipHash?: string | null;
}): Promise<string> {
  const id = newId();
  await getDb().insert(reports).values({
    id,
    repoId: input.repoId,
    analysisId: input.analysisId ?? null,
    status: input.status ?? "ready",
    stage: input.status === "pending" ? "queued" : null,
    data: input.data,
    prNumber: input.prNumber,
    ipHash: input.ipHash ?? null,
  });
  return id;
}

export async function getReport(id: string): Promise<{ report: Report; repo: Repo } | undefined> {
  const [row] = await getDb()
    .select({ report: reports, repo: repos })
    .from(reports)
    .innerJoin(repos, eq(reports.repoId, repos.id))
    .where(eq(reports.id, id));
  return row;
}

export async function updateReport(
  id: string,
  changes: Partial<Pick<Report, "status" | "stage" | "error" | "analysisId" | "data" | "ai">>,
) {
  await getDb().update(reports).set(changes).where(eq(reports.id, id));
}

/** How much anonymous work one address started in the last hour. Cache hits are free. */
export async function countRecentWork(ipHash: string): Promise<number> {
  const since = new Date(Date.now() - 60 * 60 * 1000);
  const db = getDb();
  const [a] = await db
    .select({ n: count() })
    .from(analyses)
    .where(and(eq(analyses.ipHash, ipHash), gt(analyses.createdAt, since), ne(analyses.status, "duplicate")));
  const [r] = await db
    .select({ n: count() })
    .from(reports)
    .where(and(eq(reports.ipHash, ipHash), gt(reports.createdAt, since)));
  return a.n + r.n;
}

export async function linkUserRepo(userId: string, repoId: string) {
  await getDb().insert(userRepos).values({ userId, repoId }).onConflictDoNothing();
}

export async function getUserRepo(userId: string, repoId: string) {
  const [row] = await getDb()
    .select()
    .from(userRepos)
    .where(and(eq(userRepos.userId, userId), eq(userRepos.repoId, repoId)));
  return row;
}

export async function setAiEnabled(userId: string, repoId: string, aiEnabled: boolean) {
  await getDb()
    .insert(userRepos)
    .values({ userId, repoId, aiEnabled })
    .onConflictDoUpdate({ target: [userRepos.userId, userRepos.repoId], set: { aiEnabled } });
}

/** Removes a repository from one user's list and says how many users still have it. */
export async function unlinkUserRepo(userId: string, repoId: string): Promise<number> {
  const db = getDb();
  await db.delete(userRepos).where(and(eq(userRepos.userId, userId), eq(userRepos.repoId, repoId)));
  const [left] = await db.select({ n: count() }).from(userRepos).where(eq(userRepos.repoId, repoId));
  return left.n;
}

export async function listUserRepos(userId: string) {
  const db = getDb();
  const rows = await db
    .select({ repo: repos, aiEnabled: userRepos.aiEnabled })
    .from(userRepos)
    .innerJoin(repos, eq(userRepos.repoId, repos.id))
    .where(eq(userRepos.userId, userId))
    .orderBy(desc(userRepos.createdAt));
  if (!rows.length) return [];
  const latest = await db
    .selectDistinctOn([analyses.repoId])
    .from(analyses)
    .where(and(inArray(analyses.repoId, rows.map((r) => r.repo.id)), ne(analyses.status, "duplicate")))
    .orderBy(analyses.repoId, desc(analyses.createdAt));
  return rows.map((row) => ({ ...row, analysis: latest.find((a) => a.repoId === row.repo.id) }));
}

/** Work that was running when a worker stopped would otherwise spin forever. */
export async function failInterrupted({ olderThanMs = 25 * 60 * 1000, includeQueued = false } = {}) {
  const stale = new Date(Date.now() - olderThanMs);
  const error = "The analysis was interrupted. Run it again, or choose a subfolder.";
  // With a worker, a queued item is only waiting its turn.
  const unfinished = includeQueued ? ["running", "queued"] : ["running"];
  await getDb()
    .update(analyses)
    .set({ status: "failed", error, finishedAt: new Date(), progress: { stage: "failed" } })
    .where(and(inArray(analyses.status, unfinished), lt(analyses.createdAt, stale)));
  await getDb()
    .update(reports)
    .set({ status: "failed", error })
    .where(and(eq(reports.status, "pending"), lt(reports.createdAt, stale)));
}

/** Public analyses are deleted after `days`; the bundled sample is kept. */
export async function expirePublicAnalyses(days = 30): Promise<number> {
  graphCache.clear();
  const result = await getDb()
    .delete(analyses)
    .where(
      and(
        lt(analyses.createdAt, new Date(Date.now() - days * 86_400_000)),
        sql`${analyses.repoId} in (select id from ${repos} where not is_private and source = 'github')`,
      ),
    );
  await getDb().delete(sessions).where(lt(sessions.expiresAt, new Date()));
  return result.rowCount ?? 0;
}

export async function upsertUser(githubId: number, login: string): Promise<User> {
  const [row] = await getDb()
    .insert(users)
    .values({ id: newId(), githubId, login })
    .onConflictDoUpdate({ target: users.githubId, set: { login } })
    .returning();
  return row;
}

export async function createSession(idHash: string, userId: string, token: string, expiresAt: Date) {
  await getDb().insert(sessions).values({ idHash, userId, token, expiresAt });
}

export async function findSession(idHash: string) {
  const [row] = await getDb()
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.idHash, idHash), gt(sessions.expiresAt, new Date())));
  return row;
}

export async function deleteSession(idHash: string) {
  await getDb().delete(sessions).where(eq(sessions.idHash, idHash));
}

// --- Where the data is, who has been contacted, and erasing it all -------------------------------

/** Counts one contact with a host. Best effort: a missing table or a busy database never stops the work. */
export function trackEgress(event: { host: string; blocked: boolean }): void {
  const [requests, blocked] = event.blocked ? [0, 1] : [1, 0];
  void getDb()
    .insert(egress)
    .values({ host: event.host, requests, blocked })
    .onConflictDoUpdate({
      target: egress.host,
      set: { requests: sql`${egress.requests} + ${requests}`, blocked: sql`${egress.blocked} + ${blocked}`, lastAt: sql`now()` },
    })
    .catch(() => {});
}

export async function listEgress() {
  return getDb().select().from(egress).orderBy(desc(egress.lastAt)).limit(50);
}

/** How much is stored, so that "what do you keep?" has a number for an answer. */
export async function storageFacts() {
  const db = getDb();
  const total = async (table: typeof repos | typeof analyses | typeof nodes | typeof edges | typeof reports) =>
    (await db.select({ n: count() }).from(table))[0].n;
  const [size] = (await db.execute(sql`select pg_database_size(current_database())::float8 as bytes`)).rows as { bytes: number }[];
  return {
    bytes: Math.round(size.bytes),
    counts: {
      repos: await total(repos),
      analyses: await total(analyses),
      nodes: await total(nodes),
      edges: await total(edges),
      reports: await total(reports),
    },
  };
}

/**
 * Deletes everything about the repositories that were added, the people who signed in and the
 * hosts that were contacted. The bundled sample is not anyone's data, so it stays.
 */
export async function eraseAllData() {
  return getDb().transaction(async (tx) => {
    const gone = await tx.delete(repos).where(ne(repos.source, "sample")).returning({ id: repos.id });
    // Cascades remove their analyses, nodes, edges, co-changes, reports and links to people.
    await tx.delete(users);
    await tx.delete(installations);
    await tx.delete(egress);
    return { repos: gone.length };
  });
}
