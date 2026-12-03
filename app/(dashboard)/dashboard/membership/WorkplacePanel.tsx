"use client";

// A workplace gym's sign-up steps (lib/workplace.ts): your details, confirmed once; then, if you are new, your induction date. Prices appear
// underneath only after that, and only the ones for your own details.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import type { MemberWorkplaceView } from "@/lib/workplace";

const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const primary = "min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60";
const secondary = "min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60";

export function WorkplacePanel({ view }: { view: MemberWorkplaceView }) {
  const router = useRouter();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [classId, setClassId] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ message: string; code?: string } | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function send(url: string, body: unknown) {
    setBusy(true);
    setProblem(null);
    setDone(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setDone(data.message);
        setChoosing(false);
        setClassId("");
        router.refresh();
      } else {
        setProblem({ message: data?.message ?? "That didn't work. Please try again.", code: data?.code });
      }
    } catch {
      setProblem({ message: "Something went wrong. Please try again." });
    }
    setBusy(false);
  }

  const feedback = (
    <>
      {done ? (
        <p role="status" className="mt-3 text-sm text-[var(--success)]">
          {done}
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {problem.message}
          {problem.code === "parq_required" ? (<> <Link href="/dashboard/parq" className="underline">Open the health check</Link></>) : null}
          {problem.code === "emergency_contact" ? (<> <Link href="/dashboard/profile" className="underline">Open your profile</Link></>) : null}
        </p>
      ) : null}
    </>
  );

  if (!view.details) {
    const complete = view.questions.every((q) => (answers[q.id] ?? "").trim());
    return (
      <div className="surface-card surface-card--accent p-5 sm:p-6">
        <p className="label-caps">{view.gymName}</p>
        <h2 className="mt-2 text-xl font-semibold tracking-tight text-zinc-50">{checking ? "Check your details" : "Your details"}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {checking ? "After you confirm, only your gym's staff can change these." : `${view.gymName} needs these to set your price and your access.`}
        </p>
        {checking ? (
          <>
            <dl className="mt-4 divide-y divide-border rounded-lg border border-border">
              {view.questions.map((q) => (
                <div key={q.id} className="flex justify-between gap-4 px-3 py-2.5 text-sm">
                  <dt className="text-muted-foreground">{q.label}</dt>
                  <dd className="text-right font-semibold text-zinc-50">{answers[q.id]}</dd>
                </div>
              ))}
            </dl>
            <label className="mt-4 flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              <span>{view.warning}</span>
            </label>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" className={primary} disabled={busy || !agreed} onClick={() => send("/api/workplace/details", { answers, agreed })}>
                {busy ? "Saving…" : "Confirm details"}
              </button>
              <button type="button" className={secondary} disabled={busy} onClick={() => { setChecking(false); setAgreed(false); setProblem(null); }}>
                Go back
              </button>
            </div>
          </>
        ) : (
          <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); if (complete) setChecking(true); }}>
            {view.questions.map((q) => (
              <label key={q.id} className="block text-sm font-medium text-foreground">
                {q.label}
                {q.type === "choice" ? (
                  <select className={`${field} mt-1`} required value={answers[q.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}>
                    <option value="">Choose…</option>
                    {q.options.map((o) => (
                      <option key={o} value={o}>{o}</option>
                    ))}
                  </select>
                ) : (
                  <input className={`${field} mt-1`} required maxLength={80} value={answers[q.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
                )}
              </label>
            ))}
            <button type="submit" className={primary} disabled={!complete}>Continue</button>
          </form>
        )}
        {feedback}
      </div>
    );
  }

  const picker = (
    <div className="mt-4 space-y-3">
      {view.slots.length === 0 ? (
        <p className="text-sm text-muted-foreground">There are no {view.induction ? "other " : ""}induction dates open at the moment. Ask your gym.</p>
      ) : (
        <>
          <label className="block text-sm font-medium text-foreground">
            Induction date
            <select className={`${field} mt-1`} value={classId} onChange={(e) => setClassId(e.target.value)}>
              <option value="">Choose a date…</option>
              {view.slots.map((s) => (
                <option key={s.classId} value={s.classId}>{s.label} · {s.title}</option>
              ))}
            </select>
          </label>
          <button type="button" className={primary} disabled={busy || !classId} onClick={() => send("/api/workplace/induction", { classId })}>
            {busy ? "Booking…" : view.induction ? "Move my induction" : "Book induction"}
          </button>
        </>
      )}
    </div>
  );

  return (
    <div className="surface-card surface-card--accent p-5 sm:p-6">
      <p className="label-caps">{view.gymName}</p>
      <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {view.details.map((d) => (
          <div key={d.label}>
            <dt className="text-[11px] text-muted-foreground">{d.label}</dt>
            <dd className="text-sm font-semibold text-zinc-50">{d.value || "Not given"}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[11px] text-muted-foreground">Something wrong? Ask a coach to change it.</p>

      {view.needsInduction ? (
        <div className="mt-4 border-t border-white/[0.06] pt-4">
          <h2 className="text-lg font-semibold tracking-tight text-zinc-50">{view.induction ? "Your induction" : "Pick your induction"}</h2>
          {view.induction ? (
            <>
              <p className="mt-1 text-sm text-foreground">{view.induction.label}</p>
              <p className="mt-1 text-sm text-muted-foreground">
                {view.firstPaymentOn
                  ? "Your card is saved. The first payment is taken on your induction date, and your membership starts then."
                  : view.hasPaid
                    ? "You're paid up. You can book classes once a coach has ticked you in at your induction."
                    : "Now choose your membership or pass below. A membership's first payment is taken on your induction date (straight away if it is less than 2 days off); a one-off pass is paid for now. Stripe's page may call the wait a free trial."}
              </p>
              {choosing ? picker : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={secondary} disabled={busy} onClick={() => setChoosing(!choosing)}>{choosing ? "Keep this date" : "Change date"}</button>
                <button type="button" className={secondary} disabled={busy} onClick={() => { if (window.confirm("Cancel your induction?")) void send("/api/workplace/induction", { cancel: true }); }}>
                  Cancel induction
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="mt-1 text-sm text-muted-foreground">
                {view.awaitingTick
                  ? "Waiting for a coach to tick you in at your induction. Missed it? Pick another date."
                  : "New members start with an induction. Pick a date, then choose how you pay."}
              </p>
              {view.missingEmergencyContact ? (
                <p className="mt-2 text-sm text-amber-200">
                  First <Link href="/dashboard/profile" className="underline">add an emergency contact to your profile</Link>.
                </p>
              ) : null}
              {picker}
            </>
          )}
        </div>
      ) : null}
      {feedback}
    </div>
  );
}
