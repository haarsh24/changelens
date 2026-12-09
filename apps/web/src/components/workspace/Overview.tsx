"use client";

import { plural, type Overview as OverviewData } from "@changelens/shared";
import { useApi } from "@/lib/client";
import { ErrorLine, KIND_LABEL, Loading, Prose, shortPath } from "../ui";

export function Overview({
  analysisId,
  onImpact,
  onShow,
}: {
  analysisId: string;
  onImpact: (nodeId: string) => void;
  onShow: (path: string) => void;
}) {
  const { data, error } = useApi<OverviewData>(`/api/analyses/${analysisId}/overview`);
  if (error) return <div className="p-6"><ErrorLine>{error.message}</ErrorLine></div>;
  if (!data) return <Loading />;

  const { stats, coverage, riskiest, cycles } = data;
  const figures = [
    { label: "Files", value: stats.files },
    { label: "Symbols", value: stats.symbols },
    { label: "API routes", value: stats.routes },
    { label: "Packages", value: stats.packages },
  ];
  const resolved = coverage.importsTotal ? Math.floor((coverage.importsResolved / coverage.importsTotal) * 100) : null;

  return (
    <div className="mx-auto w-full max-w-5xl space-y-10 px-4 py-8 sm:px-6">
      <p className="max-w-3xl text-2xl font-semibold leading-snug tracking-tight">
        <Prose>{data.summary}</Prose>
      </p>

      <dl className="grid grid-cols-2 border-y sm:grid-cols-4">
        {figures.map((figure) => (
          <div key={figure.label} className="py-4">
            <dt className="text-sm text-muted">{figure.label}</dt>
            <dd className="text-3xl font-semibold tracking-tight">{figure.value.toLocaleString("en-US")}</dd>
          </div>
        ))}
      </dl>

      {stats.files > 0 && (
        <div className="grid gap-10 md:grid-cols-2">
          <section>
            <h2 className="text-sm font-semibold">Riskiest to change</h2>
            {!riskiest.length && <p className="mt-2 text-sm text-muted">Nothing is used by more than one other file.</p>}
            <ul className="mt-2">
              {riskiest.map(({ node, dependents }) => (
                <li key={node.id} className="flex items-center gap-3 border-t py-2 first:border-t-0">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-[13px]">{node.name}</span>
                    <span className="block truncate text-xs text-muted" title={node.path || undefined}>
                      {KIND_LABEL[node.kind]} · used by {plural(dependents, "file")}
                      {node.path ? ` · ${shortPath(node.path)}` : ""}
                    </span>
                  </span>
                  <button type="button" className="btn btn-quiet shrink-0" onClick={() => onImpact(node.id)} aria-label={`What if I change ${node.name}?`}>
                    What if?
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h2 className="text-sm font-semibold">
              Circular dependencies <span className="font-normal text-muted">{cycles.length}</span>
            </h2>
            {!cycles.length && <p className="mt-2 text-sm text-muted">None found.</p>}
            <ul className="mt-2 space-y-3">
              {cycles.slice(0, 6).map((group) => (
                <li key={group.join()} className="border-t pt-2 first:border-t-0 first:pt-0">
                  {group.slice(0, 5).map((path) => (
                    <button key={path} type="button" onClick={() => onShow(path)} className="block max-w-full truncate font-mono text-xs hover:underline" title={path}>
                      {shortPath(path)}
                    </button>
                  ))}
                  {group.length > 5 && <span className="text-xs text-muted">and {group.length - 5} more</span>}
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}

      <section>
        <h2 className="text-sm font-semibold">Analysis coverage</h2>
        <ul className="mt-2 space-y-1 text-sm">
          <li>
            {coverage.filesParsed.toLocaleString("en-US")} of {plural(coverage.filesTotal, "file")} parsed. ChangeLens reads TypeScript,
            JavaScript, Python and Java.
          </li>
          {resolved !== null && (
            <li>
              {resolved}% of imports resolved ({coverage.importsResolved.toLocaleString("en-US")} of{" "}
              {coverage.importsTotal.toLocaleString("en-US")}).
            </li>
          )}
          {coverage.skipped.map((s) => (
            <li key={s.reason} className="text-muted">
              Skipped {s.count.toLocaleString("en-US")}: {s.reason}.
            </li>
          ))}
          {coverage.noHistory && <p>Change history is not read on this server.</p>}
          {coverage.unsupported.length > 0 && (
            <li className="text-muted">
              Not read: {coverage.unsupported.map((u) => `${u.count} .${u.ext}`).join(", ")}.
            </li>
          )}
          {coverage.parseErrors.length > 0 && (
            <li className="text-muted">
              {plural(coverage.parseErrors.length, "file")} with syntax errors:{" "}
              <span className="font-mono text-xs">{coverage.parseErrors.slice(0, 5).join(", ")}</span>
            </li>
          )}
        </ul>
      </section>
    </div>
  );
}
