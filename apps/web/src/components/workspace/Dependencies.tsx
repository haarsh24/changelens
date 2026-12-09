"use client";

import type { Edge } from "@xyflow/react";
import { useEffect, useMemo, useState } from "react";
import { EDGE_LABEL, plural, type EdgeKind, type GraphView, type ViewNode } from "@changelens/shared";
import type { NodeDetails, NodeLink } from "@/lib/api-types";
import { useApi } from "@/lib/client";
import { CARD, Flow, type CardNode } from "../graph/Flow";
import { ErrorLine, KIND_LABEL, Loading, Message, shortPath } from "../ui";

const LINK_GROUPS: { id: string; label: string; kinds: EdgeKind[] }[] = [
  { id: "imports", label: "Imports", kinds: ["imports"] },
  { id: "calls", label: "Calls", kinds: ["calls", "references", "extends", "tests"] },
  { id: "data", label: "Data", kinds: ["reads", "writes", "uses_env"] },
  { id: "web", label: "Routes", kinds: ["handled_by", "requests"] },
  { id: "package", label: "Package use", kinds: ["uses_package"] },
];

/** The containers that must be open for a file to be on screen. */
export function openTo(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => `folder:${parts.slice(0, i + 1).join("/")}`);
}

type Positions = Map<string, { x: number; y: number }>;

function useLayout(view: GraphView | undefined): { positions: Positions; ready?: GraphView } {
  const [state, setState] = useState<{ positions: Positions; ready?: GraphView }>({ positions: new Map() });
  useEffect(() => {
    if (!view) return;
    let live = true;
    void (async () => {
      const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
      const result = await new ELK().layout({
        id: "root",
        layoutOptions: {
          "elk.algorithm": "layered",
          "elk.direction": "RIGHT",
          "elk.layered.spacing.nodeNodeBetweenLayers": "80",
          "elk.spacing.nodeNode": "20",
          "elk.spacing.componentComponent": "36",
          "elk.aspectRatio": "1.5",
        },
        children: view.nodes.map((n) => ({ id: n.id, width: CARD.width, height: CARD.height })),
        edges: view.edges.map((e, i) => ({ id: `e${i}`, sources: [e.from], targets: [e.to] })),
      });
      if (live) {
        setState({ ready: view, positions: new Map(result.children!.map((c) => [c.id, { x: c.x!, y: c.y! }])) });
      }
    })();
    return () => {
      live = false;
    };
  }, [view]);
  return state;
}

