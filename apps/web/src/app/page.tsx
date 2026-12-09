import { Ripple } from "@/components/home/Ripple";
import { RepoForm } from "@/components/RepoForm";
import { SiteHeader } from "@/components/SiteHeader";
import demo from "@/data/demo.json";
import Link from "next/link";
import { aiConfigured } from "@/server/ai";
import { accessMode } from "@/server/boundary";

// Whether AI is on is a setting of the running server, not of the build.
export const dynamic = "force-dynamic";

export default function Home() {
  const ai = aiConfigured();
  const mine = accessMode() === "this-computer";
  const ways = [
    { title: "Pick it", text: "Choose a function, file, route or table, and say what you will do to it." },
    { title: "Paste a pull request", text: "See what it reaches, and which affected files it left alone." },
    ...(ai ? [{ title: "Describe it", text: "Write the change in plain words. AI suggests the targets; you confirm them." }] : []),
  ];

  return (
    <>
      <SiteHeader />
      <main>
        <section className="mx-auto flex w-full max-w-6xl flex-col items-center px-4 pb-14 pt-4 text-center sm:px-6">
          <h1 className="text-balance text-4xl font-semibold leading-[1.05] tracking-tighter sm:text-5xl lg:text-[3.4rem]">
            Change one line. See everything it touches.
          </h1>
          <p className="mt-3 max-w-2xl text-balance text-muted sm:text-lg">
            Paste a GitHub repo. ChangeLens maps its dependencies and shows what your change will affect, before you ship.
          </p>
          <div className="mt-5 w-full max-w-xl text-left">
            <RepoForm />
          </div>
          <div className="mt-5 w-full">
            <Ripple />
          </div>
        </section>

        <section className="border-t">
          <div className="mx-auto max-w-5xl px-4 py-16 sm:px-6">
            <h2 className="text-2xl font-semibold tracking-tight">{ai ? "Three ways to ask" : "Two ways to ask"}</h2>
            <ol className={`mt-6 grid gap-8 ${ai ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
              {ways.map((way, i) => (
                <li key={way.title} className="border-t pt-4" style={{ borderColor: "var(--text)" }}>
                  <p className="font-mono text-xs text-muted">{i + 1}</p>
                  <h3 className="mt-1 font-semibold">{way.title}</h3>
                  <p className="mt-1 text-muted">{way.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="border-t">
          <div className="mx-auto grid max-w-5xl items-center gap-8 px-4 py-16 sm:px-6 md:grid-cols-2">
            <div>
              <h2 className="text-2xl font-semibold tracking-tight">Every answer shows its proof</h2>
              <p className="mt-3 text-muted">
                Each affected item comes with the file, the line and the link that connects it to your change. What static analysis
                cannot see is listed too.
              </p>
            </div>
            <div className="card min-w-0 p-4">
              <p className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-medium">{demo.proof.name}</span>
                <span className="tag tier-must_update">Must update</span>
              </p>
              <p className="mt-1 text-xs text-muted">
                {demo.proof.why} · <span className="font-mono">{demo.proof.file}:{demo.proof.line}</span>
              </p>
              <pre className="mt-3 overflow-x-auto rounded-md bg-code p-3 font-mono text-xs leading-relaxed">
                {demo.proof.code.map((line) => (
                  <span key={line.n} className={`block ${line.n === demo.proof.line ? "font-semibold" : "text-muted"}`}>
                    <span className="mr-3 inline-block w-4 text-right opacity-60">{line.n}</span>
                    {line.text}
                  </span>
                ))}
              </pre>
            </div>
          </div>
        </section>

        <section className="border-t">
          <div className="mx-auto max-w-5xl px-4 py-16 sm:px-6">
            <h2 className="text-2xl font-semibold tracking-tight">
              {mine ? "Your data never leaves this computer" : "Your data stays on this server"}
            </h2>
            <p className="mt-3 max-w-2xl text-muted">
              ChangeLens reads your code without running it and keeps names, paths, line numbers and links in a database{" "}
              {mine ? "on this computer" : "that you run"}, never the code itself. The only site it can contact is GitHub, to read
              what you ask for{ai ? ", and the AI service when you press an AI button" : ""}.{" "}
              <Link href="/privacy" className="link">
                See exactly what is stored and contacted
              </Link>
              .
            </p>
          </div>
        </section>

        <section className="border-t">
          <div className="mx-auto max-w-xl px-4 py-16 sm:px-6">
            <h2 className="mb-4 text-center text-2xl font-semibold tracking-tight">Try it on your repo</h2>
            <RepoForm examples={false} />
          </div>
        </section>
      </main>
    </>
  );
}
