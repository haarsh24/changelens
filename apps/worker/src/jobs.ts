import { buildOverview } from "@changelens/analyzer/overview";
import { computeImpact } from "@changelens/analyzer/impact";
import {
  createAnalysis,
  findReadyAnalysis,
  getAnalysis,
  getReport,
  saveAnalysisResult,
  updateAnalysis,
  updateReport,
  updateRepo,
  type Repo,
} from "@changelens/db";
import type { Progress } from "@changelens/shared";
import { NOT_FOUND, UserError } from "./errors";
import { getPullRequest, requirePublic, type PullRequest } from "./github";
import { buildPullRequestReport } from "./pr-report";
import { privateToken, type CodeSource } from "./source";

export interface JobDeps {
  source: CodeSource;
  /** Only tests set this, to describe a pull request without asking GitHub. */
  pullRequest?: (repo: Repo, number: number) => Promise<PullRequest>;
}

function userMessage(error: unknown): string {
  if (error instanceof UserError) return error.message;
  console.error(error);
  return "The analysis failed on our side. Run it again; if it fails twice, try a subfolder.";
}

/** Keeps progress writes in order, so a late one cannot overwrite a newer one. */
function progressWriter(write: (progress: Progress) => Promise<unknown>) {
  let chain: Promise<unknown> = Promise.resolve();
  return {
    report(progress: Progress) {
      if (progress.stage === "done") return;
      chain = chain.then(() => write(progress)).catch((error) => console.error("Progress write failed:", error.message));
    },
    settled: () => chain,
  };
}

export async function processAnalysis(analysisId: string, deps: JobDeps) {
  const found = await getAnalysis(analysisId);
  if (!found || found.analysis.status !== "queued") return;
  const { analysis, repo } = found;
  const progress = progressWriter((p) => updateAnalysis(analysisId, { progress: p }));
  try {
    await updateAnalysis(analysisId, { status: "running", progress: { stage: "cloning" } });
    const { sha, branch } = await deps.source.resolve(repo, analysis.ref);

    const cached = await findReadyAnalysis(repo.id, sha, analysis.subfolder);
    if (cached) {
      await updateAnalysis(analysisId, { status: "duplicate", sameAs: cached.id, sha });
      return;
    }
    await updateAnalysis(analysisId, { sha, branch });
    const result = await deps.source.analyze(repo, sha, analysis.subfolder, progress.report);
    await progress.settled();
    await saveAnalysisResult(analysisId, result, buildOverview(result));
  } catch (error) {
    await progress.settled();
    // A public repository that can no longer be read may have been made private: hide what we have.
    if (!repo.isPrivate && error instanceof UserError && error.message === NOT_FOUND) {
      await updateRepo(repo.id, { isPrivate: true });
    }
    await updateAnalysis(analysisId, { status: "failed", error: userMessage(error), progress: { stage: "failed" } });
  }
}

export async function processPullRequest(reportId: string, deps: JobDeps) {
  const found = await getReport(reportId);
  if (!found || found.report.status !== "pending") return;
  const { report, repo } = found;
  const number = report.prNumber!;
  const stage = (value: string) => updateReport(reportId, { stage: value });
  try {
    await stage("Reading the pull request");
    let pr: PullRequest;
    if (deps.pullRequest) {
      pr = await deps.pullRequest(repo, number);
    } else {
      if (!repo.isPrivate) await requirePublic(repo.owner, repo.name);
      pr = await getPullRequest(repo.owner, repo.name, number, await privateToken(repo));
    }

    await stage("Analysing the code before the change");
    const base = await deps.source.analyze(repo, pr.mergeBaseSha, "");
    let baseId = (await findReadyAnalysis(repo.id, pr.mergeBaseSha))?.id;
    if (!baseId) {
      baseId = await createAnalysis({ repoId: repo.id, ref: pr.baseRef });
      await updateAnalysis(baseId, { status: "running", sha: pr.mergeBaseSha, branch: pr.baseRef });
      await saveAnalysisResult(baseId, base, buildOverview(base));
    }

    await stage("Analysing the code after the change");
    const head = await deps.source.analyze(repo, pr.headSha, "");

    await stage("Comparing");
    const data = buildPullRequestReport(base, head, pr, number, computeImpact);
    data.analysisId = baseId;
    data.commitSha = pr.mergeBaseSha;
    await updateReport(reportId, { status: "ready", analysisId: baseId, data, stage: null });
  } catch (error) {
    await updateReport(reportId, { status: "failed", error: userMessage(error), stage: null });
  }
}
