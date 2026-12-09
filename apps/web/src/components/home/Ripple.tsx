"use client";

import { useId, useState } from "react";
import { EDGE_LABEL, plural, TIER_LABEL, type EdgeKind, type Tier } from "@changelens/shared";
import data from "@/data/demo.json";
import type { Demo } from "@/data/demo-types";

const demo = data as unknown as Demo;
const START = "sym:src/lib/users.ts#getUser";
const STEP = 120;
/** On first load the code change shows before the ripple starts. */
const INTRO = 900;
const TAG: Record<Tier, string> = { must_update: "Must update", likely: "Likely", check: "Check" };

const SHAPES = {
  wide: { view: [1000, 390], box: [156, 46], lens: 76, font: 13, tag: 8.5 },
  narrow: { view: [360, 466], box: [112, 40], lens: 62, font: 10.5, tag: 7.5 },
} as const;

type Shape = keyof typeof SHAPES;
type Point = readonly [number, number];

const names = new Map(demo.nodes.map((n) => [n.id, n.label]));
const short = (file: string) => file.split("/").slice(-2).join("/");

/** From the thing being used to the thing that uses it: the way a change travels. */
function curve(from: Point, to: Point, [width, height]: readonly [number, number], shape: Shape) {
  const across = shape === "wide" || Math.abs(from[1] - to[1]) < height;
  const [a, b, c, d]: Point[] = across
    ? (() => {
        const start: Point = [from[0] + width / 2, from[1]];
        const end: Point = [to[0] - width / 2, to[1]];
        const mid = (start[0] + end[0]) / 2;
        return [start, [mid, start[1]], [mid, end[1]], end];
      })()
    : (() => {
        const start: Point = [from[0], from[1] + height / 2];
        const end: Point = [to[0], to[1] - height / 2];
        const mid = (start[1] + end[1]) / 2;
        return [start, [start[0], mid], [end[0], mid], end];
      })();
  return {
    path: `M${a} C${b} ${c} ${d}`,
    middle: [(a![0] + 3 * b![0] + 3 * c![0] + d![0]) / 8, (a![1] + 3 * b![1] + 3 * c![1] + d![1]) / 8] as Point,
  };
}

