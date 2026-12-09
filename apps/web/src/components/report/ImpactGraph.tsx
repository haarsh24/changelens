"use client";

import type { Edge } from "@xyflow/react";
import { useMemo } from "react";
import { LIMITS, type AffectedItem, type ImpactReport } from "@changelens/shared";
import { CARD, Flow, type CardNode, type HeadingNode } from "../graph/Flow";
import { KIND_LABEL, TIER_TAG } from "../ui";

const COLUMNS = ["Changed", "1 step", "2 steps", "3+ steps"];
const RANK = { must_update: 0, likely: 1, check: 2 };
const COLUMN_WIDTH = CARD.width + 56;
const ROW_HEIGHT = CARD.height + 18;

export function itemKey(item: AffectedItem) {
  return item.nodeId;
}

/** Changed on the left; each column to the right is one step further from the change. */
export function ImpactGraph({
  report,
  selected,
  onSelect,
}: {
  report: ImpactReport;
  selected: string | null;
  onSelect: (nodeId: string | null) => void;
}) {
  const { columns, placed } = useMemo(() => {
    const columns: { id: string; item?: AffectedItem; more?: number }[][] = [[], [], [], []];
    columns[0] = report.targets.map((t) => ({ id: t.nodeId }));
    for (const item of [...report.affected].sort((a, b) => RANK[a.tier] - RANK[b.tier])) {
      columns[Math.min(item.steps, 3)].push({ id: item.nodeId, item });
    }
    // A route sits directly under the handler it belongs to.
    for (const column of columns.slice(1)) {
      for (const entry of [...column]) {
        const step = entry.item?.path[0];
        if (step?.kind !== "handled_by") continue;
        const from = column.indexOf(entry);
        if (!column.some((c) => c.id === step.to)) continue;
        column.splice(from, 1);
        column.splice(column.findIndex((c) => c.id === step.to) + 1, 0, entry);
      }
    }
    const total = columns.reduce((sum, c) => sum + c.length, 0);
    if (total > LIMITS.maxGraphNodes) {
      const keep = Math.floor(LIMITS.maxGraphNodes / 4) - 1;
      columns.forEach((column, i) => {
        if (column.length > keep) {
          columns[i] = [...column.slice(0, keep), { id: `more:${i}`, more: column.length - keep }];
        }
      });
    }
    const placed = new Map<string, number>();
    columns.forEach((column, x) => column.forEach((entry) => placed.set(entry.id, x)));
    return { columns, placed };
  }, [report]);

  const onPath = useMemo(() => {
    const item = report.affected.find((a) => a.nodeId === selected);
    if (!item) return null;
    return {
      nodes: new Set([item.nodeId, ...item.path.flatMap((p) => [p.from, p.to])]),
      edges: new Set(item.path.map((p) => `${p.to}>${p.from}`)),
    };
  }, [report, selected]);

  const nodes: (CardNode | HeadingNode)[] = [];
  const used = columns.map((c) => c.length > 0);
  columns.forEach((column, x) => {
    if (!used[x]) return;
    nodes.push({ id: `heading:${x}`, type: "heading", position: { x: x * COLUMN_WIDTH, y: -30 }, data: { text: COLUMNS[x] } });
    column.forEach(({ id, item, more }, y) => {
      const position = { x: x * COLUMN_WIDTH, y: y * ROW_HEIGHT };
      if (more) {
        nodes.push({
          id,
          type: "card",
          position,
          data: { title: `${more} more`, caption: "grouped; see the list", tone: "none", label: `${more} more items, see the list` },
        });
        return;
      }
      const node = report.nodes[id];
      const tone = item ? item.tier : "changed";
      // Two path segments tell apart the many files called route.ts, page.tsx or __init__.py.
      const where = node?.path ? `${node.path.split("/").slice(-2).join("/")}:${node.line}` : node ? KIND_LABEL[node.kind] : "";
      nodes.push({
        id,
        type: "card",
        position,
        data: {
          title: node?.name ?? id,
          caption: item?.source === "history" ? "from history" : where,
          tag: item ? TIER_TAG[item.tier] : "Changed",
          tone,
          mono: node?.kind !== "route" && node?.kind !== "page",
          faded: !!onPath && !!item && !onPath.nodes.has(id),
          label: `${node?.name ?? id}, ${item ? TIER_TAG[item.tier] : "changed"}, ${where}`,
          onSelect: item ? () => onSelect(selected === id ? null : id) : undefined,
        },
      });
    });
  });

  const edges: Edge[] = [];
  for (const item of report.affected) {
    const step = item.path[0];
    if (!step || !placed.has(item.nodeId) || !placed.has(step.to)) continue;
    const highlighted = onPath?.edges.has(`${step.to}>${step.from}`);
    const column = placed.get(item.nodeId)!;
    const stacked = placed.get(step.to) === column;
    // A line to a card further up the same column would run through the ones in between.
    const row = (id: string) => columns[column]!.findIndex((entry) => entry.id === id);
    if (stacked && row(item.nodeId) !== row(step.to) + 1) continue;
    edges.push({
      id: `${step.to}>${item.nodeId}`,
      source: step.to,
      target: item.nodeId,
      ...(stacked ? { sourceHandle: "bottom", targetHandle: "top", type: "straight" } : {}),
      zIndex: highlighted ? 1 : 0,
      style: {
        stroke: highlighted ? "var(--text)" : "var(--line-strong)",
        strokeWidth: highlighted ? 2 : 1.25,
        strokeDasharray: step.confidence === "possible" ? "4 4" : undefined,
        opacity: onPath && !highlighted ? 0.35 : 1,
      },
    });
  }

  return <Flow nodes={nodes} edges={edges} label="Impact graph. The same items are listed in the report." onPaneClick={() => onSelect(null)} />;
}
