/** A pull request report: what changed, and what it affects that the pull request did not touch. */
import type { computeImpact as ComputeImpact } from "@changelens/analyzer/impact";
import { diffGraphs } from "@changelens/analyzer/diff";
import { plural, type AnalysisResult, type ImpactReport } from "@changelens/shared";
import type { PullRequest } from "./github";

export function buildPullRequestReport(
  base: AnalysisResult,
  head: AnalysisResult,
  pr: PullRequest,
  number: number,
  computeImpact: typeof ComputeImpact,
): ImpactReport {
  const inPr = new Set(pr.files);
  const { targets, added } = diffGraphs(base.graph, head.graph, pr.files);
  const summary = { number, title: pr.title, url: pr.url, missed: 0, filesChanged: new Set(pr.files).size };

  if (!targets.length) {
    return {
      targets: [],
      verdict: "No existing function, type, route or model changed, so no effects were found. Dynamic use may not be visible.",
      risk: { level: "low", reasons: [added.length ? "Only new code was found" : "No code changes were found"] },
      affected: [],
      testsToRun: [],
      noTestsCover: [],
      blindSpots: ["Changes to configuration, styles, data and unsupported languages are not analysed."],
      nodes: {},
      pr: summary,
    };
  }

  const report = computeImpact(base.graph, targets, { cochanges: base.cochanges, coverage: base.coverage });
  for (const item of report.affected) {
    const path = report.nodes[item.nodeId]?.path;
    item.updatedInPr = !!path && inPr.has(path);
  }
  const outside = (tier: string) =>
    new Set(
      report.affected
        .filter((i) => i.tier === tier && !i.updatedInPr && report.nodes[i.nodeId]?.path)
        .map((i) => report.nodes[i.nodeId].path!),
    );
  const must = outside("must_update");
  const likely = new Set([...outside("likely")].filter((p) => !must.has(p)));
  const check = new Set([...outside("check")].filter((p) => !must.has(p) && !likely.has(p)));

  report.verdict = must.size
    ? `${plural(must.size, "file")} must change but ${must.size === 1 ? "is" : "are"} not in this pull request.`
    : likely.size
      ? `${plural(likely.size, "file")} outside this pull request ${likely.size === 1 ? "is" : "are"} likely affected.`
      : check.size
        ? `Nothing outside this pull request must change. ${plural(check.size, "file")} worth checking.`
        : "No affected files were found outside this pull request. Dynamic use may not be visible.";
  report.pr = { ...summary, missed: must.size + likely.size };
  return report;
}
