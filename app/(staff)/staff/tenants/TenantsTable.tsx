"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export interface TenantRow {
  id: string;
  name: string;
  slug: string;
  status: "pending" | "active" | "suspended";
  contactEmail: string;
  state: "active" | "grace" | "locked";
  paidThrough: string;
  graceEndsOn: string | null;
  graceDays: number | null;
  payUrl: string;
  stripeCustomerId: string;
  billed: boolean;
  workplaceAllowed: boolean;
  workplaceOn: boolean;
  fullAppForAll: boolean;
  /** This gym's own monthly AI limit in euros, or null when it has the limit for its size. */
  aiCapEur: number | null;
  /** The limit for its size, or null when no size limits are set on the server. */
  aiBandEur: number | null;
  /** Last day of the 14-day money-back, or null when the gym has not paid. */
  refundUntil: string | null;
}

const STATE_LABEL: Record<TenantRow["state"], string> = { active: "Active", grace: "In grace", locked: "Locked" };

// Remove a test gym completely: press the button for a preview of what would be deleted (nothing changes), then type the gym's exact name to confirm. Stripe is never touched.
function RemoveGym({ row }: { row: TenantRow }) {
  const router = useRouter();
  const [preview, setPreview] = useState<{ summary: Record<string, number>; stripeCustomerId: string | null } | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function call(confirmName?: string) {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(`/api/staff/gyms/${encodeURIComponent(row.id)}/remove`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(confirmName === undefined ? {} : { confirmName }) });
      const json = (await res.json().catch(() => null)) as { message?: string; data?: { preview?: boolean; summary?: Record<string, number>; stripeCustomerId?: string | null } } | null;
      if (!res.ok) return setNote(json?.message ?? "Could not do that.");
      if (json?.data?.preview) return setPreview({ summary: json.data.summary ?? {}, stripeCustomerId: json.data.stripeCustomerId ?? null });
      setNote(json?.message ?? "Removed.");
      setPreview(null);
      router.refresh();
    } catch {
      setNote("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 border-t border-white/10 pt-3">
      {!preview ? (
        <button type="button" disabled={busy} onClick={() => void call()} className="text-sm text-red-400 underline underline-offset-4">
          Remove this test gym…
        </button>
      ) : (
        <div className="space-y-2 rounded-md border border-red-400/40 bg-red-400/5 p-3 text-sm text-zinc-200">
          <p className="font-medium">This would permanently delete:</p>
          <ul className="list-disc pl-5 text-zinc-300">
            {Object.entries(preview.summary).map(([k, v]) => (
              <li key={k}>{v} {k}</li>
            ))}
          </ul>
          <p className="text-zinc-400">It does not touch Stripe. {preview.stripeCustomerId ? `Cancel the subscription for ${preview.stripeCustomerId} in Stripe yourself.` : ""}</p>
          <label className="block text-xs text-zinc-300">
            Type the gym&apos;s exact name ({row.name}) to confirm
            <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} className="mt-1 block w-full rounded-md border border-white/10 bg-transparent px-2 py-1.5 text-sm text-zinc-100" />
          </label>
          <div className="flex gap-3">
            <button type="button" disabled={busy || typed !== row.name} onClick={() => void call(typed)} className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-40">
              {busy ? "Removing…" : "Remove for good"}
            </button>
            <button type="button" onClick={() => { setPreview(null); setTyped(""); }} className="text-sm text-zinc-400 underline underline-offset-4">Cancel</button>
          </div>
        </div>
      )}
      {note ? <p className="mt-2 text-sm text-zinc-300">{note}</p> : null}
    </div>
  );
}

const LISTING: Record<TenantRow["status"], string> = { pending: "Waiting for approval", active: "Approved", suspended: "Suspended" };

