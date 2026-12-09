import "server-only";
import { listEgress, storageFacts } from "@changelens/db";
import { aiEnabled, AI_HOSTS, isThisComputer } from "@changelens/shared";
import type { Privacy } from "@/lib/api-types";
import { accessMode } from "./boundary";

const GITHUB_REASONS = [
  { host: "github.com", why: "Reads the repositories you add" },
  { host: "api.github.com", why: "Repository details, pull requests and sign-in" },
  { host: "codeload.github.com", why: "Downloads the repository" },
  { host: "raw.githubusercontent.com", why: "Code snippets you open" },
];

function whereStored(): Pick<Privacy["storage"], "kind" | "where"> {
  if (process.env.CHANGELENS_STORAGE === "embedded") {
    return { kind: "embedded", where: "In the .data folder next to the app, on this computer" };
  }
  const host = URL.parse(process.env.DATABASE_URL || process.env.POSTGRES_URL || "")?.hostname;
  if (host && isThisComputer(host)) return { kind: "this-computer", where: "In a Postgres database on this computer" };
  // Only the name of the machine is shown: never the user name or password.
  return { kind: "elsewhere", where: host ? `In the database at ${host}, which is not this computer` : "In the database you configured" };
}

export async function getPrivacy(): Promise<Privacy> {
  const mode = accessMode();
  const access = mode === "unconfigured" ? "open" : mode;
  const [facts, observed] = await Promise.all([storageFacts(), listEgress()]);
  const ai = aiEnabled();
  return {
    access,
    storage: { ...whereStored(), ...facts },
    outbound: {
      allowed: [...GITHUB_REASONS, ...(ai ? AI_HOSTS.map((host) => ({ host, why: "AI features you switched on" })) : [])],
      ai,
      observed: observed.map((row) => ({ host: row.host, requests: row.requests, blocked: row.blocked, lastAt: row.lastAt.toISOString() })),
    },
    // On an open server anyone could press it.
    canErase: access !== "open",
  };
}
