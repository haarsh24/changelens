import Link from "next/link";
import { Fragment } from "react";
import type { NodeKind, Tier } from "@changelens/shared";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <Link href="/" className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}>
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="8.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="10" cy="10" r="5" fill="none" stroke="currentColor" strokeWidth="1" opacity="0.45" />
        <circle cx="10" cy="10" r="2" fill="var(--accent)" />
      </svg>
      ChangeLens
    </Link>
  );
}

export const KIND_LABEL: Record<NodeKind | "folder" | "more", string> = {
  file: "file",
  test: "test",
  function: "function",
  class: "class",
  method: "method",
  type: "type",
  constant: "constant",
  route: "API route",
  page: "page",
  model: "data model",
  env: "env variable",
  package: "package",
  folder: "folder",
  more: "grouped",
};

export const TIER_TAG: Record<Tier | "changed", string> = {
  changed: "Changed",
  must_update: "Must update",
  likely: "Likely",
  check: "Check",
};

export function TierTag({ tier }: { tier: Tier | "changed" }) {
  return <span className={`tag tier-${tier === "changed" ? "changed" : tier}`} style={{ boxShadow: "none" }}>{TIER_TAG[tier]}</span>;
}

/** Text with `names` shown as code. The input is plain text, never HTML. */
export function Prose({ children }: { children: string }) {
  return (
    <>
      {children.split("`").map((part, i) =>
        i % 2 ? (
          <code key={i} className="rounded bg-code px-1 py-0.5 font-mono text-[0.88em] [overflow-wrap:anywhere]">
            {part}
          </code>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </>
  );
}

export function Message({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-20 text-center">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <p className="text-muted">{children}</p>}
      {action}
    </div>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-16 text-muted">
      <span className="size-3 animate-ping rounded-full border border-current" aria-hidden="true" />
      {label}
    </div>
  );
}

export function ErrorLine({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="rise text-sm" style={{ color: "var(--must)" }}>
      {children}
    </p>
  );
}
