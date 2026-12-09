/**
 * Where the work runs. With a worker (local development, or a server of your own) it is queued.
 * On Vercel there is no worker, so it runs in this function once the reply has gone out.
 */
import "server-only";
import { after } from "next/server";
import { enqueueAnalysis, enqueuePullRequest, expirePublicAnalyses, failInterrupted, runsInline } from "@changelens/db";

// Routes that call this need `maxDuration = 300`: the work shares the request's time.
function runAfterReply(work: (modules: Awaited<ReturnType<typeof load>>) => Promise<void>) {
  after(async () => {
    try {
      await work(await load());
      // No scheduler either, so old analyses are cleared out as new ones arrive.
      await expirePublicAnalyses(30);
    } catch (error) {
      console.error("Background work failed:", error);
    }
  });
}

// Loaded only when needed: the analyzer is large.
async function load() {
  const [jobs, archive] = await Promise.all([import("@changelens/worker/jobs"), import("@changelens/worker/archive")]);
  return { ...jobs, ...archive };
}

export async function startAnalysis(analysisId: string) {
  if (!runsInline()) return enqueueAnalysis(analysisId);
  runAfterReply((m) => m.processAnalysis(analysisId, { source: m.archiveSource() }));
}

export async function startPullRequest(reportId: string) {
  if (!runsInline()) return enqueuePullRequest(reportId);
  runAfterReply((m) => m.processPullRequest(reportId, { source: m.archiveSource() }));
}

/**
 * A function the platform stops cannot record its own failure. Anything still unfinished after
 * the platform's limit is closed here, so the page stops waiting.
 */
export async function closeAbandonedWork(item: { createdAt: Date }): Promise<boolean> {
  const limit = 330_000;
  if (!runsInline() || Date.now() - item.createdAt.getTime() < limit) return false;
  await failInterrupted({ olderThanMs: limit, includeQueued: true });
  return true;
}
