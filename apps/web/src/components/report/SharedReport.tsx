"use client";

import Link from "next/link";
import { useState } from "react";
import type { ReportInfo } from "@/lib/api-types";
import { shortSha, useApi } from "@/lib/client";
import { Loading, Logo, Message } from "../ui";
import { ImpactGraph } from "./ImpactGraph";
import { ReportView } from "./ReportView";

/** A report on its own page: what a shared link and a pull request check open. */
export function SharedReport({ id }: { id: string }) {
  const { data, error } = useApi<ReportInfo>(`/api/reports/${id}`, (info) => (info.status === "pending" ? 1000 : null));
  const [selected, setSelected] = useState<string | null>(null);
  const report = data?.report;

  let body: React.ReactNode;
  if (error && !data) {
    body = (
      <Message title={error.status === 404 ? "Not found" : "Something went wrong"} action={<Link href="/" className="btn">Analyse a repository</Link>}>
        {error.status === 404 ? "This report does not exist, has expired, or you do not have access to it." : error.message}
      </Message>
    );
  } else if (!data) {
    body = <Loading />;
  } else if (data.status === "failed") {
    body = (
      <Message title="The check failed" action={<Link href="/" className="btn">Try another link</Link>}>
        {data.error}
      </Message>
    );
  } else if (!report) {
    body = <Loading label={data.stage ?? "Waiting to start"} />;
  } else {
    body = (
      <div className="grid min-h-0 flex-1 content-start lg:grid-cols-[26rem_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)] lg:content-stretch">
        <div className="min-w-0 p-4 lg:overflow-y-auto lg:border-r">
          <ReportView reportId={id} report={report} ai={data.ai} selected={selected} onSelect={setSelected} />
        </div>
        <div className="relative h-[440px] min-w-0 border-t lg:h-auto lg:border-t-0">
          <div className="absolute inset-0">
            <ImpactGraph report={report} selected={selected} onSelect={setSelected} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-[calc(100dvh-var(--footer-h))] flex-col lg:h-[calc(100dvh-var(--footer-h))]">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2.5">
        <Logo />
        {data && (
          <span className="truncate text-sm">
            <span className="font-mono font-medium">{data.repo.label}</span>
            {data.prNumber ? <span className="text-muted"> · pull request {data.prNumber}</span> : null}
            {report?.commitSha && data.repo.source === "github" && <span className="font-mono text-xs text-muted"> · {shortSha(report.commitSha)}</span>}
          </span>
        )}
        {data?.analysisId && report && (
          <Link href={`/a/${data.analysisId}`} className="btn ml-auto !py-1.5">
            Open workspace
          </Link>
        )}
      </header>
      <main className="flex min-h-0 flex-1 flex-col">{body}</main>
    </div>
  );
}
