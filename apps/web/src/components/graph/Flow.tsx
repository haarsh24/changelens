"use client";

import "@xyflow/react/style.css";
import {
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from "@xyflow/react";
import { useEffect, useRef, useState } from "react";

export interface CardData extends Record<string, unknown> {
  title: string;
  caption: string;
  tag?: string;
  tone: "changed" | "must_update" | "likely" | "check" | "none" | "selected";
  faded?: boolean;
  mono?: boolean;
  onSelect?: () => void;
  onOpen?: () => void;
  label: string;
}

export type CardNode = Node<CardData, "card">;

export const CARD = { width: 216, height: 54 };

function Card({ data }: NodeProps<CardNode>) {
  const tone = data.tone === "selected" ? "" : `tier-${data.tone}`;
  return (
    <>
      <Handle type="target" position={Position.Left} className="!opacity-0" isConnectable={false} />
      <button
        type="button"
        onClick={data.onSelect}
        onDoubleClick={data.onOpen}
        aria-label={data.label}
        className={`nodrag nopan pointer-events-auto flex flex-col justify-center rounded-[10px] px-3 text-left transition-opacity duration-200 ${data.tone === "changed" ? "" : "bg-surface"} ${tone}`}
        style={{
          width: CARD.width,
          height: CARD.height,
          opacity: data.faded ? 0.28 : 1,
          ...(data.tone === "selected" ? { border: "2px solid var(--text)" } : {}),
        }}
      >
        <span className={`w-full truncate text-[13px] font-medium ${data.mono ? "font-mono" : ""}`}>{data.title}</span>
        <span className="flex w-full items-center justify-between gap-2 text-[11px] opacity-70">
          <span className="truncate">{data.caption}</span>
          {data.tag && <span className="shrink-0 font-semibold uppercase tracking-wide">{data.tag}</span>}
        </span>
      </button>
      <Handle type="source" position={Position.Right} className="!opacity-0" isConnectable={false} />
      {/* For links between two cards stacked in one column. They come last: an edge that names no
          handle takes the first one of its type. */}
      <Handle id="top" type="target" position={Position.Top} className="!opacity-0" isConnectable={false} />
      <Handle id="bottom" type="source" position={Position.Bottom} className="!opacity-0" isConnectable={false} />
    </>
  );
}

export type HeadingNode = Node<{ text: string }, "heading">;

function Heading({ data }: NodeProps<HeadingNode>) {
  return (
    <div className="text-[11px] font-semibold uppercase tracking-widest text-muted" style={{ width: CARD.width }}>
      {data.text}
    </div>
  );
}

const nodeTypes = { card: Card, heading: Heading };

/** Below this, labels stop being readable. */
const READABLE = 0.8;
const PAD = 28;

/**
 * Where to look first: everything centred if it fits at a readable size, otherwise from the left
 * and top (or around the focused node), with panning for the rest.
 */
function viewFor(nodes: (CardNode | HeadingNode)[], width: number, height: number, focus?: string | null) {
  const left = Math.min(...nodes.map((n) => n.position.x));
  const top = Math.min(...nodes.map((n) => n.position.y));
  const wide = Math.max(...nodes.map((n) => n.position.x)) + CARD.width - left;
  const tall = Math.max(...nodes.map((n) => n.position.y)) + CARD.height - top;
  const zoom = Math.max(READABLE, Math.min(1, (width - PAD * 2) / wide, (height - PAD * 2) / tall));
  const target = nodes.find((n) => n.id === focus)?.position;
  const along = (size: number, from: number, length: number, at: number | undefined) => {
    if (length * zoom <= size - PAD * 2) return (size - length * zoom) / 2 - from * zoom;
    return at === undefined ? PAD - from * zoom : size / 2 - at * zoom;
  };
  return {
    x: along(width, left, wide, target && target.x + CARD.width / 2),
    y: along(height, top, tall, target && target.y + CARD.height / 2),
    zoom,
  };
}

export function Flow({
  nodes,
  edges,
  label,
  focus,
  onPaneClick,
}: {
  nodes: (CardNode | HeadingNode)[];
  edges: Edge[];
  label: string;
  focus?: string | null;
  onPaneClick?: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [instance, setInstance] = useState<ReactFlowInstance<CardNode | HeadingNode, Edge>>();
  const latest = useRef({ nodes, focus });
  latest.current = { nodes, focus };
  const signature = nodes.map((n) => n.id).join("|");

  // Only a different set of nodes moves the view; selecting one must not.
  useEffect(() => {
    const box = frame.current;
    if (!instance || !box?.clientWidth || !latest.current.nodes.length) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    void instance.setViewport(viewFor(latest.current.nodes, box.clientWidth, box.clientHeight, latest.current.focus), {
      duration: reduced ? 0 : 200,
    });
  }, [instance, signature]);

  return (
    <div ref={frame} className="h-full w-full" role="group" aria-label={label}>
      <ReactFlow
        nodes={nodes.map((n) => ({ ...n, initialWidth: CARD.width, initialHeight: n.type === "heading" ? 16 : CARD.height }))}
        edges={edges}
        nodeTypes={nodeTypes}
        onInit={setInstance}
        onPaneClick={onPaneClick}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        minZoom={0.15}
        maxZoom={1.6}
        // Double-click opens a folder or file instead.
        zoomOnDoubleClick={false}
      >
        <Controls showInteractive={false} fitViewOptions={{ padding: 0.12, maxZoom: 1 }} />
      </ReactFlow>
    </div>
  );
}
