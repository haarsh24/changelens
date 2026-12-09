"use client";

import Link from "next/link";
import type { Config } from "@/lib/api-types";
import { api, useApi } from "@/lib/client";
import { Logo } from "./ui";

export function AccountLinks() {
  const { data } = useApi<Config>("/api/config");
  if (!data?.github) return null;
  if (!data.user) {
    return (
      <a href="/api/auth/login" className="btn btn-quiet">
        Sign in with GitHub
      </a>
    );
  }
  return (
    <span className="flex items-center gap-1">
      <Link href="/repos" className="btn btn-quiet">
        My repos
      </Link>
      <button
        className="btn btn-quiet"
        onClick={() => api("/api/auth/logout", { method: "POST" }).then(() => location.assign("/"))}
      >
        Sign out
      </button>
    </span>
  );
}

export function SiteHeader() {
  return (
    <header className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
      <Logo />
      <AccountLinks />
    </header>
  );
}
