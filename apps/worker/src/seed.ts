import { fileURLToPath } from "node:url";
import { buildOverview } from "@changelens/analyzer/overview";
import { createAnalysis, latestReadyAnalysis, saveAnalysisResult, updateAnalysis, upsertRepo } from "@changelens/db";
import { SAMPLE_REPO, type AnalysisResult } from "@changelens/shared";

const SAMPLE_FOLDER = fileURLToPath(new URL("../../../packages/analyzer/fixtures/sample-app", import.meta.url));

/** The bundled example, analysed by the same engine so it opens instantly and works offline. */
export async function seedSample(analyze: (folder: string) => Promise<AnalysisResult>) {
  const repo = await upsertRepo({ ...SAMPLE_REPO, source: "sample" });
  if (await latestReadyAnalysis(repo.id)) return;
  const id = await createAnalysis({ repoId: repo.id });
  await updateAnalysis(id, { status: "running", sha: "bundled", branch: "bundled" });
  const result = await analyze(SAMPLE_FOLDER);
  // The bundled folder is not its own repository, so its history says nothing.
  result.cochanges = [];
  await saveAnalysisResult(id, result, buildOverview(result));
}
