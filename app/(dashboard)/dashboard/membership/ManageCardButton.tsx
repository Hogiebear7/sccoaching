"use client";

import { useState } from "react";

export function ManageCardButton({ fromApp }: { fromApp: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function open() {
    setBusy(true);
    setProblem(null);
    try {
      const res = await fetch("/api/membership/billing-portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromApp }) });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.url) {
        window.location.assign(data.url);
        return; // stays busy while the browser leaves
      }
      setProblem(data?.message ?? "Could not open the card page. Please try again.");
    } catch {
      setProblem("Something went wrong. Please try again.");
    }
    setBusy(false);
  }

  return (
    <div className="mt-3">
      <button type="button" onClick={open} disabled={busy} className="min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60">
        {busy ? "Opening…" : "Manage my card or cancel"}
      </button>
      <p className="mt-1.5 text-[11px] text-muted-foreground">Opens Stripe&apos;s secure page. We never see your card number.</p>
      {problem ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
