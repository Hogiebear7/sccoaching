"use client";

import { useState } from "react";

// The gym's platform subscription: start paying, or manage the card, invoices and cancellation. Both buttons only send the browser to a page hosted by the payment provider;
// the gym is marked paid when the provider confirms the payment, not by this page.
export function SubscriptionCard({ enabled, hasCustomer, statusLine, planNote, justReturned, askMemberCount = false, upgrade = null }: { enabled: boolean; hasCustomer: boolean; statusLine: string; planNote?: string | null; justReturned: "success" | "cancelled" | null; askMemberCount?: boolean; upgrade?: { label: string; urgent: boolean } | null }) {
  const [busy, setBusy] = useState(false);
  const [billing, setBilling] = useState<"month" | "year">("month");
  const [members, setMembers] = useState("");
  const [message, setMessage] = useState<string | null>(
    justReturned === "success" ? "Thank you. Your payment can take a minute to show here." : justReturned === "cancelled" ? "No payment was taken." : null
  );

  async function go(action: "checkout" | "portal" | "upgrade") {
    if (action === "checkout" && askMemberCount && !/^\d{1,6}$/.test(members.trim())) {
      setMessage("Enter roughly how many members your gym has, as a whole number. Include the people you are about to add.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/staff/gym/subscription", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, interval: billing, ...(action === "checkout" && askMemberCount ? { memberCount: Number(members.trim()) } : {}) }) });
      const json = (await res.json()) as { message?: string; data?: { url?: string } };
      if (res.ok && json.data?.url) {
        window.location.href = json.data.url;
        return;
      }
      if (res.ok && action === "upgrade") {
        setMessage(json.message ?? "Your plan has been updated.");
        window.location.reload();
        return;
      }
      setMessage(json.message ?? "Could not start that.");
    } catch {
      setMessage("Could not reach the server.");
    }
    setBusy(false);
  }

  return (
    <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <p className="text-sm text-zinc-300">{statusLine}</p>
      {planNote ? <p className="text-xs leading-relaxed text-zinc-400">{planNote}</p> : null}
      {enabled && askMemberCount ? (
        <label className="block text-xs font-medium text-zinc-300">
          How many members does your gym have?
          <input className="input-field mt-1 w-40 px-3 py-2 text-sm" inputMode="numeric" value={members} onChange={(e) => setMembers(e.target.value.replace(/[^\d]/g, "").slice(0, 6))} placeholder="for example 120" />
          <span className="mt-1 block text-xs font-normal text-zinc-400">Roughly, and include the people you are about to add. Your price depends on it. A week after you subscribe we check it against your real member count.</span>
        </label>
      ) : null}
      {enabled && upgrade ? (
        <div className={`space-y-2 rounded-lg border p-3 ${upgrade.urgent ? "border-destructive/40 bg-destructive/10" : "border-white/10 bg-white/5"}`}>
          <p className="text-sm text-foreground">Your gym has more members than your plan covers. Move up to the {upgrade.label.toLowerCase()} plan: you pay only the difference for the rest of this billing month, and your renewal date does not change.</p>
          <button type="button" disabled={busy} onClick={() => void go("upgrade")} className="min-h-10 rounded-md bg-white px-4 text-sm font-semibold text-black disabled:opacity-50">
            {busy ? "Moving up…" : `Move up to ${upgrade.label.toLowerCase()}`}
          </button>
        </div>
      ) : null}
      {enabled ? (
        <div className="flex flex-wrap items-center gap-3">
          <span role="group" aria-label="Billing" className="inline-flex overflow-hidden rounded-md border border-white/15 text-sm">
            {(["month", "year"] as const).map((i) => (
              <button key={i} type="button" aria-pressed={billing === i} onClick={() => setBilling(i)} className={`min-h-10 px-3 ${billing === i ? "bg-white/15 font-semibold text-zinc-50" : "text-zinc-300"}`}>
                {i === "month" ? "Monthly" : "Yearly"}
              </button>
            ))}
          </span>
          <button type="button" disabled={busy} onClick={() => void go("checkout")} className="min-h-10 rounded-md bg-white px-4 text-sm font-semibold text-black disabled:opacity-50">
            {busy ? "Opening…" : hasCustomer ? "Pay or renew" : "Subscribe"}
          </button>
          {hasCustomer ? (
            <button type="button" disabled={busy} onClick={() => void go("portal")} className="min-h-10 rounded-md border border-white/15 px-4 text-sm font-medium text-zinc-100 disabled:opacity-50">
              Manage card, invoices or cancel
            </button>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-zinc-400">Online payment is not switched on yet. The platform team will send you a payment link.</p>
      )}
      {message ? <p role="status" className="text-xs text-zinc-300">{message}</p> : null}
    </div>
  );
}
