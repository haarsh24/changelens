import { z } from "zod";
import { listUserRepos } from "@changelens/db";
import type { RepoListItem } from "@/lib/api-types";
import { addRepository } from "@/server/add-repository";
import { canView } from "@/server/access";
import { HttpError, readBody, route } from "@/server/http";
import { repoInfo } from "@/server/serialize";
import { getViewer } from "@/server/session";

const body = z.object({
  url: z.string().min(1).max(300),
  ref: z.string().max(200).optional(),
  subfolder: z.string().max(300).optional(),
  preferCached: z.boolean().optional(),
});

// On Vercel the analysis runs inside this request.
export const maxDuration = 300;

export const POST = route(async (request) => addRepository(request, await readBody(request, body)));

export const GET = route(async (): Promise<{ repos: RepoListItem[] }> => {
  const viewer = await getViewer();
  if (!viewer) throw new HttpError(401, "Sign in to see your repositories.");
  const rows = await listUserRepos(viewer.user.id);
  const visible = await Promise.all(rows.map(async (row) => ((await canView(row.repo, viewer)) ? row : null)));
  return {
    repos: visible.flatMap((row) =>
      row
        ? [
            {
              repo: repoInfo(row.repo),
              aiEnabled: row.aiEnabled,
              analysis: row.analysis
                ? {
                    id: row.analysis.id,
                    status: row.analysis.status as NonNullable<RepoListItem["analysis"]>["status"],
                    sha: row.analysis.sha,
                    createdAt: row.analysis.createdAt.toISOString(),
                    error: row.analysis.error,
                  }
                : null,
            },
          ]
        : [],
    ),
  };
});
