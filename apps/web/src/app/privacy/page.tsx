import type { Metadata } from "next";
import { ErasePanel } from "@/components/ErasePanel";
import { SiteHeader } from "@/components/SiteHeader";
import type { AccessMode } from "@/lib/api-types";
import { getPrivacy } from "@/server/privacy";

export const metadata: Metadata = { title: "Privacy", robots: { index: false } };
// What it says is a fact about the running server, not about the build.
export const dynamic = "force-dynamic";

const TITLE: Record<AccessMode, string> = {
  "this-computer": "Your data stays on this computer",
  password: "Your data stays on this server",
  open: "This is an open server",
};
const REACH: Record<AccessMode, string> = {
  "this-computer": "Only this computer. The server does not answer other computers on the network.",
  password: "Anyone with the password. Everything is locked until it is entered.",
  open: "Anyone who can reach it. It has no password, so use it for public repositories only.",
};

const size = (bytes: number) => (bytes < 1e6 ? `${Math.round(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);
const number = (n: number) => n.toLocaleString("en-US");
const count = (n: number, one: string, many: string) => `${number(n)} ${n === 1 ? one : many}`;

export default async function PrivacyPage() {
  const p = await getPrivacy();
  const { counts } = p.storage;
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl px-4 pb-20 pt-6 sm:px-6">
        <h1 className="text-balance text-3xl font-semibold tracking-tight">{TITLE[p.access]}</h1>
        <p className="mt-2 text-muted">What is stored, who can reach it and where it can go. Read from this server just now.</p>

        <dl className="mt-8 grid gap-4 sm:grid-cols-2">
          <div className="card p-4" data-testid="privacy-stored">
            <dt className="font-semibold">Stored</dt>
            <dd className="mt-1 text-sm">{p.storage.where}</dd>
            <dd className="mt-2 text-sm text-muted">
              {count(counts.repos, "repository", "repositories")} · {count(counts.analyses, "analysis", "analyses")} ·{" "}
              {count(counts.nodes, "symbol or file", "symbols and files")} · {count(counts.edges, "link", "links")} ·{" "}
              {size(p.storage.bytes)}
            </dd>
            <dd className="mt-2 text-sm text-muted">Names, paths, line numbers and links. No source code.</dd>
          </div>
          <div className="card p-4" data-testid="privacy-reach">
            <dt className="font-semibold">Who can reach it</dt>
            <dd className="mt-1 text-sm">{REACH[p.access]}</dd>
          </div>
        </dl>

        <section className="mt-8" data-testid="privacy-outbound">
          <h2 className="font-semibold">What it may contact</h2>
          <p className="mt-1 text-sm text-muted">
            Only these hosts. Any other address is refused by the server, and your browser may only talk to this app.
            {p.outbound.ai
              ? " AI is on: when you press an AI button, the names and snippets you selected are sent to the AI service."
              : " AI is off, so nothing goes to an AI service."}
          </p>
          <ul className="mt-3 divide-y rounded-lg border">
            {p.outbound.allowed.map((a) => (
              <li key={a.host} className="flex items-baseline justify-between gap-4 px-3 py-2 text-sm">
                <span className="font-mono">{a.host}</span>
                <span className="text-muted">{a.why}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="mt-8" data-testid="privacy-observed">
          <h2 className="font-semibold">What it has contacted</h2>
          {p.outbound.observed.length === 0 ? (
            <p className="mt-1 text-sm text-muted">Nothing yet. Add a repository and it will show up here.</p>
          ) : (
            <table className="mt-3 w-full text-left text-sm">
              <thead className="text-muted">
                <tr>
                  <th className="py-1 font-normal">Host</th>
                  <th className="py-1 text-right font-normal">Requests</th>
                  <th className="py-1 text-right font-normal">Blocked</th>
                  <th className="py-1 text-right font-normal">Last</th>
                </tr>
              </thead>
              <tbody>
                {p.outbound.observed.map((o) => (
                  <tr key={o.host} className="border-t">
                    <td className="py-1.5 font-mono">{o.host}</td>
                    <td className="py-1.5 text-right">{number(o.requests)}</td>
                    <td className="py-1.5 text-right">{number(o.blocked)}</td>
                    <td className="py-1.5 text-right text-muted">{new Date(o.lastAt).toLocaleString("en-GB", { hour12: false })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        {p.canErase && (
          <section className="mt-10">
            <ErasePanel />
          </section>
        )}
      </main>
    </>
  );
}
