"use client";

// A member's locked workplace details (lib/workplace.ts), for coaches and admins. Every change is kept with who made it.
import { useRouter } from "next/navigation";
import { useState } from "react";

import type { WorkplaceDetailChange, WorkplaceQuestion } from "@/lib/workplace-shared";

const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";

export function WorkplaceMemberPanel({ memberId, questions, answers, status, history }: { memberId: string; questions: WorkplaceQuestion[]; answers: Record<string, string> | null; status: string[]; history: WorkplaceDetailChange[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>(answers ?? {});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/staff/workplace/member", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: memberId, answers: draft }) });
      const data = await res.json().catch(() => null);
      const ok = res.ok && !!data?.success;
      setNotice({ ok, message: data?.message ?? "Could not save. Please try again." });
      if (ok) {
        setEditing(false);
        router.refresh();
      }
    } catch {
      setNotice({ ok: false, message: "Something went wrong. Please try again." });
    }
    setBusy(false);
  }

  return (
    <section className="surface-card p-5" aria-labelledby="workplace-heading">
      <h2 id="workplace-heading" className="text-base font-semibold text-foreground">Workplace details</h2>
      {status.map((line) => (
        <p key={line} className="mt-1 text-sm text-muted-foreground">{line}</p>
      ))}
      {editing ? (
        <form onSubmit={save} className="mt-3 space-y-3">
          {questions.map((q) => (
            <label key={q.id} className="block text-sm text-muted-foreground">
              {q.label}
              {q.type === "choice" ? (
                <select required className={`${field} mt-1`} value={draft[q.id] ?? ""} onChange={(e) => setDraft({ ...draft, [q.id]: e.target.value })}>
                  <option value="">Choose…</option>
                  {q.options.map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              ) : (
                <input required maxLength={80} className={`${field} mt-1`} value={draft[q.id] ?? ""} onChange={(e) => setDraft({ ...draft, [q.id]: e.target.value })} />
              )}
            </label>
          ))}
          <div className="flex gap-2">
            <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? "Saving…" : "Save details"}</button>
            <button type="button" className="min-h-11 rounded-lg border border-border px-4 py-2 text-sm text-foreground" onClick={() => { setEditing(false); setDraft(answers ?? {}); }}>Cancel</button>
          </div>
        </form>
      ) : (
        <>
          {answers ? (
            <dl className="mt-3 grid gap-2 sm:grid-cols-2">
              {questions.map((q) => (
                <div key={q.id}>
                  <dt className="text-xs text-muted-foreground">{q.label}</dt>
                  <dd className="text-sm font-semibold text-foreground">{answers[q.id] || "Not given"}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-2 text-sm text-muted-foreground">Not given yet.</p>
          )}
          <button type="button" className="mt-3 min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-accent" onClick={() => setEditing(true)}>
            {answers ? "Change details" : "Add details"}
          </button>
        </>
      )}
      {notice ? <p role={notice.ok ? "status" : "alert"} className={`mt-2 text-sm ${notice.ok ? "text-[var(--success)]" : "text-destructive"}`}>{notice.message}</p> : null}
      {history.length > 0 ? (
        <div className="mt-4 border-t border-border pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Changes</p>
          <ul className="mt-1 space-y-1 text-xs text-muted-foreground">
            {[...history].reverse().map((h) => (
              <li key={h.at}>
                {new Date(h.at).toLocaleDateString("en-IE", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Dublin" })} · {h.byName}: {h.changes.join("; ")}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
