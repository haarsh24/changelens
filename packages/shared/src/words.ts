import type { ChangeType, EdgeKind, NodeKind, Tier } from "./types";

export const TIER_LABEL: Record<Tier, string> = {
  must_update: "Must update",
  likely: "Likely affected",
  check: "Check",
};

export const CHANGE_LABEL: Record<ChangeType, string> = {
  logic: "Edit logic",
  signature: "Change signature",
  rename: "Rename / move",
  delete: "Delete",
};

export const EDGE_LABEL: Record<EdgeKind, string> = {
  imports: "imports",
  calls: "calls",
  references: "uses",
  extends: "extends",
  handled_by: "is handled by",
  requests: "requests",
  reads: "reads",
  writes: "writes",
  uses_env: "reads env",
  tests: "tests",
  uses_package: "uses package",
};

/** Which change types make sense for a kind of node. */
export function changeTypesFor(kind: NodeKind): { value: ChangeType; label: string }[] {
  const all: ChangeType[] =
    kind === "type" ? ["signature", "rename", "delete"] : ["logic", "signature", "rename", "delete"];
  if (kind === "package") {
    return [
      { value: "logic", label: "Upgrade" },
      { value: "delete", label: "Remove" },
    ];
  }
  return all.map((value) => ({ value, label: CHANGE_LABEL[value] }));
}

export function plural(count: number, word: string, many = `${word}s`): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? word : many}`;
}
