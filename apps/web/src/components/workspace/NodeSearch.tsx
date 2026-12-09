"use client";

import { useEffect, useId, useState } from "react";
import type { NodeSummary } from "@changelens/shared";
import { useApi } from "@/lib/client";
import { KIND_LABEL, shortPath } from "../ui";

/** A search box with a keyboard-operable result list (combobox pattern). */
export function NodeSearch({
  analysisId,
  onPick,
  placeholder,
  autoFocus,
  label,
}: {
  analysisId: string;
  onPick: (node: NodeSummary) => void;
  placeholder: string;
  autoFocus?: boolean;
  label: string;
}) {
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const id = useId();

  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 120);
    return () => clearTimeout(timer);
  }, [text]);

  const { data } = useApi<{ results: NodeSummary[] }>(
    query ? `/api/analyses/${analysisId}/search?q=${encodeURIComponent(query)}` : null,
  );
  const results = text.trim() ? (data?.results ?? []) : [];
  useEffect(() => setActive(0), [data]);

  function pick(node: NodeSummary) {
    setText("");
    setQuery("");
    onPick(node);
  }

  return (
    <div>
      <input
        className="field"
        role="combobox"
        aria-label={label}
        aria-expanded={results.length > 0}
        aria-controls={`${id}-list`}
        aria-activedescendant={results[active] ? `${id}-${active}` : undefined}
        placeholder={placeholder}
        value={text}
        autoFocus={autoFocus}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setActive((a) => Math.min(a + 1, results.length - 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (event.key === "Enter" && results[active]) {
            event.preventDefault();
            pick(results[active]);
          } else if (event.key === "Escape" && text) {
            event.stopPropagation();
            setText("");
          }
        }}
      />
      <ul id={`${id}-list`} role="listbox" aria-label="Results" className={results.length ? "card mt-1 max-h-72 overflow-y-auto p-1" : ""}>
        {results.map((node, i) => (
          <li
            key={node.id}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === active}
            onMouseEnter={() => setActive(i)}
            onClick={() => pick(node)}
            ref={i === active ? (el) => el?.scrollIntoView({ block: "nearest" }) : undefined}
            className={`cursor-pointer rounded-md px-2 py-1.5 ${i === active ? "bg-code" : ""}`}
          >
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate font-mono text-[13px]">{node.name}</span>
              <span className="shrink-0 text-[11px] text-muted">{KIND_LABEL[node.kind]}</span>
            </span>
            {node.path && (
              <span className="block truncate text-[11px] text-muted" title={node.path}>
                {shortPath(node.path)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {query && data && !results.length && <p className="mt-2 text-sm text-muted">Nothing matches “{query}”.</p>}
    </div>
  );
}
