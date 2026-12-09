import "server-only";
import type { Analysis, Repo } from "@changelens/db";
import type { AnalysisInfo, RepoInfo } from "@/lib/api-types";

export function repoInfo(repo: Repo): RepoInfo {
  const sample = repo.source === "sample";
  return {
    id: repo.id,
    owner: repo.owner,
    name: repo.name,
    label: sample ? "Sample shop (bundled)" : `${repo.owner}/${repo.name}`,
    isPrivate: repo.isPrivate,
    source: sample ? "sample" : "github",
    url: sample ? null : `https://github.com/${repo.owner}/${repo.name}`,
  };
}

export function analysisInfo(analysis: Analysis, repo: Repo): AnalysisInfo {
  return {
    id: analysis.id,
    status: analysis.status as AnalysisInfo["status"],
    sameAs: analysis.sameAs,
    progress: analysis.progress,
    error: analysis.error,
    ref: analysis.ref,
    branch: analysis.branch,
    sha: analysis.sha,
    subfolder: analysis.subfolder,
    createdAt: analysis.createdAt.toISOString(),
    repo: repoInfo(repo),
  };
}
