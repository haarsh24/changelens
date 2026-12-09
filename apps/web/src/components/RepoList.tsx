"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Config, RepoListItem } from "@/lib/api-types";
import { api, ApiError, shortSha, useApi } from "@/lib/client";
import { RepoForm, useAnalyse } from "./RepoForm";
import { ErrorLine, Loading, Message } from "./ui";

const STATUS = { queued: "Waiting", running: "Analysing", ready: "Ready", failed: "Failed", duplicate: "Up to date" };

function Item({ item, aiConfigured, onChange }: { item: RepoListItem; aiConfigured: boolean; onChange: () => void }) {
  const { repo, analysis } = item;
  const again = useAnalyse();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Shows the choice at once; a save that fails puts it back.
  const [aiEnabled, setAiEnabled] = useState(item.aiEnabled);
  useEffect(() => setAiEnabled(item.aiEnabled), [item.aiEnabled]);

  async function allowAi(enabled: boolean) {
    setAiEnabled(enabled);
    if (!(await change(`/api/repos/${repo.id}/ai`, { method: "POST", body: { enabled } }))) setAiEnabled(!enabled);
  }

  async function change(url: string, init: { method: string; body?: unknown }) {
    setError(null);
    try {
      await api(url, init);
      onChange();
      return true;
    } catch (failure) {
      setError((failure as ApiError).message);
      return false;
    }
  }

  return (
    <li className="space-y-2 border-t py-4 first:border-t-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-sm font-medium">
            {analysis ? (
              <Link href={`/a/${analysis.id}`} className="hover:underline">
                {repo.label}
              </Link>
            ) : (
              repo.label
            )}
            {repo.isPrivate && <span className="tag ml-2 text-muted">Private</span>}
          </p>
          <p className="text-xs text-muted">
            {analysis
              ? [STATUS[analysis.status], shortSha(analysis.sha), new Date(analysis.createdAt).toLocaleString()].filter(Boolean).join(" · ")
              : "Not analysed yet"}
          </p>
          {analysis?.status === "failed" && analysis.error && <p className="text-xs text-muted">{analysis.error}</p>}
        </div>
        <button type="button" className="btn" disabled={again.busy} onClick={() => again.analyse({ url: `${repo.owner}/${repo.name}` })}>
          {again.busy ? "Starting…" : "Re-analyse"}
        </button>
        {confirming ? (
          <span className="flex items-center gap-1">
            <button type="button" className="btn" style={{ color: "var(--must)" }} onClick={() => change(`/api/repos/${repo.id}`, { method: "DELETE" })}>
              Delete for good
            </button>
            <button type="button" className="btn btn-quiet" onClick={() => setConfirming(false)}>
              Keep
            </button>
          </span>
        ) : (
          <button type="button" className="btn btn-quiet" onClick={() => setConfirming(true)}>
            Delete
          </button>
        )}
      </div>
      {repo.isPrivate && aiConfigured && (
        <label className="flex items-start gap-2 text-xs">
          <input type="checkbox" className="mt-0.5" checked={aiEnabled} onChange={(e) => allowAi(e.target.checked)} />
          <span>
            Allow AI features for this repository.{" "}
            <span className="text-muted">Report details and short code snippets are sent to the AI provider.</span>
          </span>
        </label>
      )}
      {(error || again.error) && <ErrorLine>{error ?? again.error?.message}</ErrorLine>}
    </li>
  );
}

export function RepoList() {
  const { data: config } = useApi<Config>("/api/config");
  const repos = useApi<{ repos: RepoListItem[] }>(config?.user ? "/api/repos" : null, (list) =>
    list.repos.some((r) => r.analysis?.status === "queued" || r.analysis?.status === "running") ? 1500 : null,
  );

  if (!config) return <Loading />;
  if (!config.github) {
    return (
      <Message title="Sign-in is not set up on this server" action={<Link href="/" className="btn">Analyse a public repository</Link>}>
        Saved and private repositories need a GitHub App. The README explains how to add one.
      </Message>
    );
  }
  if (!config.user) {
    return (
      <Message title="Sign in to see your repositories" action={<a href="/api/auth/login" className="btn btn-primary">Sign in with GitHub</a>}>
        Private repositories need the ChangeLens GitHub App, which reads code and nothing else.
      </Message>
    );
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-8 px-4 py-8 sm:px-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">My repos</h1>
        {config.installUrl && (
          <p className="mt-1 text-sm text-muted">
            For a private repository,{" "}
            <a className="link" href={config.installUrl}>
              install the app on it
            </a>{" "}
            first.
          </p>
        )}
      </div>
      <RepoForm examples={false} />
      {repos.error && <ErrorLine>{repos.error.message}</ErrorLine>}
      {repos.loading && <Loading />}
      {repos.data && !repos.data.repos.length && <p className="text-muted">Nothing here yet. Add a repository above.</p>}
      <ul>
        {repos.data?.repos.map((item) => (
          <Item key={item.repo.id} item={item} aiConfigured={config.ai} onChange={repos.reload} />
        ))}
      </ul>
    </div>
  );
}
