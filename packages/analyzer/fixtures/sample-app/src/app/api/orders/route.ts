import { listOrders } from "@/lib/orders";

export async function GET() {
  return Response.json(await listOrders("me"));
}
