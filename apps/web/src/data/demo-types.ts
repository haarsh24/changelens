/** The shape of demo.json, which scripts/build-demo.ts writes. */
import type { ChangeType, EdgeKind, Tier } from "@changelens/shared";

type Point = [number, number];

export interface DemoLink {
  from: string;
  to: string;
  kind: EdgeKind;
  file: string;
  line: number;
}

export interface DemoRipple {
  changeType: ChangeType;
  verdict: string;
  mustFiles: number;
  routes: number;
  pages: number;
  affected: Record<string, { tier: Tier; steps: number; why: DemoLink | null }>;
}

export interface Demo {
  nodes: { id: string; label: string; kind: string; file: string; line: number; wide: Point; narrow: Point }[];
  links: DemoLink[];
  ripples: Record<string, DemoRipple>;
  proof: { name: string; why: string; file: string; line: number; code: { n: number; text: string }[] };
}
