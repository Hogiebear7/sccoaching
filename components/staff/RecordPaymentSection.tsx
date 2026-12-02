"use client";

// "Record a payment" on the staff member page: the member paid the gym directly, so give them what they bought.
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";

export type PayableOption = { id: string; label: string; recurring: boolean };

const newRequestId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);

export function RecordPaymentSection({ memberId, options }: { memberId: string; options: PayableOption[] }) {
  const router = useRouter();
  const [optionId, setOptionId] = useState("");
  const [free, setFree] = useState(false);
  const [busy, setBusy] = useState(false);
  // Kept until a payment is saved, so pressing twice (or retrying) records it once.
  const [requestId, setRequestId] = useState(newRequestId);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const chosen = options.find((o) => o.id === optionId);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!chosen) return setResult({ ok: false, message: "Choose what they paid for." });
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch(`/api/staff/members/${memberId}/record-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ billingOptionId: chosen.id, requestId, free }),
      });
      const data = await res.json().catch(() => null);
      setResult({ ok: res.ok, message: data?.message ?? (res.ok ? "Recorded." : "Could not record that. Please try again.") });
      if (res.ok) {
        setOptionId("");
        setFree(false);
        setRequestId(newRequestId());
        router.refresh();
      }
    } catch {
      setResult({ ok: false, message: "Could not reach the server. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="record-payment-heading" className="mt-6 border-t border-white/[0.06] pt-5">
      <h4 id="record-payment-heading" className="text-sm font-semibold">
        Record a payment
      </h4>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Use this when this member has paid you directly: your payment link, cash or bank transfer. It gives them what they bought. It does not charge anyone.
      </p>
      {options.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">Add a package and a price under Memberships &amp; pricing first.</p>
      ) : (
        <form onSubmit={submit} className="mt-3 space-y-2">
          <div className="flex flex-col gap-3 sm:flex-row">
            <select value={optionId} onChange={(e) => setOptionId(e.target.value)} aria-label="What they paid for" className="w-full flex-1 input-field px-3 py-2">
              <option value="">Choose what they paid for…</option>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
            <button type="submit" disabled={busy || !chosen} className="btn-primary px-4 py-2 disabled:cursor-not-allowed disabled:opacity-60">
              {busy ? "Saving…" : free ? "Give it free" : "Record payment"}
            </button>
          </div>
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" className="h-4 w-4" checked={free} onChange={(e) => setFree(e.target.checked)} />
            No money was taken (a free pass or a goodwill month)
          </label>
          {chosen ? (
            <p className="text-xs text-muted-foreground">
              {chosen.recurring
                ? "Their membership will be active for one payment period, then stop unless you record the next payment."
                : "The passes are added to their account straight away."}
            </p>
          ) : null}
          {result ? (
            <p
              role={result.ok ? "status" : "alert"}
              className={`rounded-xl border px-3 py-2 text-xs ${result.ok ? "border-primary/30 bg-primary/10 text-primary" : "border-destructive/30 bg-destructive/10 text-destructive"}`}
            >
              {result.message}
            </p>
          ) : null}
        </form>
      )}
    </section>
  );
}
