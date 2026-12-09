import { prisma } from "./db";

export interface User {
  id: string;
  email: string;
  name: string;
}

export async function getUser(id: string) {
  return prisma.user.findUnique({ where: { id } });
}

export function displayName(user: User) {
  return user.name || user.email;
}
