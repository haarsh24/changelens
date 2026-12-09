"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { changeTypesFor, CHANGE_LABEL, type ChangeType, type ImpactReport, type Overview } from "@changelens/shared";
import type { AnalysisInfo, Candidate, Config, NodeDetails } from "@/lib/api-types";
import { api, ApiError, useApi } from "@/lib/client";
import { ImpactGraph } from "../report/ImpactGraph";
import { ReportView } from "../report/ReportView";
import { ErrorLine, KIND_LABEL, Loading, Message, shortPath } from "../ui";
import { NodeSearch } from "./NodeSearch";

type Result = { reportId: string; report: ImpactReport };

/** One request per question, so a re-render never saves a second copy of the same report. */
const asked = new Map<string, Promise<Result>>();

function ask(analysisId: string, nodeId: string, changeType: ChangeType): Promise<Result> {
  const key = JSON.stringify([analysisId, nodeId, changeType]);
  let pending = asked.get(key);
  if (!pending) {
    pending = api<Result>(`/api/analyses/${analysisId}/impact`, { body: { targets: [{ nodeId, changeType }] } });
    pending.catch(() => asked.delete(key));
    asked.set(key, pending);
  }
  return pending;
}

function PullRequest({ analysisId, repo }: { analysisId: string; repo: AnalysisInfo["repo"] }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      className="space-y-2"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const { reportId } = await api<{ reportId: string }>(`/api/analyses/${analysisId}/impact/pr`, { body: { url: url.trim() } });
          router.push(`/r/${reportId}`);
        } catch (failure) {
          setError((failure as ApiError).message);
          setBusy(false);
        }
      }}
    >
      <label className="block text-sm font-semibold" htmlFor="pr-url">
        Check a pull request
      </label>
      <input
        id="pr-url"
        className="field font-mono text-xs"
        placeholder={`github.com/${repo.owner}/${repo.name}/pull/12`}
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <button className="btn w-full" disabled={busy || !url.trim()}>
        {busy ? "Starting…" : "Check it"}
      </button>
      {error && <ErrorLine>{error}</ErrorLine>}
    </form>
  );
}

