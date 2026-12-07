"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export interface CampaignRow {
  id: string;
  name: string;
  eyebrow: string;
  headline: string;
  body: string;
  ctaLabel: string;
  from: string;
  until: string;
  enabled: boolean;
  status: "off" | "coming" | "live" | "finished";
  fromLabel: string;
  untilLabel: string;
}

const input =
  "w-full min-h-10 rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20";
const labelCls = "mb-1 block text-sm font-medium text-foreground";
const hintCls = "mt-1 block text-xs leading-snug text-muted-foreground";
const btn = "min-h-10 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-accent disabled:opacity-60";
const btnPrimary = "min-h-10 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-60";

const STATUS: Record<CampaignRow["status"], { label: string; cls: string }> = {
  live: { label: "Showing now", cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  coming: { label: "Coming up", cls: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  finished: { label: "Finished", cls: "bg-muted text-muted-foreground" },
  off: { label: "Switched off", cls: "bg-muted text-muted-foreground" },
};

type Draft = { id?: string; name: string; eyebrow: string; headline: string; body: string; ctaLabel: string; from: string; until: string; enabled: boolean };
const BLANK: Draft = { name: "", eyebrow: "", headline: "", body: "", ctaLabel: "", from: "", until: "", enabled: true };

function CampaignForm({ initial, onDone, onCancel }: { initial: Draft; onDone: () => void; onCancel: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/staff/campaigns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      if (!res.ok) return setError(json?.message ?? "Could not save.");
      onDone();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-4 rounded-xl border-2 border-primary/50 bg-surface-1 p-4 text-left">
      <h3 className="text-base font-semibold">{d.id ? `Edit: ${d.name}` : "New campaign"}</h3>
      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div>
        <label className={labelCls}>Name (only you see this)</label>
        <input className={input} value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Easter 2027" maxLength={60} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className={labelCls}>Shows from</label>
          <input type="date" className={input} value={d.from} onChange={(e) => set("from", e.target.value)} />
        </div>
        <div>
          <label className={labelCls}>Shows until (this day included)</label>
          <input type="date" className={input} value={d.until} onChange={(e) => set("until", e.target.value)} />
        </div>
      </div>
      <div>
        <label className={labelCls}>Small heading</label>
        <input className={input} value={d.eyebrow} onChange={(e) => set("eyebrow", e.target.value)} placeholder="e.g. Easter special" maxLength={40} />
      </div>
      <div>
        <label className={labelCls}>Headline</label>
        <input className={input} value={d.headline} onChange={(e) => set("headline", e.target.value)} placeholder="e.g. 16 sessions over 6 weeks for €160." maxLength={120} />
      </div>
      <div>
        <label className={labelCls}>Text underneath (optional)</label>
        <textarea className={input} rows={3} value={d.body} onChange={(e) => set("body", e.target.value)} maxLength={400} />
      </div>
      <div>
        <label className={labelCls}>Button wording</label>
        <input className={input} value={d.ctaLabel} onChange={(e) => set("ctaLabel", e.target.value)} placeholder="e.g. Join the Easter special" maxLength={40} />
        <span className={hintCls}>The button takes people to the sign-up page.</span>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={d.enabled} onChange={(e) => set("enabled", e.target.checked)} />
        Switched on. Untick to keep it saved but never show it.
      </label>
      <p className="rounded-lg bg-primary/[0.07] px-3 py-2 text-xs text-muted-foreground">
        This changes the wording on the homepage only. The package, its price and when it can be bought are set in Memberships &amp; pricing, so check those dates match.
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btnPrimary} disabled={busy}>
          {busy ? "Saving…" : "Save campaign"}
        </button>
        <button type="button" className={btn} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function CampaignsView({ rows }: { rows: CampaignRow[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  function done() {
    setEditing(null);
    setNote("Saved.");
    router.refresh();
  }

  async function remove(id: string) {
    const res = await fetch("/api/staff/campaigns/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    const json = (await res.json().catch(() => null)) as { message?: string } | null;
    setConfirmId(null);
    setNote(res.ok ? "Deleted." : (json?.message ?? "Could not delete."));
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-display mt-1 text-[28px] leading-tight">Campaigns</h2>
          <p className="mt-1 text-sm text-muted-foreground">What the homepage says about a limited offer, and when. It appears on its start date and goes by itself after its end date.</p>
        </div>
        {!editing ? (
          <button type="button" className={btnPrimary} onClick={() => setEditing({ ...BLANK })}>
            + Add campaign
          </button>
        ) : null}
      </div>
      {note ? (
        <p role="status" className="rounded-lg bg-primary/[0.07] px-3 py-2 text-sm">
          {note}
        </p>
      ) : null}
      {editing && !editing.id ? <CampaignForm initial={editing} onDone={done} onCancel={() => setEditing(null)} /> : null}
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">No campaigns yet. Add one to put an offer on the homepage.</p> : null}
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.id} className="rounded-xl border border-border p-4">
            {editing?.id === r.id ? (
              <CampaignForm initial={editing} onDone={done} onCancel={() => setEditing(null)} />
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-base font-semibold">{r.name}</p>
                    <p className="text-sm text-muted-foreground">
                      {r.fromLabel} to {r.untilLabel}
                    </p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
                </div>
                <p className="text-sm">
                  <span className="font-semibold">{r.eyebrow}:</span> {r.headline}
                </p>
                {r.body ? <p className="text-sm text-muted-foreground">{r.body}</p> : null}
                <p className="text-xs text-muted-foreground">Button: {r.ctaLabel}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button type="button" className={btn} onClick={() => setEditing({ id: r.id, name: r.name, eyebrow: r.eyebrow, headline: r.headline, body: r.body, ctaLabel: r.ctaLabel, from: r.from, until: r.until, enabled: r.enabled })}>
                    Edit
                  </button>
                  <button type="button" className={btn} onClick={() => setEditing({ name: `${r.name} (copy)`, eyebrow: r.eyebrow, headline: r.headline, body: r.body, ctaLabel: r.ctaLabel, from: "", until: "", enabled: true })}>
                    Copy
                  </button>
                  {confirmId === r.id ? (
                    <>
                      <button type="button" className="min-h-10 rounded-lg border border-destructive/50 px-4 py-2 text-sm font-semibold text-destructive" onClick={() => remove(r.id)}>
                        Yes, delete it
                      </button>
                      <button type="button" className={btn} onClick={() => setConfirmId(null)}>
                        Keep it
                      </button>
                    </>
                  ) : (
                    <button type="button" className="min-h-10 rounded-lg px-4 py-2 text-sm font-medium text-destructive" onClick={() => setConfirmId(r.id)}>
                      Delete
                    </button>
                  )}
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
