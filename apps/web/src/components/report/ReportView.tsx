"use client";

import { useEffect, useRef, useState } from "react";
import { EDGE_LABEL, plural, TIER_LABEL, type AffectedItem, type ImpactReport, type Tier } from "@changelens/shared";
import type { AiExplanation, Config } from "@/lib/api-types";
import { api, ApiError, useApi } from "@/lib/client";
import { ErrorLine, KIND_LABEL, PathText, Prose, shortPath } from "../ui";
import { Evidence } from "./Evidence";

const RISK = { low: "Low", medium: "Medium", high: "High" };

function Row({
  item,
  report,
  open,
  onToggle,
}: {
  item: AffectedItem;
  report: ImpactReport;
  open: boolean;
  onToggle: () => void;
}) {
  const node = report.nodes[item.nodeId];
  const [step, setStep] = useState(0);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (open) ref.current?.scrollIntoView({ block: "nearest" });
  }, [open]);
  const current = item.path[step];

  return (
    <li ref={ref} className="border-t first:border-t-0">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-2 py-2 text-left">
        <span aria-hidden="true" className="mt-0.5 w-3 shrink-0 text-muted">
          {open ? "−" : "+"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-mono text-[13px]">{node?.name ?? item.nodeId}</span>
          <span className="block truncate text-xs text-muted" title={node?.path ? `${node.path}:${node.line}` : undefined}>
            {node?.path ? `${shortPath(node.path)}:${node.line}` : node && KIND_LABEL[node.kind]}
          </span>
        </span>
        {report.pr && (
          <span className="tag" style={item.updatedInPr ? { color: "var(--muted)" } : { borderColor: "var(--text)" }}>
            {item.updatedInPr ? "In this PR" : "Not in this PR"}
          </span>
        )}
        {item.source === "history" && <span className="tag text-muted">History</span>}
      </button>
      {open && (
        <div className="rise space-y-2 pb-3 pl-5">
          {item.note && <p className="text-xs text-muted">{item.note}</p>}
          {item.path.length > 0 && (
            <ol className="space-y-1 text-xs" aria-label="Why this is affected">
              {item.path.map((link, i) => (
                <li key={i}>
                  <button
                    type="button"
                    onClick={() => setStep(i)}
                    aria-current={i === step}
                    className={`text-left ${i === step ? "font-medium" : "text-muted"}`}
                  >
                    <span className="font-mono">{report.nodes[link.from]?.name}</span> {EDGE_LABEL[link.kind]}{" "}
                    <span className="font-mono">{report.nodes[link.to]?.name}</span>
                    {link.confidence !== "certain" && <span> · {link.confidence} match</span>}
                  </button>
                </li>
              ))}
            </ol>
          )}
          {report.analysisId && current && <Evidence analysisId={report.analysisId} file={current.file} line={current.line} />}
        </div>
      )}
    </li>
  );
}

function Paths({ title, paths, empty, copyable }: { title: string; paths: string[]; empty?: string; copyable?: boolean }) {
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!paths.length && !empty) return null;
  const shown = all ? paths : paths.slice(0, 8);
  return (
    <section>
      <h3 className="flex items-baseline gap-2 text-sm font-semibold">
        {title} <span className="font-normal text-muted">{paths.length}</span>
        {copyable && paths.length > 0 && (
          <button
            type="button"
            className="link ml-auto text-xs font-normal"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(paths.join("\n"));
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              } catch {
                // Clipboard access can be refused. The list is on screen to copy by hand.
              }
            }}
          >
            {copied ? "Copied" : "Copy list"}
          </button>
        )}
      </h3>
      {!paths.length && <p className="mt-1 text-sm text-muted">{empty}</p>}
      <ul className="mt-1 space-y-0.5">
        {shown.map((path) => (
          <li key={path} className="font-mono text-xs">
            <PathText path={path} />
          </li>
        ))}
      </ul>
      {paths.length > shown.length && (
        <button type="button" className="link mt-1 text-xs" onClick={() => setAll(true)}>
          Show all {paths.length}
        </button>
      )}
    </section>
  );
}

/** Long groups start short, so the list ends where the tests and the caveats begin. */
const GROUP_LIMIT = 8;

function TierGroup({
  tier,
  group,
  report,
  selected,
  onSelect,
}: {
  tier: Tier;
  group: AffectedItem[];
  report: ImpactReport;
  selected: string | null;
  onSelect: (nodeId: string | null) => void;
}) {
  const [all, setAll] = useState(false);
  // An item picked in the graph is never left hidden.
  const pickedBelow = group.findIndex((i) => i.nodeId === selected) >= GROUP_LIMIT;
  const shown = all || pickedBelow ? group : group.slice(0, GROUP_LIMIT);
  return (
    <section aria-label={TIER_LABEL[tier]}>
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <span aria-hidden="true" className={`tier-${tier} inline-block size-3 rounded-[3px]`} />
        {TIER_LABEL[tier]} <span className="font-normal text-muted">{group.length}</span>
      </h3>
      <ul className="mt-1">
        {shown.map((item) => (
          <Row
            key={item.nodeId}
            item={item}
            report={report}
            open={selected === item.nodeId}
            onToggle={() => onSelect(selected === item.nodeId ? null : item.nodeId)}
          />
        ))}
      </ul>
      {group.length > shown.length && (
        <button type="button" className="link mt-1 text-xs" onClick={() => setAll(true)}>
          Show {group.length - shown.length} more
        </button>
      )}
    </section>
  );
}