function Graph({
  shape,
  target,
  delay,
  onTarget,
  onHover,
}: {
  shape: Shape;
  target: string;
  delay: number;
  onTarget: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const { view, box, lens: radius, font, tag } = SHAPES[shape];
  const [lens, setLens] = useState<Point | null>(null);
  const clip = useId();
  const ripple = demo.ripples[target]!;
  const at = new Map(demo.nodes.map((n) => [n.id, n[shape] as Point]));
  const hot = new Map(
    Object.values(ripple.affected).flatMap((a) => (a.why ? [[`${a.why.from}>${a.why.to}`, a.steps] as const] : [])),
  );
  const links = demo.links.map((link) => ({ ...link, ...curve(at.get(link.to)!, at.get(link.from)!, box, shape) }));
  const origin = at.get(target)!;

  function move(event: React.PointerEvent<SVGSVGElement>) {
    if ((event.target as Element).closest("[role=button]")) return setLens(null);
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    setLens([point.x, point.y]);
  }

  return (
    <svg
      viewBox={`0 0 ${view[0]} ${view[1]}`}
      className={`ripple h-auto w-full select-none overflow-visible ${shape === "wide" ? "hidden max-h-[46vh] sm:block" : "sm:hidden"}`}
      onPointerMove={move}
      onPointerDown={move}
      onPointerLeave={(event) => event.pointerType === "mouse" && setLens(null)}
      role="group"
      aria-label="A small sample app. Choose any item to see what changing it would affect."
    >
      {/* Rings leaving the change. */}
      <g key={`rings-${target}`} aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <circle key={i} className="ring" cx={origin[0]} cy={origin[1]} r={view[0] * 0.42} style={{ animationDelay: `${delay + i * 2 * STEP}ms` }} />
        ))}
      </g>

      <g fill="none">
        {links.map((link) => (
          <path key={`${link.from}>${link.to}`} d={link.path} stroke="var(--line-strong)" strokeWidth="1.2" />
        ))}
        <g key={`hot-${target}`}>
          {links.map((link) => {
            const steps = hot.get(`${link.from}>${link.to}`);
            if (!steps) return null;
            return <path key={`${link.from}>${link.to}`} className="draw" d={link.path} pathLength={1} style={{ animationDelay: `${delay + (steps - 1) * STEP}ms` }} />;
          })}
        </g>
      </g>

      {demo.nodes.map((node) => {
        const [x, y] = at.get(node.id)!;
        const hit = ripple.affected[node.id];
        const changed = node.id === target;
        const mark = changed ? "Changed" : hit ? TAG[hit.tier] : null;
        const rect = { x: x - box[0] / 2, y: y - box[1] / 2, width: box[0], height: box[1], rx: 10 };
        return (
          <g
            key={node.id}
            role="button"
            tabIndex={0}
            aria-pressed={changed}
            aria-label={`${node.label}${mark ? `, ${mark}` : ", not affected"}. Change it.`}
            className="cursor-pointer"
            onClick={() => onTarget(node.id)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onTarget(node.id);
              }
            }}
            onPointerEnter={() => onHover(node.id)}
            onPointerLeave={() => onHover(null)}
            onFocus={() => onHover(node.id)}
            onBlur={() => onHover(null)}
          >
            <rect {...rect} className="box" fill="var(--surface)" stroke="var(--line-strong)" strokeWidth="1" />
            <text x={x} y={y + font * 0.35} textAnchor="middle" fontSize={font} fill="var(--text)" className={`font-mono ${mark ? "leaving" : ""}`} key={`name-${target}`} style={{ animationDelay: `${delay + (hit?.steps ?? 0) * STEP}ms` }}>
              {node.label}
            </text>
            {mark && (
              <g key={`mark-${target}`} className="hit" style={{ animationDelay: `${delay + (hit?.steps ?? 0) * STEP}ms` }}>
                {changed && <rect x={rect.x - 5} y={rect.y - 5} width={box[0] + 10} height={box[1] + 10} rx={14} fill="none" stroke="var(--text)" strokeWidth="1" />}
                <rect {...rect} className={`mark mark-${changed ? "changed" : hit!.tier}`} />
                <text x={x} y={y - 1} textAnchor="middle" fontSize={font} fill={changed ? "var(--bg)" : "var(--text)"} className="font-mono font-medium">
                  {node.label}
                </text>
                <text x={x} y={y + box[1] / 2 - 7} textAnchor="middle" fontSize={tag} letterSpacing="0.08em" fill={changed ? "var(--bg)" : "var(--muted)"} className="font-semibold uppercase">
                  {mark}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {lens && (
        <g pointerEvents="none" aria-hidden="true">
          <clipPath id={clip}>
            <circle cx={lens[0]} cy={lens[1]} r={radius} />
          </clipPath>
          <g clipPath={`url(#${clip})`}>
            <circle cx={lens[0]} cy={lens[1]} r={radius} fill="var(--bg)" />
            {links.map((link) => (
              <path key={`${link.from}>${link.to}`} d={link.path} fill="none" stroke="var(--accent)" strokeWidth="1.5" />
            ))}
            {demo.nodes.map((node) => {
              const [x, y] = at.get(node.id)!;
              return (
                <g key={node.id}>
                  <rect x={x - box[0] / 2} y={y - box[1] / 2} width={box[0]} height={box[1]} rx={10} fill="var(--code)" stroke="var(--accent)" strokeDasharray="3 3" />
                  <text x={x} y={y + 3} textAnchor="middle" fontSize={font * 0.74} fill="var(--muted)" className="font-mono">
                    {short(node.file)}:{node.line}
                  </text>
                </g>
              );
            })}
            {links
              .map((link) => ({ link, far: Math.hypot(link.middle[0] - lens[0], link.middle[1] - lens[1]) }))
              .filter(({ far }) => far < radius)
              .sort((a, b) => a.far - b.far)
              .slice(0, 1)
              .map(({ link }) => (
                <circle key="dot" cx={link.middle[0]} cy={link.middle[1]} r="4" fill="var(--accent)" />
              ))}
          </g>
          <circle cx={lens[0]} cy={lens[1]} r={radius} fill="none" stroke="var(--text)" strokeWidth="1.5" />
          <LensLabel links={links} lens={lens} radius={radius} font={font} view={view} />
        </g>
      )}
    </svg>
  );
}

/** The evidence for the link nearest the middle of the lens, written under it. */
function LensLabel({
  links,
  lens,
  radius,
  font,
  view,
}: {
  links: { from: string; to: string; kind: EdgeKind; file: string; line: number; middle: Point }[];
  lens: Point;
  radius: number;
  font: number;
  view: readonly [number, number];
}) {
  const nearest = links
    .map((link) => ({ link, far: Math.hypot(link.middle[0] - lens[0], link.middle[1] - lens[1]) }))
    .sort((a, b) => a.far - b.far)[0];
  if (!nearest || nearest.far > radius) return null;
  const { link } = nearest;
  const lines = [`${names.get(link.from)} ${EDGE_LABEL[link.kind]} ${names.get(link.to)}`, `${link.file}:${link.line}`];
  const width = Math.max(...lines.map((l) => l.length)) * font * 0.56 + 20;
  const height = font * 3.1;
  const x = Math.min(Math.max(lens[0] - width / 2, 2), view[0] - width - 2);
  const below = lens[1] + radius + 6;
  const y = below + height > view[1] ? lens[1] - radius - height - 6 : below;
  return (
    <g>
      <rect x={x} y={y} width={width} height={height} rx={8} fill="var(--text)" />
      {lines.map((line, i) => (
        <text key={i} x={x + width / 2} y={y + font * (1.25 + i * 1.25)} textAnchor="middle" fontSize={font * 0.88} fill="var(--bg)" className="font-mono">
          {line}
        </text>
      ))}
    </g>
  );
}

function CodeChip({ target, delay }: { target: string; delay: number }) {
  if (target !== START) {
    return (
      <p className="rise font-mono text-sm" key={target}>
        <span className="text-muted">change </span>
        <span className="rounded-md border px-2 py-1" style={{ borderColor: "var(--text)" }}>
          {names.get(target)}
        </span>
      </p>
    );
  }
  return (
    <p className="flex flex-wrap items-center justify-center gap-2 font-mono text-sm" aria-label="getUser(id) becomes getUser(id, orgId)">
      <span className="rounded-md border px-2 py-1 text-muted line-through" aria-hidden="true">
        getUser(id)
      </span>
      <span aria-hidden="true" className="text-muted">
        →
      </span>
      <span aria-hidden="true" className="hit rounded-md border px-2 py-1" style={{ borderColor: "var(--text)", animationDelay: `${delay ? 350 : 0}ms` }}>
        getUser(id, <span style={{ color: "var(--accent)" }}>orgId</span>)
      </span>
    </p>
  );
}

export function Ripple() {
  const [{ target, delay }, setRun] = useState({ target: START, delay: INTRO });
  const [hover, setHover] = useState<string | null>(null);
  const ripple = demo.ripples[target]!;
  const affected = Object.entries(ripple.affected);
  const maxSteps = Math.max(0, ...affected.map(([, a]) => a.steps));
  const why = hover ? ripple.affected[hover]?.why : null;
  const hovered = hover ? demo.nodes.find((n) => n.id === hover) : null;
  const run = (id: string) => setRun({ target: id, delay: 0 });

  const counts = [
    ripple.mustFiles && `${plural(ripple.mustFiles, "file")} must change`,
    ripple.routes && `${plural(ripple.routes, "API route")} in reach`,
    ripple.pages && `${plural(ripple.pages, "page")} in reach`,
  ].filter(Boolean) as string[];

  return (
    <figure className="flex w-full flex-col items-center gap-3">
      <div className="flex min-h-9 flex-wrap items-center justify-center gap-x-5 gap-y-2">
        <CodeChip target={target} delay={delay} />
        <p className="rise font-semibold tracking-tight sm:text-lg" key={target} style={{ animationDelay: `${delay + (maxSteps + 1) * STEP}ms` }} aria-live="polite">
          {counts.length ? counts.join(" · ") : ripple.verdict.replace(/`/g, "")}
        </p>
      </div>
      <Graph shape="wide" target={target} delay={delay} onTarget={run} onHover={setHover} />
      <Graph shape="narrow" target={target} delay={delay} onTarget={run} onHover={setHover} />

      <figcaption className="w-full space-y-2 text-center">
        <ul className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted">
          {(["must_update", "likely", "check"] as Tier[]).map((tier) => (
            <li key={tier} className="flex items-center gap-1.5">
              <span aria-hidden="true" className={`tier-${tier} inline-block size-3 rounded-[3px]`} />
              {TIER_LABEL[tier]}
            </li>
          ))}
        </ul>
        <p className="min-h-5 truncate text-xs text-muted">
          {why ? (
            <span className="font-mono">
              {names.get(why.from)} {EDGE_LABEL[why.kind]} {names.get(why.to)} · {why.file}:{why.line}
            </span>
          ) : hovered ? (
            <span className="font-mono">
              {hovered.file}:{hovered.line}
            </span>
          ) : (
            <>
              <span className="hidden sm:inline">Click any box to change it. Move over a link to see the line behind it.</span>
              <span className="sm:hidden">Tap a box to change it. Tap a link to see the line behind it.</span>
            </>
          )}
        </p>
      </figcaption>

      <ul className="sr-only">
        {affected.map(([id, item]) => (
          <li key={id}>
            {names.get(id)}: {TIER_LABEL[item.tier]}
            {item.why ? `, because ${names.get(item.why.from)} ${EDGE_LABEL[item.why.kind]} ${names.get(item.why.to)} at ${item.why.file} line ${item.why.line}` : ""}
          </li>
        ))}
      </ul>
    </figure>
  );
}
