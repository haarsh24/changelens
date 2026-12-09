"use client";

import Link from "next/link";
import type { Config } from "@/lib/api-types";
import { api, useApi } from "@/lib/client";
import { Logo } from "./ui";

export function HeaderLinks() {
  const { data } = useApi<Config>("/api/config");
  return (
    <nav className="flex items-center gap-1">
      <Link href="/privacy" className="btn btn-quiet">
        Privacy
      </Link>
      {data?.github && !data.user && (
        <a href="/api/auth/login" className="btn btn-quiet">
          Sign in with GitHub
        </a>
      )}
      {data?.github && data.user && (
        <>
          <Link href="/repos" className="btn btn-quiet">
            My repos
          </Link>
          <button
            className="btn btn-quiet"
            onClick={() => api("/api/auth/logout", { method: "POST" }).then(() => location.assign("/"))}
          >
            Sign out
          </button>
        </>
      )}
      {data?.access === "password" && (
        <button
          className="btn btn-quiet"
          onClick={() => api("/api/lock", { method: "DELETE" }).then(() => location.assign("/lock"))}
        >
          Lock
        </button>
      )}
    </nav>
  );
}

export function SiteHeader() {
  return (
    <header className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
      <Logo />
      <HeaderLinks />
    </header>
  );
}
