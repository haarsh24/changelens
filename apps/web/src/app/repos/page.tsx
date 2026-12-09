import type { Metadata } from "next";
import { RepoList } from "@/components/RepoList";
import { SiteHeader } from "@/components/SiteHeader";

export const metadata: Metadata = { title: "My repos", robots: { index: false } };

export default function ReposPage() {
  return (
    <>
      <SiteHeader />
      <main>
        <RepoList />
      </main>
    </>
  );
}
