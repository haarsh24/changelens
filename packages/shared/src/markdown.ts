import type { ImpactReport, Tier } from "./types";
import { CHANGE_LABEL, EDGE_LABEL, TIER_LABEL } from "./words";

export interface MarkdownContext {
  repo: string;
  /** Absent for the bundled sample, which has no GitHub page. */
  link?: (path: string, line?: number | null) => string;
  reportUrl?: string;
}

/** Repository names reach Markdown, so characters that would restructure it are escaped. */
const text = (value: string) => value.replace(/[\\<>[\]*_|]/g, "\\$&").replace(/[\r\n]+/g, " ");
const code = (value: string) => `\`${value.replace(/`/g, "'").replace(/[\r\n]+/g, " ")}\``;

export function reportToMarkdown(report: ImpactReport, context: MarkdownContext): string {
  const place = (path: string, line?: number | null) => {
    const label = code(line ? `${path}:${line}` : path);
    return context.link ? `[${label}](${context.link(path, line)})` : label;
  };
  const out: string[] = [`## ChangeLens: what this change affects`, ""];
  out.push(
    report.pr
      ? `**Pull request #${report.pr.number}** ${text(report.pr.title)} (${text(context.repo)})`
      : `**${text(context.repo)}** — ${report.targets
          .map((t) => `${CHANGE_LABEL[t.changeType]} ${code(report.nodes[t.nodeId]?.name ?? t.nodeId)}`)
          .join(", ")}`,
    "",
    // The verdict is our own template; its only markup is backticks around names.
    report.verdict,
    "",
    `**Risk: ${report.risk.level}** — ${report.risk.reasons.join("; ")}`,
  );

  for (const tier of ["must_update", "likely", "check"] as Tier[]) {
    const items = report.affected.filter((i) => i.tier === tier);
    if (!items.length) continue;
    out.push("", `### ${TIER_LABEL[tier]} (${items.length})`, "");
    for (const item of items) {
      const node = report.nodes[item.nodeId];
      const step = item.path[0];
      const why = step
        ? `${EDGE_LABEL[step.kind]} ${code(report.nodes[step.to]?.name ?? step.to)} at ${place(step.file, step.line)}`
        : text(item.note ?? "");
      const tag = report.pr ? (item.updatedInPr ? " _(file is in this PR)_" : " **(not in this PR)**") : "";
      out.push(`- [ ] ${code(node?.name ?? item.nodeId)} — ${why}${tag}`);
    }
  }
  if (report.testsToRun.length) out.push("", "### Tests to run", "", ...report.testsToRun.map((p) => `- ${place(p)}`));
  if (report.noTestsCover.length) out.push("", "### No test reaches", "", ...report.noTestsCover.map((p) => `- ${place(p)}`));
  out.push("", "### May be missed", "", ...report.blindSpots.map((s) => `- ${s}`));
  if (context.reportUrl) out.push("", `[Open this report](${context.reportUrl})`);
  return out.join("\n") + "\n";
}
