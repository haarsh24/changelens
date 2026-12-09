"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { ErrorLine } from "./ui";

const EXAMPLES = [
  { label: "Sample shop", url: "sample", note: "bundled" },
  { label: "sindresorhus/ky", url: "sindresorhus/ky", note: "TypeScript" },
  { label: "pallets/click", url: "pallets/click", note: "Python" },
  { label: "spring-petclinic", url: "spring-projects/spring-petclinic", note: "Java" },
];

export function useAnalyse() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  async function analyse(body: { url: string; ref?: string; subfolder?: string; preferCached?: boolean }) {
    setBusy(true);
    setError(null);
    try {
      const result = await api<{ analysisId?: string; reportId?: string }>("/api/repos", { body });
      router.push(result.reportId ? `/r/${result.reportId}` : `/a/${result.analysisId}`);
    } catch (failure) {
      setError(failure as ApiError);
      setBusy(false);
    }
  }
  return { analyse, busy, error };
}

export function RepoForm({ examples = true, autoFocus = false }: { examples?: boolean; autoFocus?: boolean }) {
  const [url, setUrl] = useState("");
  const [options, setOptions] = useState(false);
  const [ref, setRef] = useState("");
  const [subfolder, setSubfolder] = useState("");
  const { analyse, busy, error } = useAnalyse();
  const id = useId();
  const installUrl = error?.extra.installUrl as string | undefined;

  return (
    <div className="w-full">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (url.trim()) void analyse({ url: url.trim(), ref: ref.trim() || undefined, subfolder: subfolder.trim() || undefined });
        }}
      >
        <div className="flex flex-col gap-2 rounded-[14px] border bg-surface p-2 sm:flex-row" style={{ borderColor: "var(--line-strong)" }}>
          <label htmlFor={`${id}-url`} className="sr-only">
            GitHub repository or pull request link
          </label>
          <input
            id={`${id}-url`}
            className="min-w-0 flex-1 bg-transparent px-3 py-2 font-mono text-sm placeholder:text-muted"
            placeholder="github.com/owner/repo"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            autoFocus={autoFocus}
            autoComplete="off"
            spellCheck={false}
          />
          <button className="btn btn-primary" disabled={busy || !url.trim()}>
            {busy ? "Starting…" : "Analyse"}
          </button>
        </div>
        {options && (
          <div className="rise mt-2 grid gap-2 sm:grid-cols-2">
            <label className="text-sm text-muted">
              Branch or tag
              <input className="field mt-1 font-mono" value={ref} onChange={(e) => setRef(e.target.value)} placeholder="default branch" />
            </label>
            <label className="text-sm text-muted">
              Subfolder
              <input className="field mt-1 font-mono" value={subfolder} onChange={(e) => setSubfolder(e.target.value)} placeholder="whole repository" />
            </label>
          </div>
        )}
      </form>

      {error && (
        <div className="mt-3">
          <ErrorLine>
            {error.message}{" "}
            {installUrl && (
              <a className="link" href={installUrl}>
                Install the app
              </a>
            )}
          </ErrorLine>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-2 text-sm">
        {examples && (
          <>
            <span className="text-muted">Try</span>
            {EXAMPLES.map((example) => (
              <button
                key={example.url}
                type="button"
                disabled={busy}
                onClick={() => analyse({ url: example.url, preferCached: true })}
                className="rounded-full border px-3 py-1 font-mono text-xs transition-colors hover:border-text"
                title={`${example.label} (${example.note})`}
              >
                {example.label}
              </button>
            ))}
          </>
        )}
        <button type="button" className="ml-auto text-muted underline-offset-2 hover:underline" aria-expanded={options} onClick={() => setOptions((v) => !v)}>
          {options ? "Hide options" : "Branch or subfolder"}
        </button>
      </div>
    </div>
  );
}