function Describe({ analysisId, isPrivate, onTarget }: { analysisId: string; isPrivate: boolean; onTarget: (nodeId: string, type: ChangeType) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<Candidate[] | null>(null);

  return (
    <form
      className="space-y-2"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        setCandidates(null);
        try {
          const result = await api<{ candidates: Candidate[] }>(`/api/analyses/${analysisId}/impact/describe`, { body: { text: text.trim() } });
          setCandidates(result.candidates);
        } catch (failure) {
          setError((failure as ApiError).message);
        }
        setBusy(false);
      }}
    >
      <label className="block text-sm font-semibold" htmlFor="describe">
        Describe the change <span className="font-normal text-muted">AI</span>
      </label>
      <textarea
        id="describe"
        className="field min-h-20"
        maxLength={600}
        placeholder="Users will belong to an organisation"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {isPrivate && <p className="text-xs text-muted">Names of matching files and functions are sent to the AI provider.</p>}
      <button className="btn w-full" disabled={busy || !text.trim()}>
        {busy ? "Looking…" : "Find what to change"}
      </button>
      {error && <ErrorLine>{error}</ErrorLine>}
      {candidates && !candidates.length && <p className="text-sm text-muted">No matching code. Search for it by name above.</p>}
      {!!candidates?.length && (
        <div className="rise">
          <p className="text-xs text-muted">Suggested by AI. Pick one to run the analysis.</p>
          <ul>
            {candidates.map((candidate) => (
              <li key={candidate.node.id} className="border-t first:border-t-0">
                <button type="button" className="w-full py-2 text-left" onClick={() => onTarget(candidate.node.id, candidate.changeType)}>
                  <span className="block truncate font-mono text-[13px]">{candidate.node.name}</span>
                  <span className="block text-xs text-muted">
                    {CHANGE_LABEL[candidate.changeType]} · {candidate.reason}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}

function Start({ analysisId, onTarget }: { analysisId: string; onTarget: (nodeId: string) => void }) {
  const { data } = useApi<Overview>(`/api/analyses/${analysisId}/overview`);
  return (
    <Message
      title="Pick something to change"
      action={
        <div className="flex flex-wrap justify-center gap-2">
          {data?.riskiest.slice(0, 4).map(({ node }) => (
            <button key={node.id} type="button" className="btn max-w-60 font-mono !text-xs" onClick={() => onTarget(node.id)}>
              <span className="truncate">{node.name}</span>
            </button>
          ))}
        </div>
      }
    >
      Search for a function, file, route or table, or start with one that much depends on.
    </Message>
  );
}

export function Impact({
  analysis,
  nodeId,
  changeType,
  onTarget,
}: {
  analysis: AnalysisInfo;
  nodeId: string | null;
  changeType: string | null;
  onTarget: (nodeId: string, type?: ChangeType) => void;
}) {
  const { data: config } = useApi<Config>("/api/config");
  const details = useApi<NodeDetails>(nodeId ? `/api/analyses/${analysis.id}/node?id=${encodeURIComponent(nodeId)}` : null);
  const node = details.data?.node;
  const options = node ? changeTypesFor(node.kind) : [];
  // Held here too, so the radio moves at once instead of waiting for the address to update.
  const [picked, setPicked] = useState(changeType);
  useEffect(() => setPicked(changeType), [changeType, nodeId]);
  const type = options.find((o) => o.value === picked)?.value ?? options[0]?.value;

  const question = nodeId && type ? JSON.stringify([nodeId, type]) : null;
  const [answer, setAnswer] = useState<{ question: string; result?: Result; error?: string }>();
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    if (!question) return;
    let live = true;
    const [id, change] = JSON.parse(question) as [string, ChangeType];
    setSelected(null);
    ask(analysis.id, id, change).then(
      (result) => live && setAnswer({ question, result }),
      (error: ApiError) => live && setAnswer({ question, error: error.message }),
    );
    return () => {
      live = false;
    };
  }, [analysis.id, question]);

  const current = answer?.question === question ? answer : undefined;
  const result = current?.result;
  const failure = details.error?.message ?? current?.error;

  return (
    <div className="grid min-h-0 flex-1 content-start lg:grid-cols-[15rem_minmax(0,1fr)_21rem] xl:grid-cols-[17rem_minmax(0,1fr)_23rem] lg:grid-rows-[minmax(0,1fr)] lg:content-stretch">
      <div className="min-w-0 space-y-5 border-b p-4 lg:order-1 lg:overflow-y-auto lg:border-b-0 lg:border-r">
        <div className="space-y-2">
          <h2 className="text-sm font-semibold">What changes?</h2>
          <NodeSearch analysisId={analysis.id} label="Choose what to change" placeholder="Function, file, route, table…" onPick={(picked) => onTarget(picked.id)} />
          {node && (
            <div className="card p-3">
              <p className="break-all font-mono text-[13px] font-medium">{node.name}</p>
              <p className="break-all text-xs text-muted" title={node.path ? `${node.path}:${node.line}` : undefined}>
                {KIND_LABEL[node.kind]}
                {node.path ? ` · ${shortPath(node.path)}:${node.line}` : ""}
              </p>
              <fieldset className="mt-3 space-y-1.5">
                <legend className="sr-only">Kind of change</legend>
                {options.map((option) => (
                  <label key={option.value} className="flex items-center gap-2 text-sm">
                    <input type="radio" name="change-type" checked={type === option.value} onChange={() => {
                        setPicked(option.value);
                        onTarget(node.id, option.value);
                      }} />
                    {option.label}
                  </label>
                ))}
              </fieldset>
            </div>
          )}
        </div>
        {analysis.repo.source === "github" && <PullRequest analysisId={analysis.id} repo={analysis.repo} />}
        {config?.ai && <Describe analysisId={analysis.id} isPrivate={analysis.repo.isPrivate} onTarget={onTarget} />}
      </div>

      {/* On small screens the written report comes before the picture. */}
      <div className="min-w-0 p-4 lg:order-3 lg:overflow-y-auto lg:border-l" aria-live="polite">
        {failure && <ErrorLine>{failure}</ErrorLine>}
        {/* From the click until the answer arrives: the details load first, then the question is asked. */}
        {nodeId && !current && !failure && <Loading label="Tracing the change" />}
        {result && <ReportView reportId={result.reportId} report={result.report} ai={null} selected={selected} onSelect={setSelected} />}
      </div>

      <div className="relative min-w-0 border-t lg:order-2 lg:border-t-0">
        {result ? (
          <div className="h-[440px] lg:absolute lg:inset-0 lg:h-auto">
            <ImpactGraph key={result.reportId} report={result.report} selected={selected} onSelect={setSelected} />
          </div>
        ) : (
          !nodeId && <Start analysisId={analysis.id} onTarget={onTarget} />
        )}
      </div>
    </div>
  );
}
