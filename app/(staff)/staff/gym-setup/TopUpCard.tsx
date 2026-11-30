"use client";

import { useState } from "react";

import { TOPUP_MAX_EUR, TOPUP_MIN_EUR, TOPUP_PRESETS_EUR } from "@/lib/ai-topup";

// Buy extra AI allowance (lib/ai-topup.ts). Choose EUR 10, 20 or 50, or type another whole amount from 5 to 500, then go to Stripe to pay. Nothing is added here: the credit
// appears on this page once Stripe has confirmed the payment. The gym is told, before paying, that credit expires and top-ups are not refunded.
export function TopUpCard({ validUntilText }: { validUntilText: string }) {
  const [choice, setChoice] = useState<number | "other">(TOPUP_PRESETS_EUR[1]);
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = choice === "other" ? (/^\d+$/.test(other.trim()) ? Number(other.trim()) : NaN) : choice;
  const valid = Number.isInteger(amount) && amount >= TOPUP_MIN_EUR && amount <= TOPUP_MAX_EUR;

  async function pay() {
    if (!valid || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/staff/gym/ai-topup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amountEur: amount }) });
      const json = (await res.json()) as { success?: boolean; message?: string; data?: { url?: string } };
      if (!res.ok || !json.success || !json.data?.url) {
        setError(json.message ?? "Could not start the payment. Try again in a moment.");
        setBusy(false);
        return;
      }
      window.location.assign(json.data.url);
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  const option = (active: boolean) =>
    `inline-flex h-11 min-w-[72px] items-center justify-center rounded-lg border px-4 text-sm font-semibold transition-colors ${active ? "border-white bg-white text-zinc-900" : "border-white/20 text-zinc-200 hover:border-white/40"}`;

  return (
    <div className="space-y-3 border-t border-white/10 pt-3">
      <p className="text-sm font-medium text-zinc-100">Want to top up your usage?</p>
      <p className="text-xs leading-relaxed text-zinc-400">
        A top-up adds extra AI allowance for your whole gym. Credit you buy today is valid until {validUntilText}; anything unused after that is lost. Top-ups are not refundable.
      </p>
      <div role="group" aria-label="Top-up amount" className="flex flex-wrap items-center gap-2">
        {TOPUP_PRESETS_EUR.map((eur) => (
          <button key={eur} type="button" aria-pressed={choice === eur} onClick={() => setChoice(eur)} className={option(choice === eur)}>
            €{eur}
          </button>
        ))}
        <button type="button" aria-pressed={choice === "other"} onClick={() => setChoice("other")} className={option(choice === "other")}>
          Other
        </button>
        {choice === "other" ? (
          <label className="flex items-center gap-2 text-sm text-zinc-300">
            <span className="sr-only">Amount in euros</span>€
            <input
              inputMode="numeric"
              value={other}
              onChange={(e) => setOther(e.target.value)}
              placeholder={`${TOPUP_MIN_EUR} to ${TOPUP_MAX_EUR}`}
              className="h-11 w-28 rounded-lg border border-white/20 bg-transparent px-3 text-zinc-100 placeholder:text-zinc-500"
            />
          </label>
        ) : null}
      </div>
      {choice === "other" && other.trim() !== "" && !valid ? <p className="text-xs text-amber-300">Enter a whole number of euros from {TOPUP_MIN_EUR} to {TOPUP_MAX_EUR}.</p> : null}
      {error ? <p className="text-xs text-red-300">{error}</p> : null}
      <button
        type="button"
        onClick={pay}
        disabled={!valid || busy}
        className="inline-flex h-11 items-center justify-center rounded-lg bg-white px-5 text-sm font-semibold text-zinc-900 transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
      >
        {busy ? "Opening payment..." : valid ? `Top up €${amount}` : "Top up"}
      </button>
    </div>
  );
}