function Links({ title, links, onSelect }: { title: string; links: NodeLink[]; onSelect: (id: string) => void }) {
  return (
    <section>
      <h3 className="text-sm font-semibold">
        {title} <span className="font-normal text-muted">{links.length}</span>
      </h3>
      <ul className="mt-1">
        {links.slice(0, 60).map((link) => (
          <li key={link.node.id}>
            <button type="button" onClick={() => onSelect(link.node.id)} className="w-full rounded-md py-1 text-left hover:bg-code">
              <span className="block truncate font-mono text-xs">{link.node.name}</span>
              <span className="block truncate text-[11px] text-muted">
                {EDGE_LABEL[link.kind]} · {link.file}:{link.line}
                {link.confidence !== "certain" ? ` · ${link.confidence}` : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {links.length > 60 && <p className="text-xs text-muted">and {links.length - 60} more</p>}
    </section>
  );
}

function NodePanel({
  analysisId,
  id,
  view,
  onSelect,
  onExpand,
  onCollapse,
  onImpact,
  onClose,
}: {
  analysisId: string;
  id: string;
  view: GraphView;
  onSelect: (id: string) => void;
  onExpand: (id: string) => void;
  onCollapse: (id: string) => void;
  onImpact: (id: string) => void;
  onClose: () => void;
}) {
  const shown = view.nodes.find((n) => n.id === id);
  const isFolder = id.startsWith("folder:");
  const { data, error } = useApi<NodeDetails>(isFolder ? null : `/api/analyses/${analysisId}/node?id=${encodeURIComponent(id)}`);
  const name = (other: string) => view.nodes.find((n) => n.id === other)?.label ?? other;
  const node = data?.node;
  const parent = shown?.parent;

  return (
    <aside aria-label="Selected item" className="space-y-4 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="break-all font-mono text-sm font-semibold">{shown?.label ?? node?.name}</h2>
          <p className="text-xs text-muted">
            {KIND_LABEL[shown?.kind ?? node?.kind ?? "file"]}
            {isFolder && shown?.files ? ` · ${plural(shown.files, "file")}` : ""}
            {node?.version ? ` · ${node.version}` : ""}
          </p>
          {node?.path &&
            (data?.url ? (
              <a href={data.url} target="_blank" rel="noreferrer" className="link block break-all font-mono text-xs">
                {node.path}:{node.line}
              </a>
            ) : (
              <p className="break-all font-mono text-xs text-muted">
                {node.path}:{node.line}
              </p>
            ))}
        </div>
        <button type="button" className="btn btn-quiet shrink-0" onClick={onClose} aria-label="Close details">
          ✕
        </button>
      </div>
      <div className="flex flex-wrap gap-2">
        {!isFolder && (
          <button type="button" className="btn btn-primary" onClick={() => onImpact(id)}>
            What if I change this?
          </button>
        )}
        {shown?.expandable && (
          <button type="button" className="btn" onClick={() => onExpand(id)}>
            Open
          </button>
        )}
        {parent && !parent.startsWith("folder:~") && (
          <button type="button" className="btn" onClick={() => onCollapse(parent)}>
            Close {parent.split("/").pop()!.replace(/^(folder|file):/, "")}
          </button>
        )}
      </div>
      {error && <ErrorLine>{error.message}</ErrorLine>}
      {isFolder ? (
        (["Uses", "Used by"] as const).map((title) => {
          const links = view.edges.filter((e) => (title === "Uses" ? e.from === id : e.to === id));
          return (
            <section key={title}>
              <h3 className="text-sm font-semibold">
                {title} <span className="font-normal text-muted">{links.length}</span>
              </h3>
              <ul className="mt-1">
                {links.map((edge) => {
                  const other = title === "Uses" ? edge.to : edge.from;
                  return (
                    <li key={other}>
                      <button type="button" onClick={() => onSelect(other)} className="flex w-full justify-between gap-2 py-1 text-left">
                        <span className="truncate font-mono text-xs">{name(other)}</span>
                        <span className="shrink-0 text-[11px] text-muted">{plural(edge.count, "link")}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      ) : data ? (
        <>
          <Links title="Uses" links={data.uses} onSelect={onSelect} />
          <Links title="Used by" links={data.usedBy} onSelect={onSelect} />
        </>
      ) : (
        !error && <p className="text-sm text-muted">Loading…</p>
      )}
    </aside>
  );
}

export function Dependencies({
  analysisId,
  focusPath,
  onImpact,
}: {
  analysisId: string;
  focusPath: string | null;
  onImpact: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState<string[] | null>(focusPath ? openTo(focusPath) : null);
  const [tests, setTests] = useState(true);
  const [packages, setPackages] = useState(false);
  const [types, setTypes] = useState(true);
  const [cycles, setCycles] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(focusPath ? `file:${focusPath}` : null);
  const [mode, setMode] = useState<"graph" | "list">("graph");

  useEffect(() => {
    if (window.matchMedia("(max-width: 767px)").matches) setMode("list");
  }, []);

  const query = new URLSearchParams({ tests: tests ? "1" : "0", packages: packages ? "1" : "0" });
  if (expanded) {
    // An empty value says "nothing open", which is different from "use the default".
    for (const id of expanded.length ? expanded : [""]) query.append("expanded", id);
  }
  const { data: latest, error } = useApi<GraphView>(`/api/analyses/${analysisId}/graph?${query}`);
  const [raw, setRaw] = useState<GraphView>();
  useEffect(() => {
    if (latest) setRaw(latest);
  }, [latest]);

  const view = useMemo<GraphView | undefined>(() => {
    if (!raw) return undefined;
    const kinds = new Set(LINK_GROUPS.filter((g) => !hidden.has(g.id)).flatMap((g) => g.kinds));
    const nodes = raw.nodes.filter((n) => types || n.kind !== "type");
    const ids = new Set(nodes.map((n) => n.id));
    return {
      ...raw,
      nodes,
      edges: raw.edges.filter(
        (e) => ids.has(e.from) && ids.has(e.to) && e.kinds.some((k) => kinds.has(k)) && (types || !e.typeOnly),
      ),
    };
  }, [raw, hidden, types]);

  const { positions, ready } = useLayout(view);

  const expand = (id: string) => {
    setExpanded([...(raw?.expanded ?? []), id]);
    setSelected(null);
  };
  const collapse = (id: string) => {
    const prefix = id.startsWith("folder:") ? id.slice("folder:".length) + "/" : null;
    setExpanded(
      (raw?.expanded ?? []).filter(
        (e) => e !== id && !(prefix && (e.startsWith(`folder:${prefix}`) || e.startsWith(`file:${prefix}`))),
      ),
    );
    setSelected(id);
  };

  if (error && !raw) return <Message title="The graph could not be loaded">{error.message}</Message>;
  if (!view || !ready) return <Loading label="Laying out the graph" />;
  if (!raw!.nodes.length) return <Message title="Nothing to draw">No source files were analysed.</Message>;

  const related = new Set<string>();
  if (selected) {
    related.add(selected);
    for (const edge of view.edges) {
      if (edge.from === selected) related.add(edge.to);
      if (edge.to === selected) related.add(edge.from);
    }
  }
  const highlighting = !!selected && view.nodes.some((n) => n.id === selected);

  const caption = (n: ViewNode) =>
    n.kind === "folder" ? plural(n.files, "file") : n.kind === "more" ? "use the list" : KIND_LABEL[n.kind];

  const nodes: CardNode[] = ready.nodes.map((n) => ({
    id: n.id,
    type: "card",
    position: positions.get(n.id) ?? { x: 0, y: 0 },
    data: {
      title: n.label,
      caption: caption(n),
      tag: cycles && n.inCycle ? "Cycle" : n.expandable ? "+" : undefined,
      tone: selected === n.id ? "selected" : cycles && n.inCycle ? "likely" : "none",
      faded: (highlighting && !related.has(n.id)) || (cycles && !n.inCycle),
      mono: true,
      label: `${n.label}, ${caption(n)}${n.expandable ? ". Press Enter for details, double-click to open." : ""}`,
      onSelect: n.kind === "more" ? () => setMode("list") : () => setSelected(n.id),
      onOpen: n.expandable ? () => expand(n.id) : undefined,
    },
  }));

  const edges: Edge[] = ready.edges.map((e) => {
    const uses = selected === e.from;
    const usedBy = selected === e.to;
    const cycle = cycles && e.inCycle;
    return {
      id: `${e.from}>${e.to}`,
      source: e.from,
      target: e.to,
      zIndex: uses || usedBy || cycle ? 1 : 0,
      markerEnd: { type: "arrowclosed" as const, color: uses || cycle ? "var(--accent)" : usedBy ? "var(--text)" : "var(--line-strong)" },
      style: {
        stroke: uses || cycle ? "var(--accent)" : usedBy ? "var(--text)" : "var(--line-strong)",
        strokeWidth: uses || usedBy || cycle ? 2 : 1.25,
        strokeDasharray: usedBy ? "6 4" : e.possible ? "2 4" : undefined,
        opacity: (highlighting && !uses && !usedBy) || (cycles && !e.inCycle) ? 0.18 : 1,
      },
    };
  });

  const toggle = (label: string, checked: boolean, change: (value: boolean) => void) => (
    <label className="flex items-center gap-1.5 whitespace-nowrap">
      <input type="checkbox" checked={checked} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  );

  const counts = view.nodes
    .map((n) => ({
      node: n,
      uses: view.edges.filter((e) => e.from === n.id).length,
      usedBy: view.edges.filter((e) => e.to === n.id).length,
    }))
    .filter((row) => !cycles || row.node.inCycle)
    .sort((a, b) => b.usedBy - a.usedBy || b.uses - a.uses || a.node.id.localeCompare(b.node.id));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2 text-sm">
        <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <legend className="sr-only">Show items</legend>
          {toggle("Tests", tests, setTests)}
          {toggle("Types", types, setTypes)}
          {toggle("Packages", packages, setPackages)}
          {toggle("Highlight cycles", cycles, setCycles)}
        </fieldset>
        <details className="relative">
          <summary className="cursor-pointer select-none">Link kinds</summary>
          <div className="card absolute z-20 mt-1 space-y-1 p-3 shadow-lg">
            {LINK_GROUPS.map((group) => (
              <div key={group.id}>
                {toggle(group.label, !hidden.has(group.id), (on) => {
                  const next = new Set(hidden);
                  if (on) next.delete(group.id);
                  else next.add(group.id);
                  setHidden(next);
                })}
              </div>
            ))}
          </div>
        </details>
        <button type="button" className="btn btn-quiet !py-1" onClick={() => (setExpanded(null), setSelected(null))}>
          Reset
        </button>
        <div className="ml-auto flex gap-1" role="group" aria-label="View as">
          {(["graph", "list"] as const).map((value) => (
            <button key={value} type="button" className={`btn !py-1 ${mode === value ? "" : "btn-quiet"}`} aria-pressed={mode === value} onClick={() => setMode(value)}>
              {value === "graph" ? "Graph" : "List"}
            </button>
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="relative min-h-[420px] min-w-0 flex-1">
          {mode === "graph" ? (
            <div className="absolute inset-0">
              <Flow nodes={nodes} edges={edges} label="Dependency graph. Switch to List for the same items as a table." focus={selected} onPaneClick={() => setSelected(null)} />
              <p className="pointer-events-none absolute left-14 bottom-3 right-3 text-[11px] text-muted">
                Arrows point to what is used.{" "}
                {highlighting ? "Orange: what it uses. Dashed: what uses it." : "Select an item; double-click to open it."}
                {view.grouped ? ` ${view.grouped} less-connected items are grouped.` : ""}
              </p>
            </div>
          ) : (
            <div className="absolute inset-0 overflow-auto p-4">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted">
                  <tr>
                    <th className="py-1 font-medium">Item</th>
                    <th className="py-1 text-right font-medium">Uses</th>
                    <th className="py-1 text-right font-medium">Used by</th>
                    <th className="sr-only">Open</th>
                  </tr>
                </thead>
                <tbody>
                  {counts.map(({ node, uses, usedBy }) => (
                    <tr key={node.id} className={`border-t ${selected === node.id ? "bg-code" : ""}`}>
                      <td className="max-w-0 py-1.5 pr-2">
                        <button type="button" className="block w-full text-left" onClick={() => setSelected(node.id)}>
                          <span className="block truncate font-mono text-[13px]">{node.label}</span>
                          <span className="block truncate text-[11px] text-muted" title={node.path || undefined}>
                            {caption(node)}
                            {node.path ? ` · ${shortPath(node.path)}` : ""}
                          </span>
                        </button>
                      </td>
                      <td className="w-14 text-right tabular-nums">{uses}</td>
                      <td className="w-16 text-right tabular-nums">{usedBy}</td>
                      <td className="w-16 text-right">
                        {node.expandable && (
                          <button type="button" className="btn btn-quiet !py-0.5" onClick={() => expand(node.id)} aria-label={`Open ${node.label}`}>
                            Open
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {view.grouped > 0 && <p className="mt-2 text-xs text-muted">{view.grouped} less-connected items are grouped. Close a folder to see them.</p>}
            </div>
          )}
        </div>
        {selected && selected !== "more:rest" && (
          <div className="max-h-[60dvh] overflow-y-auto border-t md:max-h-none md:w-80 md:border-l md:border-t-0">
            <NodePanel
              key={selected}
              analysisId={analysisId}
              id={selected}
              view={view}
              onSelect={setSelected}
              onExpand={expand}
              onCollapse={collapse}
              onImpact={onImpact}
              onClose={() => setSelected(null)}
            />
          </div>
        )}
      </div>
    </div>
  );
}
