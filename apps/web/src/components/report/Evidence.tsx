"use client";

import type { Snippet } from "@/lib/api-types";
import { useApi } from "@/lib/client";

/** The lines that prove a link, fetched at the analysed commit. */
export function Evidence({ analysisId, file, line }: { analysisId: string; file: string; line: number }) {
  const { data, error, loading } = useApi<Snippet>(
    `/api/analyses/${analysisId}/snippet?path=${encodeURIComponent(file)}&line=${line}`,
  );
  return (
    <figure className="overflow-hidden rounded-lg border bg-code">
      <figcaption className="flex items-center justify-between gap-3 border-b px-2.5 py-1.5 text-xs">
        <span className="truncate font-mono text-muted">
          {file}:{line}
        </span>
        {data?.url && (
          <a href={data.url} target="_blank" rel="noreferrer" className="link shrink-0">
            Open on GitHub
          </a>
        )}
      </figcaption>
      {loading && <p className="px-2.5 py-2 text-xs text-muted">Fetching the code…</p>}
      {error && <p className="px-2.5 py-2 text-xs text-muted">{error.message}</p>}
      {data && (
        <pre className="overflow-x-auto py-1.5 font-mono text-xs leading-5" tabIndex={0}>
          {data.lines.map((row) => (
            <div
              key={row.n}
              className="flex px-2.5"
              style={row.n === line ? { background: "color-mix(in srgb, var(--accent) 16%, transparent)" } : undefined}
            >
              <span className="w-9 shrink-0 select-none text-muted">{row.n}</span>
              <code>{row.text || " "}</code>
            </div>
          ))}
        </pre>
      )}
    </figure>
  );
}
