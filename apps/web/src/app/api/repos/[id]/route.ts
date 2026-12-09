import { deleteRepo, getRepo, getUserRepo, unlinkUserRepo } from "@changelens/db";
import { canView } from "@/server/access";
import { HttpError, notFound, route } from "@/server/http";
import { getViewer } from "@/server/session";

export const DELETE = route<{ id: string }>(async (_request, { id }) => {
  const viewer = await getViewer();
  if (!viewer) throw new HttpError(401, "Sign in to delete a repository.");
  const repo = await getRepo(id);
  if (!repo || !(await getUserRepo(viewer.user.id, id)) || !(await canView(repo, viewer))) throw notFound();

  const others = await unlinkUserRepo(viewer.user.id, id);
  // Private data is always erased. A public analysis is shared, so it goes when nobody else keeps it.
  const erased = repo.isPrivate || others === 0;
  if (erased) await deleteRepo(id);
  return { erased };
});
