export interface GitHubTarget {
  owner: string;
  repo: string;
  ref?: string;
  pr?: number;
}

export class InvalidRepoUrl extends Error {
  constructor() {
    super("Enter a GitHub link such as github.com/owner/repo.");
    this.name = "InvalidRepoUrl";
  }
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO = /^[A-Za-z0-9_.-]{1,100}$/;
const REF = /^(?!-)(?!.*\.\.)[A-Za-z0-9_./-]{1,200}$/;

/** Accepts only github.com repositories and pull requests. Anything else throws. */
export function parseGitHubUrl(input: string): GitHubTarget {
  const raw = input.trim();
  if (!raw || raw.length > 300 || /[\s\\%?#@:]/.test(raw.replace(/^https:\/\//i, "").replace(/[?#].*$/, ""))) {
    throw new InvalidRepoUrl();
  }
  let rest = raw.replace(/^https:\/\//i, "").replace(/[?#].*$/, "");
  if (/^[a-z]+:\/\//i.test(raw) && !/^https:\/\//i.test(raw)) throw new InvalidRepoUrl();

  const parts = rest.split("/").filter(Boolean);
  if (parts[0]?.toLowerCase() === "github.com" || parts[0]?.toLowerCase() === "www.github.com") {
    parts.shift();
  } else if (parts.length !== 2 || /^https:/i.test(raw) || parts[0].includes(".")) {
    // Without a host, only the "owner/repo" shorthand is allowed.
    throw new InvalidRepoUrl();
  }

  const [owner, repoRaw, kind, ...tail] = parts;
  const repo = repoRaw?.replace(/\.git$/i, "");
  if (!owner || !repo || !OWNER.test(owner) || !REPO.test(repo) || repo === "." || repo === "..") {
    throw new InvalidRepoUrl();
  }

  if (kind === undefined) return { owner, repo };
  if (kind === "pull" && /^\d{1,9}$/.test(tail[0] ?? "")) return { owner, repo, pr: Number(tail[0]) };
  if (kind === "tree" && tail.length) {
    const ref = tail.join("/");
    if (REF.test(ref)) return { owner, repo, ref };
  }
  throw new InvalidRepoUrl();
}

export function isSafeRef(ref: string): boolean {
  return REF.test(ref);
}

/** A repo-relative folder with no way to climb out. */
export function isSafeSubfolder(path: string): boolean {
  return (
    path.length <= 300 &&
    !path.startsWith("/") &&
    !path.startsWith("-") &&
    !path.includes("\\") &&
    !path.includes("\0") &&
    path.split("/").every((part) => part !== ".." && part !== ".git")
  );
}
