import { prisma } from "./db";
import { getUser } from "./users";

export async function listOrders(userId: string) {
  const user = await getUser(userId);
  return prisma.order.findMany({ where: { userId: user?.id } });
}