// A new gym starts as "waiting for approval": until approved here it can't be found, and its gym code doesn't work for new members.
function Listing({ row }: { row: TenantRow }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const next = row.status === "active" ? "suspended" : "active";

  async function change() {
    const question = next === "active" ? `Approve ${row.name}? People will be able to find it and join it with its gym code.` : `Suspend ${row.name}? It will no longer be found, and no one new can join it.`;
    if (!window.confirm(question)) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(`/api/staff/gyms/${encodeURIComponent(row.id)}/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: next }) });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      setNote(json?.message ?? (res.ok ? "Saved." : "Could not save."));
      if (res.ok) router.refresh();
    } catch {
      setNote("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-white/10 pt-3 text-sm">
      <p className="text-zinc-300">
        Gym: <strong className="text-zinc-100">{LISTING[row.status]}</strong>
      </p>
      <button type="button" disabled={busy} onClick={() => void change()} className="rounded-md border border-white/20 px-3 py-1.5 font-semibold text-zinc-100 disabled:opacity-60">
        {busy ? "Saving…" : next === "active" ? "Approve" : "Suspend"}
      </button>
      {note ? <p role="status" className="text-zinc-300">{note}</p> : null}
    </div>
  );
}

// A bigger (or smaller) monthly AI limit for one gym, for example a large company agreed at sign-up. Empty = the limit for its size.
function AiLimit({ row }: { row: TenantRow }) {
  const router = useRouter();
  const [value, setValue] = useState(row.aiCapEur === null ? "" : String(row.aiCapEur));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(`/api/staff/gyms/${encodeURIComponent(row.id)}/ai-limit`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eur: value.trim() === "" ? null : Number(value) }) });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      setNote(json?.message ?? (res.ok ? "Saved." : "Could not save."));
      if (res.ok) router.refresh();
    } catch {
      setNote("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-white/10 pt-3 text-sm">
      <label className="text-xs text-zinc-400">
        AI limit for this gym, euro a month ({row.aiBandEur === null ? "no size limits are set" : `empty = ${row.aiBandEur} for its size`})
        <input type="number" min={0} max={5000} step="1" value={value} onChange={(e) => setValue(e.target.value)} className="mt-1 block w-40 rounded-md border border-white/10 bg-transparent px-2 py-1.5 text-sm text-zinc-100" />
      </label>
      <button type="button" disabled={busy} onClick={() => void save()} className="rounded-md border border-white/20 px-3 py-1.5 font-semibold text-zinc-100 disabled:opacity-60">
        {busy ? "Saving…" : "Save AI limit"}
      </button>
      {note ? <p role="status" className="text-zinc-300">{note}</p> : null}
    </div>
  );
}

// Workplace sign-ups are locked for every gym until unlocked here.
function WorkplaceUnlock({ row }: { row: TenantRow }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function set(change: { allowed: boolean } | { fullApp: boolean }) {
    if ("fullApp" in change && !window.confirm(change.fullApp ? `Give everyone registered with ${row.name} the full app, including AI? They will all count towards its price band.` : `Limit the full app at ${row.name} to paid gym members?`)) return;
    const allowed = "allowed" in change ? change.allowed : true;
    if (!allowed && row.workplaceOn && !window.confirm(`${row.name} is using workplace sign-ups. Locking stops its sign-up questions, inductions and starter emails until you unlock it again. Lock it?`)) return;
    setBusy(true);
    setNote(null);
    try {
      const res = await fetch(`/api/staff/gyms/${encodeURIComponent(row.id)}/workplace`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change) });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      setNote(json?.message ?? (res.ok ? "Saved." : "Could not save."));
      if (res.ok) router.refresh();
    } catch {
      setNote("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-white/10 pt-3 text-sm">
      <p className="text-zinc-300">
        Workplace sign-ups: <strong className="text-zinc-100">{!row.workplaceAllowed ? "Locked" : row.workplaceOn ? "Unlocked and in use" : "Unlocked, not switched on yet"}</strong>
      </p>
      <button type="button" disabled={busy} onClick={() => void set({ allowed: !row.workplaceAllowed })} className="rounded-md border border-white/20 px-3 py-1.5 font-semibold text-zinc-100 disabled:opacity-60">
        {busy ? "Saving…" : row.workplaceAllowed ? "Lock again" : "Unlock for this gym"}
      </button>
      {row.workplaceAllowed ? (
        <>
          <p className="text-zinc-300">
            Full app: <strong className="text-zinc-100">{row.fullAppForAll ? "Everyone registered" : "Paid gym members only"}</strong>
          </p>
          <button type="button" disabled={busy} onClick={() => void set({ fullApp: !row.fullAppForAll })} className="rounded-md border border-white/20 px-3 py-1.5 font-semibold text-zinc-100 disabled:opacity-60">
            {row.fullAppForAll ? "Paid members only" : "Give everyone the full app"}
          </button>
        </>
      ) : null}
      {note ? <p role="status" className="text-zinc-300">{note}</p> : null}
    </div>
  );
}

function Row({ row }: { row: TenantRow }) {
  const router = useRouter();
  const [paidThrough, setPaidThrough] = useState(row.paidThrough);
  const [graceDays, setGraceDays] = useState(row.graceDays === null ? "" : String(row.graceDays));
  const [payUrl, setPayUrl] = useState(row.payUrl);
  const [customer, setCustomer] = useState(row.stripeCustomerId);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(takeOffBilling: boolean) {
    setSaving(true);
    setMessage(null);
    const body = takeOffBilling
      ? { paidThrough: null }
      : {
          paidThrough: paidThrough || null,
          ...(graceDays !== "" ? { graceDays: Number(graceDays) } : {}),
          payUrl: payUrl || null,
          stripeCustomerId: customer || null,
        };
    try {
      const res = await fetch(`/api/staff/gyms/${encodeURIComponent(row.id)}/billing`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = (await res.json()) as { success?: boolean; message?: string };
      setMessage(res.ok ? "Saved." : json.message ?? "Could not save.");
      if (res.ok) router.refresh();
    } catch {
      setMessage("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  async function refund() {
    if (!window.confirm(`Refund ${row.name}'s payment in full, cancel the subscription and end its access now?`)) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/staff/gyms/${encodeURIComponent(row.id)}/refund`, { method: "POST" });
      const json = (await res.json()) as { message?: string };
      setMessage(json.message ?? (res.ok ? "Refunded." : "Could not refund."));
      if (res.ok) router.refresh();
    } catch {
      setMessage("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }
  const today = new Date().toISOString().slice(0, 10);
  const inRefundWindow = row.refundUntil !== null && today <= row.refundUntil;

  return (
    <li className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-base font-semibold text-zinc-50">{row.name}</p>
          <p className="text-xs text-zinc-500">{row.slug} · {row.contactEmail}</p>
        </div>
        <p className="text-sm text-zinc-300">
          {row.billed ? STATE_LABEL[row.state] : "Not billed"}
          {row.state === "grace" && row.graceEndsOn ? `, until ${row.graceEndsOn}` : ""}
        </p>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-zinc-400">
          Paid through (last paid day)
          <input type="date" value={paidThrough} onChange={(e) => setPaidThrough(e.target.value)} className="mt-1 block w-full rounded-md border border-white/10 bg-transparent px-2 py-1.5 text-sm text-zinc-100" />
        </label>
        <label className="text-xs text-zinc-400">
          Grace days (0 to 60, blank = platform default)
          <input type="number" min={0} max={60} value={graceDays} onChange={(e) => setGraceDays(e.target.value)} className="mt-1 block w-full rounded-md border border-white/10 bg-transparent px-2 py-1.5 text-sm text-zinc-100" />
        </label>
        <label className="text-xs text-zinc-400">
          Payment link (https, shown to this gym&apos;s staff)
          <input type="url" value={payUrl} onChange={(e) => setPayUrl(e.target.value)} className="mt-1 block w-full rounded-md border border-white/10 bg-transparent px-2 py-1.5 text-sm text-zinc-100" />
        </label>
        <label className="text-xs text-zinc-400">
          Stripe customer id (cus_...)
          <input type="text" value={customer} onChange={(e) => setCustomer(e.target.value)} className="mt-1 block w-full rounded-md border border-white/10 bg-transparent px-2 py-1.5 text-sm text-zinc-100" />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" disabled={saving || !paidThrough} onClick={() => void save(false)} className="btn-primary px-4 py-2 text-sm">
          Save billing
        </button>
        {row.billed ? (
          <button type="button" disabled={saving} onClick={() => void save(true)} className="text-sm text-zinc-400 underline underline-offset-4">
            Take off billing
          </button>
        ) : null}
        {row.refundUntil ? (
          <button type="button" disabled={saving || !inRefundWindow} onClick={() => void refund()} className="text-sm text-amber-300 underline underline-offset-4 disabled:text-zinc-500 disabled:no-underline">
            {inRefundWindow ? `Refund and end access (until ${row.refundUntil})` : `Money-back ended ${row.refundUntil}`}
          </button>
        ) : null}
        {message ? <p className="text-sm text-zinc-300">{message}</p> : null}
      </div>
      {row.slug !== "sc-performance-coaching" ? <Listing row={row} /> : null}
      {row.slug !== "sc-performance-coaching" ? <WorkplaceUnlock row={row} /> : null}
      {row.slug !== "sc-performance-coaching" ? <AiLimit row={row} /> : null}
      {row.slug !== "sc-performance-coaching" ? <RemoveGym row={row} /> : null}
    </li>
  );
}

export function TenantsTable({ rows, lockoutEnabled }: { rows: TenantRow[]; lockoutEnabled: boolean }) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="text-2xl font-semibold text-zinc-50">Tenants</h1>
      <p className="mt-2 text-sm text-zinc-400">
        What each gym has paid S&amp;C for the platform. A gym past its paid-through date and its grace period is paused (nothing is deleted, and paying again restores it at once). A gym with no
        billing is never paused. Lockout is currently <strong className="text-zinc-200">{lockoutEnabled ? "ON" : "OFF"}</strong>: {lockoutEnabled ? "gyms past their grace are paused." : "nothing is paused, whatever the dates say."}
      </p>
      {rows.length === 0 ? <p className="mt-6 text-sm text-zinc-500">No gyms yet.</p> : <ul className="mt-6 space-y-4">{rows.map((r) => <Row key={r.id} row={r} />)}</ul>}
    </div>
  );
}
