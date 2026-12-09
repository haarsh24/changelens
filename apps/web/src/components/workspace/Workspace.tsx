"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ChangeType, NodeSummary } from "@changelens/shared";
import type { AnalysisInfo } from "@/lib/api-types";
import { shortSha, useApi } from "@/lib/client";
import { useAnalyse } from "../RepoForm";
import { ErrorLine, Loading, Logo, Message } from "../ui";
import { AnalysisProgress } from "./AnalysisProgress";
import { Dependencies } from "./Dependencies";
import { Impact } from "./Impact";
import { NodeSearch } from "./NodeSearch";
import { Overview } from "./Overview";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "dependencies", label: "Dependencies" },
  { id: "impact", label: "Impact" },
] as const;

type Tab = (typeof TABS)[number]["id"];

/** A repository over the size limit cannot be fixed by trying again: the person has to say which part they work on. */
function SubfolderForm({ repo, busy, onChoose }: { repo: string; busy: boolean; onChoose: (subfolder: string) => void }) {
  const [subfolder, setSubfolder] = useState("");
  return (
    <form
      className="w-full max-w-sm space-y-2 text-left"
      onSubmit={(event) => {
        event.preventDefault();
        if (subfolder.trim()) onChoose(subfolder.trim());
      }}
    >
      <label htmlFor="subfolder" className="block text-sm font-semibold">
        Which part of {repo} do you work on?
      </label>
      <div className="flex gap-2">
        <input
          id="subfolder"
          className="field min-w-0 flex-1 font-mono text-sm"
          placeholder="services/api"
          value={subfolder}
          onChange={(event) => setSubfolder(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          autoFocus
        />
        <button className="btn btn-primary" disabled={busy || !subfolder.trim()}>
          {busy ? "Starting…" : "Analyse it"}
        </button>
      </div>
      <p className="text-xs text-muted">A folder inside the repository, such as one module or one service.</p>
    </form>
  );
}

function SearchDialog({ analysisId, onPick }: { analysisId: string; onPick: (node: NodeSummary) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (open) ref.current?.showModal();
    else ref.current?.close();
  }, [open]);

  return (
    <>
      <button type="button" className="btn shrink-0 !py-1.5 text-muted" onClick={() => setOpen(true)} aria-keyshortcuts="Meta+K Control+K">
        Search
        <kbd className="hidden rounded border px-1 font-mono text-[11px] sm:inline">⌘K</kbd>
      </button>
      <dialog
        ref={ref}
        aria-label="Search this repository"
        onClose={() => setOpen(false)}
        onClick={(event) => event.target === ref.current && setOpen(false)}
        className="mx-auto mt-[12vh] w-[min(36rem,92vw)] rounded-[14px] border bg-bg p-3 text-text shadow-2xl backdrop:bg-black/40"
      >
        {open && (
          <NodeSearch
            analysisId={analysisId}
            label="Search this repository"
            placeholder="Function, file, route, table, package…"
            autoFocus
            onPick={(node) => {
              setOpen(false);
              onPick(node);
            }}
          />
        )}
      </dialog>
    </>
  );
}

export function Workspace({ id }: { id: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const { data, error } = useApi<AnalysisInfo>(`/api/analyses/${id}`, (analysis) =>
    analysis.status === "queued" || analysis.status === "running" ? 900 : null,
  );
  const again = useAnalyse();

  useEffect(() => {
    if (data?.status === "duplicate" && data.sameAs) router.replace(`/a/${data.sameAs}`);
  }, [data, router]);

  const tab: Tab = TABS.find((t) => t.id === params.get("tab"))?.id ?? "overview";
  const nodeId = params.get("node");
  const focus = params.get("focus");

  const href = (next: Record<string, string | null | undefined>) => {
    const query = new URLSearchParams(params);
    for (const [key, value] of Object.entries(next)) {
      if (value) query.set(key, value);
      else query.delete(key);
    }
    return `/a/${id}?${query}`;
  };
  const impact = (node: string, type?: ChangeType) => router.push(href({ tab: "impact", node, type: type ?? null }), { scroll: false });
  const show = (path: string) => router.push(href({ tab: "dependencies", focus: path }), { scroll: false });

  const header = (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2.5">
      <Logo />
      {data && (
        <div className="order-last flex min-w-0 basis-full items-center gap-2 text-sm sm:order-none sm:basis-auto">
          {data.repo.url ? (
            <a href={data.repo.url} target="_blank" rel="noreferrer" className="truncate font-mono font-medium hover:underline">
              {data.repo.label}
            </a>
          ) : (
            <span className="truncate font-mono font-medium">{data.repo.label}</span>
          )}
          {data.repo.isPrivate && <span className="tag text-muted">Private</span>}
          {data.repo.source === "github" && (
            <span className="truncate font-mono text-xs text-muted">
              {[data.branch, shortSha(data.sha), data.subfolder && `/${data.subfolder}`].filter(Boolean).join(" · ")}
            </span>
          )}
        </div>
      )}
      <div className="ml-auto flex items-center gap-2">
        {data?.repo.source === "github" && data.status === "ready" && (
          <button
            type="button"
            className="btn btn-quiet !py-1.5"
            disabled={again.busy}
            onClick={() => again.analyse({ url: `${data.repo.owner}/${data.repo.name}`, ref: data.ref ?? undefined, subfolder: data.subfolder || undefined })}
          >
            {again.busy ? "Starting…" : "Re-analyse"}
          </button>
        )}
        {data?.status === "ready" && (
          <SearchDialog analysisId={id} onPick={(node) => (tab === "dependencies" && node.path ? show(node.path) : impact(node.id))} />
        )}
      </div>
    </header>
  );

  let body: React.ReactNode;
  if (error && !data) {
    body = (
      <Message title={error.status === 404 ? "Not found" : "Something went wrong"} action={<Link href="/" className="btn">Analyse a repository</Link>}>
        {error.status === 404 ? "This analysis does not exist, has expired, or you do not have access to it." : error.message}
      </Message>
    );
  } else if (!data || data.status === "duplicate") {
    body = <Loading />;
  } else if (data.status === "failed") {
    const tooLarge = /subfolder/i.test(data.error ?? "");
    body = (
      <Message
        title="Analysis failed"
        action={
          <div className="flex w-full flex-col items-center gap-4">
            {tooLarge && (
              <SubfolderForm
                repo={data.repo.label}
                busy={again.busy}
                onChoose={(subfolder) => again.analyse({ url: `${data.repo.owner}/${data.repo.name}`, ref: data.ref ?? undefined, subfolder })}
              />
            )}
            <div className="flex flex-wrap justify-center gap-2">
              {!tooLarge && (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={again.busy}
                  onClick={() => again.analyse({ url: `${data.repo.owner}/${data.repo.name}`, ref: data.ref ?? undefined, subfolder: data.subfolder || undefined })}
                >
                  Try again
                </button>
              )}
              <Link href="/" className="btn">
                Analyse another repository
              </Link>
            </div>
          </div>
        }
      >
        {data.error}
      </Message>
    );
  } else if (data.status !== "ready") {
    body = <AnalysisProgress title={data.repo.label} progress={data.progress} />;
  } else {
    body = (
      <>
        <nav aria-label="Views" className="flex gap-5 border-b px-4">
          {TABS.map((item) => (
            <Link
              key={item.id}
              href={href({ tab: item.id, focus: null })}
              scroll={false}
              aria-current={tab === item.id ? "page" : undefined}
              className={`-mb-px border-b-2 py-2 text-sm font-medium ${tab === item.id ? "border-text" : "border-transparent text-muted"}`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        {tab === "overview" && (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <Overview analysisId={id} onImpact={impact} onShow={show} />
          </div>
        )}
        {tab === "dependencies" && <Dependencies key={focus ?? ""} analysisId={id} focusPath={focus} onImpact={impact} />}
        {tab === "impact" && <Impact analysis={data} nodeId={nodeId} changeType={params.get("type")} onTarget={impact} />}
      </>
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-var(--footer-h))] flex-col lg:h-[calc(100dvh-var(--footer-h))]">
      {header}
      {again.error && (
        <div className="border-b px-4 py-2">
          <ErrorLine>{again.error.message}</ErrorLine>
        </div>
      )}
      <main className="flex min-h-0 flex-1 flex-col">{body}</main>
    </div>
  );
}
