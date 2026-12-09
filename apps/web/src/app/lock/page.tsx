import type { Metadata } from "next";
import { LockForm } from "@/components/LockForm";
import { Logo } from "@/components/ui";

export const metadata: Metadata = { title: "Locked", robots: { index: false } };

export default function LockPage() {
  return (
    <main className="mx-auto flex min-h-[calc(100dvh-var(--footer-h))] w-full max-w-sm flex-col justify-center px-4">
      <Logo />
      <h1 className="mt-6 text-2xl font-semibold tracking-tight">This server is private</h1>
      <p className="mt-2 text-muted">Enter the password to continue. Nothing is shown until you do.</p>
      <LockForm />
    </main>
  );
}
