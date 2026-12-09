import { plural, type Progress, type Stage } from "@changelens/shared";

const STEPS: { stage: Stage; label: string }[] = [
  { stage: "cloning", label: "Fetching" },
  { stage: "finding", label: "Finding files" },
  { stage: "parsing", label: "Parsing" },
  { stage: "linking", label: "Linking" },
  { stage: "done", label: "Done" },
];

/** The real stages with real counts. There is no invented percentage. */
export function AnalysisProgress({ title, progress }: { title: string; progress: Progress | null }) {
  const stage = progress?.stage ?? "queued";
  const current = STEPS.findIndex((s) => s.stage === stage);

  const detail = (step: Stage) => {
    if (step === "finding" && progress?.filesFound !== undefined) return plural(progress.filesFound, "source file");
    if (step === "parsing" && progress?.filesFound !== undefined) {
      return `${(progress.filesParsed ?? 0).toLocaleString("en-US")} of ${progress.filesFound.toLocaleString("en-US")}`;
    }
    if (step === "linking" && progress?.links !== undefined) return plural(progress.links, "link");
    return "";
  };

  return (
    <div className="mx-auto max-w-sm px-6 py-20">
      <h1 className="truncate font-mono text-sm text-muted">{title}</h1>
      <p className="mt-1 text-lg font-semibold" role="status">
        {stage === "queued" ? "Waiting to start" : "Mapping the code"}
      </p>
      <ol className="mt-6 space-y-3">
        {STEPS.map((step, i) => {
          const state = current > i || stage === "done" ? "done" : current === i ? "now" : "next";
          return (
            <li key={step.stage} className={`flex items-center gap-3 ${state === "next" ? "text-muted" : ""}`}>
              <span aria-hidden="true" className="relative flex size-4 items-center justify-center">
                {state === "now" && <span className="absolute size-4 animate-ping rounded-full border" style={{ borderColor: "var(--accent)" }} />}
                <span
                  className="size-2 rounded-full"
                  style={{ background: state === "next" ? "var(--line-strong)" : state === "now" ? "var(--accent)" : "var(--text)" }}
                />
              </span>
              <span className={state === "now" ? "font-medium" : ""}>{step.label}</span>
              <span className="ml-auto font-mono text-xs text-muted">{state === "next" ? "" : detail(step.stage)}</span>
              <span className="sr-only">{state === "done" ? "finished" : state === "now" ? "in progress" : "not started"}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
