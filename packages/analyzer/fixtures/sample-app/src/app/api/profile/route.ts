import { getUser } from "@/lib/users";

export async function GET() {
  const user = await getUser("me");
  return Response.json(user);
}
