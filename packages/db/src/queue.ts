import { PgBoss } from "pg-boss";
import { LIMITS } from "@changelens/shared";
import { databaseUrl } from "./client";

export const QUEUES = { analyze: "analyze", pullRequest: "pull-request", cleanup: "cleanup" } as const;

export interface AnalyzeJob {
  analysisId: string;
}
export interface PullRequestJob {
  reportId: string;
}

const holder = globalThis as unknown as { changelensBoss?: Promise<PgBoss> };

/** The worker supervises and schedules; the web app only sends. */
export function getQueue(role: "web" | "worker" = "web"): Promise<PgBoss> {
  holder.changelensBoss ??= (async () => {
    const boss = new PgBoss({
      connectionString: databaseUrl(),
      supervise: role === "worker",
      schedule: role === "worker",
    });
    boss.on("error", (error) => console.error("Job queue error:", error.message));
    await boss.start();
    for (const name of Object.values(QUEUES)) {
      // A failed analysis is reported, not silently retried. A PR job runs two analyses.
      await boss.createQueue(name, { retryLimit: 0, expireInSeconds: Math.round((LIMITS.jobTimeoutMs * 2) / 1000) + 120 });
    }
    return boss;
  })().catch((error) => {
    holder.changelensBoss = undefined;
    throw error;
  });
  return holder.changelensBoss;
}

export async function closeQueue() {
  const current = holder.changelensBoss;
  holder.changelensBoss = undefined;
  if (current) await (await current).stop({ graceful: true, timeout: 10_000 });
}

export async function enqueueAnalysis(analysisId: string) {
  await (await getQueue()).send(QUEUES.analyze, { analysisId } satisfies AnalyzeJob);
}

export async function enqueuePullRequest(reportId: string) {
  await (await getQueue()).send(QUEUES.pullRequest, { reportId } satisfies PullRequestJob);
}
