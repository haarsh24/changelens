import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CoChange } from "@changelens/shared";

const run = promisify(execFile);

/** Files that tend to change in the same commit. A hint from history, not proof. */
export async function readCoChanges(repoDir: string, files: Set<string>): Promise<CoChange[]> {
  let log: string;
  try {
    const { stdout } = await run(
      "git",
      [
        "-C", repoDir,
        "-c", "core.quotepath=false",
        "-c", "core.fsmonitor=false",
        "-c", "core.hooksPath=/dev/null",
        "log", "--no-merges", "--no-renames", "--name-only", "--relative", "-n", "500", "--pretty=format:%x01",
      ],
      {
        maxBuffer: 32 * 1024 * 1024,
        timeout: 60_000,
        env: {
          PATH: process.env.PATH,
          NODE_ENV: process.env.NODE_ENV,
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_TERMINAL_PROMPT: "0",
        },
      },
    );
    log = stdout;
  } catch {
    return [];
  }

  const totals = new Map<string, number>();
  const pairs = new Map<string, Map<string, number>>();
  for (const commit of log.split("\u0001")) {
    const all = commit.split("\n").map((l) => l.trim()).filter(Boolean);
    if (all.length > 30) continue;
    const touched = all.filter((f) => files.has(f));
    for (const file of touched) {
      totals.set(file, (totals.get(file) ?? 0) + 1);
      for (const other of touched) {
        if (other === file) continue;
        if (!pairs.has(file)) pairs.set(file, new Map());
        pairs.get(file)!.set(other, (pairs.get(file)!.get(other) ?? 0) + 1);
      }
    }
  }

  const out: CoChange[] = [];
  for (const [file, others] of pairs) {
    const total = totals.get(file)!;
    out.push(
      ...[...others]
        .map(([other, count]) => ({ file, other, count, ratio: count / total }))
        .filter((c) => c.count >= 3 && c.ratio >= 0.3)
        .sort((a, b) => b.ratio - a.ratio || b.count - a.count)
        .slice(0, 10),
    );
  }
  return out;
}
