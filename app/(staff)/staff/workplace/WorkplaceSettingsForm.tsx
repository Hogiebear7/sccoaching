"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { WEEKDAY_NAMES, type WorkplaceQuestion, type WorkplaceSettings } from "@/lib/workplace-shared";

const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const small = "min-h-11 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-accent";
const check = "flex min-h-11 items-center gap-2 text-sm text-foreground";
const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);

/** A question as it is being edited: the dropdown answers are typed one to a line. */
type Draft = WorkplaceQuestion & { key: string; optionText: string };

export function WorkplaceSettingsForm({ initial, classTypes, paymentsProblem }: { initial: WorkplaceSettings; classTypes: { slug: string; name: string }[]; paymentsProblem: string | null }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initial.enabled);
  const [questions, setQuestions] = useState<Draft[]>(initial.questions.map((q) => ({ ...q, key: q.id, optionText: q.options.join("\n") })));
  const [inductionClassType, setInductionClassType] = useState(initial.inductionClassType);
  const [warning, setWarning] = useState(initial.warning);
  const [emails, setEmails] = useState(initial.report.emails.join("\n"));
  const [days, setDays] = useState<number[]>(initial.report.days);
  const [times, setTimes] = useState<string[]>(initial.report.times.length ? initial.report.times : ["09:00"]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);

  const change = (key: string, patch: Partial<Draft>) => setQuestions((all) => all.map((q) => (q.key === key ? { ...q, ...patch } : patch.setsPrice ? { ...q, setsPrice: false } : q)));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/staff/workplace/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled,
          questions: questions.map((q) => ({ id: q.id, label: q.label, type: q.type, options: q.optionText.split("\n"), setsPrice: q.setsPrice, onePerPerson: q.onePerPerson })),
          inductionClassType,
          warning,
          report: { emails: emails.split(/[\n,;]+/), days, times },
        }),
      });
      const data = await res.json().catch(() => null);
      setNotice({ ok: res.ok && !!data?.success, message: data?.message ?? "Could not save. Please try again." });
      if (res.ok) router.refresh();
    } catch {
      setNotice({ ok: false, message: "Something went wrong. Please try again." });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={save} className="surface-card space-y-6 p-5">
      <div>
        <h2 className="text-base font-semibold text-foreground">Set up</h2>
        {paymentsProblem ? (
          <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
            {paymentsProblem} <Link href="/staff/catalog" className="underline">Open Memberships &amp; Pricing</Link>
          </p>
        ) : null}
        <label className={`${check} mt-2 font-semibold`}>
          <input type="checkbox" className="h-5 w-5" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Use workplace sign-ups
        </label>
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-foreground">1. What new members are asked</legend>
        {questions.map((q) => (
          <div key={q.key} className="space-y-2 rounded-lg border border-border p-3">
            <div className="grid gap-2 sm:grid-cols-[1fr_12rem]">
              <label className="text-sm text-muted-foreground">
                Question
                <input className={`${field} mt-1`} maxLength={60} value={q.label} onChange={(e) => change(q.key, { label: e.target.value })} />
              </label>
              <label className="text-sm text-muted-foreground">
                Answered by
                <select className={`${field} mt-1`} value={q.type} onChange={(e) => change(q.key, { type: e.target.value === "choice" ? "choice" : "text" })}>
                  <option value="text">Typing it</option>
                  <option value="choice">Picking from a list</option>
                </select>
              </label>
            </div>
            {q.type === "choice" ? (
              <>
                <label className="block text-sm text-muted-foreground">
                  The choices, one on each line
                  <textarea className={`${field} mt-1`} rows={3} value={q.optionText} onChange={(e) => change(q.key, { optionText: e.target.value })} />
                </label>
                <label className={check}>
                  <input type="checkbox" className="h-5 w-5" checked={!!q.setsPrice} onChange={(e) => change(q.key, { setsPrice: e.target.checked })} />
                  This decides which prices they see
                </label>
              </>
            ) : (
              <label className={check}>
                <input type="checkbox" className="h-5 w-5" checked={!!q.onePerPerson} onChange={(e) => change(q.key, { onePerPerson: e.target.checked })} />
                No two people can give the same answer
              </label>
            )}
            <button type="button" className={small} onClick={() => setQuestions((all) => all.filter((x) => x.key !== q.key))}>Remove question</button>
          </div>
        ))}
        {questions.length < 6 ? (
          <button type="button" className={small} onClick={() => setQuestions((all) => [...all, { id: "", key: `new-${Date.now()}`, label: "", type: "text", options: [], optionText: "" }])}>
            + Add a question
          </button>
        ) : null}
        <label className="block text-sm text-muted-foreground">
          Warning they tick before confirming
          <textarea className={`${field} mt-1`} rows={3} maxLength={500} value={warning} onChange={(e) => setWarning(e.target.value)} />
          <span className="mt-1 block text-xs">Check your wording against consumer law before relying on &ldquo;without refund&rdquo;.</span>
        </label>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-foreground">2. Your induction</legend>
        <label className="block text-sm text-muted-foreground">
          Which class type is the induction?
          <select className={`${field} mt-1`} value={inductionClassType} onChange={(e) => setInductionClassType(e.target.value)}>
            <option value="">Choose…</option>
            {classTypes.map((c) => (
              <option key={c.slug} value={c.slug}>{c.name}</option>
            ))}
          </select>
        </label>
        <p className="text-xs text-muted-foreground">
          Make a class type called &ldquo;Induction&rdquo;, then add its dates under <Link href="/staff/classes" className="underline">Classes</Link>. New members pick one of those dates.
        </p>
      </fieldset>

      <fieldset className="space-y-1">
        <legend className="text-sm font-semibold text-foreground">3. Prices</legend>
        <p className="text-sm text-muted-foreground">
          Save this first, then on <Link href="/staff/catalog" className="underline">Memberships &amp; Pricing</Link> each price has a &ldquo;Who is this price for?&rdquo; choice.
        </p>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-foreground">4. Email of new starters and leavers (optional)</legend>
        <label className="block text-sm text-muted-foreground">
          Send to, one address on each line
          <textarea className={`${field} mt-1`} rows={2} value={emails} onChange={(e) => setEmails(e.target.value)} />
        </label>
        <div>
          <p className="text-sm text-muted-foreground">On these days</p>
          <div className="flex flex-wrap gap-x-4">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <label key={d} className={check}>
                <input type="checkbox" className="h-5 w-5" checked={days.includes(d)} onChange={(e) => setDays(e.target.checked ? [...days, d] : days.filter((x) => x !== d))} />
                {WEEKDAY_NAMES[d]}
              </label>
            ))}
          </div>
        </div>
        <div className="space-y-2">
          <p className="text-sm text-muted-foreground">At these times (Irish time)</p>
          <div className="flex flex-wrap gap-2">
            {times.map((t, i) => (
              <span key={i} className="flex items-center gap-1">
                <select aria-label={`Send time ${i + 1}`} className={`${field} w-28`} value={t} onChange={(e) => setTimes(times.map((x, j) => (j === i ? e.target.value : x)))}>
                  {HOURS.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
                {times.length > 1 ? (
                  <button type="button" aria-label={`Remove send time ${i + 1}`} className={small} onClick={() => setTimes(times.filter((_, j) => j !== i))}>×</button>
                ) : null}
              </span>
            ))}
            {times.length < 4 ? <button type="button" className={small} onClick={() => setTimes([...times, "16:00"])}>+ Add a time</button> : null}
          </div>
          <p className="text-xs text-muted-foreground">Each email lists only what is new since the last one. If nothing is new, nothing is sent.</p>
        </div>
      </fieldset>

      <div>
        <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">
          {busy ? "Saving…" : "Save"}
        </button>
        {notice ? (
          <p role={notice.ok ? "status" : "alert"} className={`mt-2 text-sm ${notice.ok ? "text-[var(--success)]" : "text-destructive"}`}>{notice.message}</p>
        ) : null}
      </div>
    </form>
  );
}
