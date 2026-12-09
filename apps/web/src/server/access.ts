import "server-only";
import { getAnalysis, getReport, loadAnalysisData, type Repo } from "@changelens/db";
import { userCanAccess } from "@changelens/worker/github";
import { HttpError, notFound } from "./http";
import { getViewer, type Viewer } from "./session";

/** Private repositories are checked against GitHub on every request, shared links included. */
export async function canView(repo: Repo, viewer?: Viewer | null): Promise<boolean> {
  if (!repo.isPrivate) return true;
  const who = viewer === undefined ? await getViewer() : viewer;
  return !!who && userCanAccess(repo.owner, repo.name, who.token);
}

export async function requireAnalysis(id: string) {
  const found = await getAnalysis(id);
  if (!found || !(await canView(found.repo))) throw notFound();
  return found;
}

export async function requireReadyAnalysis(id: string) {
  const found = await requireAnalysis(id);
  const data = found.analysis.status === "ready" ? await loadAnalysisData(id) : undefined;
  if (!data) throw new HttpError(409, "This analysis is not ready yet.");
  return { ...found, data };
}

export async function requireReport(id: string) {
  const found = await getReport(id);
  if (!found || !(await canView(found.repo))) throw notFound();
  return found;
}
