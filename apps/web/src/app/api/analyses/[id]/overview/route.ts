import { requireAnalysis } from "@/server/access";
import { HttpError, route } from "@/server/http";

export const GET = route<{ id: string }>(async (_request, { id }) => {
  const { analysis } = await requireAnalysis(id);
  if (!analysis.overview) throw new HttpError(409, "This analysis is not ready yet.");
  return analysis.overview;
});
