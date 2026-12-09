import { z } from "zod";
import { getRepo, setAiEnabled } from "@changelens/db";
import { canView } from "@/server/access";
import { HttpError, notFound, readBody, route } from "@/server/http";
import { getViewer } from "@/server/session";

export const POST = route<{ id: string }>(async (request, { id }) => {
  const { enabled } = await readBody(request, z.object({ enabled: z.boolean() }));
  const viewer = await getViewer();
  if (!viewer) throw new HttpError(401, "Sign in to change this.");
  const repo = await getRepo(id);
  if (!repo || !(await canView(repo, viewer))) throw notFound();
  await setAiEnabled(viewer.user.id, id, enabled);
  return { enabled };
});