function Actions({ reportId, ai: saved, aiAvailable }: { reportId: string; ai: AiExplanation | null; aiAvailable: boolean }) {
  const [copied, setCopied] = useState<string | null>(null);
  const [fallback, setFallback] = useState<string | null>(null);
  const [ai, setAi] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setAi(saved);
    setFallback(null);
    setError(null);
  }, [reportId, saved]);

  async function copy(kind: string, value: () => Promise<string>) {
    let text = "";
    try {
      text = await value();
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard access can be refused: show the text to copy by hand.
      setFallback(text || "The text could not be loaded. Try again.");
    }
  }

  async function explain() {
    setBusy(true);
    setError(null);
    try {
      setAi(await api<AiExplanation>(`/api/reports/${reportId}/explain`, { method: "POST" }));
    } catch (failure) {
      setError((failure as ApiError).message);
    }
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn" onClick={() => copy("link", async () => `${location.origin}/r/${reportId}`)}>
          {copied === "link" ? "Link copied" : "Copy link"}
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => copy("md", async () => (await fetch(`/api/reports/${reportId}/markdown`)).text())}
        >
          {copied === "md" ? "Markdown copied" : "Export Markdown"}
        </button>
        {aiAvailable && !ai && (
          <button type="button" className="btn" onClick={explain} disabled={busy}>
            {busy ? "Explaining…" : "Explain with AI"}
          </button>
        )}
      </div>
      {fallback && <textarea readOnly className="field h-32 font-mono text-xs" value={fallback} onFocus={(e) => e.target.select()} />}
      {error && <ErrorLine>{error}</ErrorLine>}
      {ai && (
        <div className="rise card p-3 text-sm">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-widest text-muted">Written by AI from this report</p>
          <p>
            <Prose>{ai.summary}</Prose>
          </p>
          {ai.whatToTest.length > 0 && (
            <ul className="mt-2 list-disc pl-4">
              {ai.whatToTest.map((line) => (
                <li key={line}>
                  <Prose>{line}</Prose>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export function ReportView({
  reportId,
  report,
  ai,
  selected,
  onSelect,
}: {
  reportId: string;
  report: ImpactReport;
  ai: AiExplanation | null;
  selected: string | null;
  onSelect: (nodeId: string | null) => void;
}) {
  const { data: config } = useApi<Config>("/api/config");
  const missed = report.pr?.missed ?? 0;
  const [onlyMissed, setOnlyMissed] = useState(missed > 0);
  useEffect(() => setOnlyMissed(missed > 0), [reportId, missed]);
  const items = onlyMissed ? report.affected.filter((i) => !i.updatedInPr) : report.affected;

  return (
    <article className="space-y-5" aria-label="Impact report">
      {report.pr && (
        <p className="text-sm text-muted">
          <a href={report.pr.url} target="_blank" rel="noreferrer" className="link">
            #{report.pr.number}
          </a>{" "}
          {report.pr.title} · {plural(report.pr.filesChanged, "file")} changed
        </p>
      )}
      <h2 className="text-xl font-semibold leading-snug tracking-tight" data-testid="verdict">
        <Prose>{report.verdict}</Prose>
      </h2>

      <div className="text-sm">
        <p className="font-semibold">Risk: {RISK[report.risk.level]}</p>
        <ul className="text-muted">
          {report.risk.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </div>

      <Actions reportId={reportId} ai={ai} aiAvailable={!!config?.ai} />

      {report.pr && report.affected.some((i) => i.updatedInPr) && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyMissed} onChange={(e) => setOnlyMissed(e.target.checked)} />
          Only files not in this pull request
        </label>
      )}

      {/* What to run is the first thing anyone does with this, so it comes before the long list. */}
      <Paths
        title="Tests to run"
        paths={report.testsToRun}
        empty={report.affected.length ? "No test reaches this change." : undefined}
        copyable
      />

      {(["must_update", "likely", "check"] as Tier[]).map((tier) => {
        const group = items.filter((i) => i.tier === tier);
        if (!group.length) return null;
        return <TierGroup key={`${reportId}:${tier}`} tier={tier} group={group} report={report} selected={selected} onSelect={onSelect} />;
      })}

      <Paths title="No tests cover" paths={report.noTestsCover} />

      <section>
        <h3 className="text-sm font-semibold">May be missed</h3>
        <ul className="mt-1 space-y-0.5 text-xs text-muted">
          {report.blindSpots.map((spot) => (
            <li key={spot}>{spot}</li>
          ))}
        </ul>
      </section>
    </article>
  );
}
