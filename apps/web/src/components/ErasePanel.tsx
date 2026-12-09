"use client";

import { useState } from "react";
import { api } from "@/lib/client";
import { ErrorLine } from "./ui";

export function ErasePanel() {
  const [step, setStep] = useState<"idle" | "sure" | "busy">("idle");
  const [error, setError] = useState<string | null>(null);

  async function erase() {
    setStep("busy");
    setError(null);
    try {
      await api("/api/privacy/erase", { method: "POST", body: { confirm: "erase" } });
      location.assign("/");
    } catch (e) {
      setError((e as Error).message);
      setStep("idle");
    }
  }

  return (
    <div className="card p-4">
      <h2 className="font-semibold">Erase everything</h2>
      <p className="mt-1 text-sm text-muted">
        Deletes every repository you added, its analyses and reports, and everyone who signed in. The bundled sample stays.
        This cannot be undone.
      </p>
      <div className="mt-3 flex items-center gap-2">
        {step === "idle" ? (
          <button className="btn" onClick={() => setStep("sure")}>
            Erase everything
          </button>
        ) : (
          <>
            <button className="btn btn-primary" disabled={step === "busy"} onClick={erase}>
              {step === "busy" ? "Erasing" : "Yes, erase it all"}
            </button>
            <button className="btn btn-quiet" disabled={step === "busy"} onClick={() => setStep("idle")}>
              Cancel
            </button>
          </>
        )}
      </div>
      {error && <div className="mt-2"><ErrorLine>{error}</ErrorLine></div>}
    </div>
  );
}
