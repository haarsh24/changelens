import { Avatar } from "@/components/Avatar";

export default async function ProfilePage() {
  const user = await fetch("/api/profile").then((r) => r.json());
  return <Avatar name={user.name} />;
}
