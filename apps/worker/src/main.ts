import {
  closeDb,
  closeQueue,
  expirePublicAnalyses,
  failInterrupted,
  getQueue,
  QUEUES,
  trackEgress,
  type AnalyzeJob,
  type PullRequestJob,
} from "@changelens/db";
import { migrateDb } from "@changelens/db/migrate";
import { installEgressGuard } from "@changelens/shared";
import { gitSource } from "./git-source";
import { processAnalysis, processPullRequest } from "./jobs";
import { analyzeInSandbox } from "./sandbox";
import { seedSample } from "./seed";

async function main() {
  // From here on, the only hosts this process can reach are GitHub (and AI, if switched on).
  installEgressGuard(trackEgress);
  await migrateDb();
  await failInterrupted();
  await seedSample(analyzeInSandbox);

  const deps = { source: gitSource() };
  const queue = await getQueue("worker");
  const concurrency = Number(process.env.WORKER_CONCURRENCY) || 2;
  const options = { localConcurrency: concurrency, pollingIntervalSeconds: 0.5 };
  await queue.work<AnalyzeJob>(QUEUES.analyze, options, async ([job]) => processAnalysis(job.data.analysisId, deps));
  await queue.work<PullRequestJob>(QUEUES.pullRequest, options, async ([job]) => processPullRequest(job.data.reportId, deps));
  await queue.work(QUEUES.cleanup, async () => {
    const removed = await expirePublicAnalyses(30);
    if (removed) console.log(`Removed ${removed} expired analyses.`);
  });
  await queue.schedule(QUEUES.cleanup, "17 3 * * *");
  console.log("Worker ready.");
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    closeQueue()
      .then(closeDb)
      .finally(() => process.exit(0));
  });
}

main().catch((error) => {
  console.error("Worker failed to start:", error);
  process.exit(1);
});
