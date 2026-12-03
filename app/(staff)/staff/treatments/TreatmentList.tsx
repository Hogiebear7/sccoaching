"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ClassColourPicker } from "@/components/ClassColourPicker";
import { classTint, MAX_DESCRIPTION, MAX_PLACE } from "@/lib/class-details";
import { euro, type TreatmentRecord, type TreatmentSettings } from "@/lib/treatments-shared";
import { WEEKDAY_NAMES } from "@/lib/workplace-shared";
import { send } from "./send";

const field = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const label = "block text-sm font-medium text-foreground";
const small = "min-h-11 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-accent disabled:opacity-60";
const primary = "min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60";
const WEEK = [1, 2, 3, 4, 5, 6, 0];
const rowClass = "grid grid-cols-2 gap-2 sm:flex sm:items-center";

type Notice = { ok: boolean; message: string } | null;

function Said({ notice }: { notice: Notice }) {
  return notice ? <p role={notice.ok ? "status" : "alert"} className={`text-sm ${notice.ok ? "text-[var(--success)]" : "text-destructive"}`}>{notice.message}</p> : null;
}

const setRow = <T,>(list: T[], i: number, patch: Partial<T>) => list.map((row, n) => (n === i ? { ...row, ...patch } : row));
const without = <T,>(list: T[], i: number) => list.filter((_, n) => n !== i);

function Hours({ from, to, onChange }: { from: string; to: string; onChange: (patch: { from?: string; to?: string }) => void }) {
  return (
    <>
      <input type="time" aria-label="From" required className={`${field} sm:w-32`} value={from} onChange={(e) => onChange({ from: e.target.value })} />
      <input type="time" aria-label="Until" required className={`${field} sm:w-32`} value={to} onChange={(e) => onChange({ to: e.target.value })} />
    </>
  );
}

interface Props {
  treatments: TreatmentRecord[];
  audiences: string[];
  audienceLabel: string | null;
  paymentsProblem: string | null;
  gymColour: string | null;
}

export function TreatmentList(props: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const done = (n: Notice) => {
    setNotice(n);
    setEditing(null);
  };

  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold text-foreground">What can be booked</h2>
      {props.paymentsProblem ? <p className="text-sm text-muted-foreground">Free treatments work now. For paid ones: {props.paymentsProblem}</p> : null}
      <Said notice={notice} />
      {props.treatments.map((t) =>
        editing === t.id ? (
          <TreatmentForm key={t.id} {...props} treatment={t} onDone={done} />
        ) : (
          <div key={t.id} className="surface-card flex items-center justify-between gap-3 p-4" style={classTint(t.colour)}>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">{t.name}{t.active ? "" : " (off)"}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {t.providerName} · {t.durationMins} min · {t.prices.map((p) => (p.audience ? `${p.audience}: ${euro(p.cents)}` : euro(p.cents))).join(", ")}
              </p>
              {t.weekly.length + t.dates.length === 0 ? <p className="mt-0.5 text-sm text-amber-400">No times yet, so nothing can be booked.</p> : null}
            </div>
            <button type="button" className={small} onClick={() => { setNotice(null); setEditing(t.id); }}>Edit</button>
          </div>
        )
      )}
      {editing === "new" ? (
        <TreatmentForm {...props} treatment={null} onDone={done} />
      ) : (
        <button type="button" className={primary} onClick={() => { setNotice(null); setEditing("new"); }}>Add a treatment</button>
      )}
    </section>
  );
}

function TreatmentForm({ treatment, audiences, audienceLabel, gymColour, onDone }: Props & { treatment: TreatmentRecord | null; onDone: (n: Notice) => void }) {
  const router = useRouter();
  const [name, setName] = useState(treatment?.name ?? "");
  const [providerName, setProviderName] = useState(treatment?.providerName ?? "");
  const [providerEmail, setProviderEmail] = useState(treatment?.providerEmail ?? "");
  const [durationMins, setDurationMins] = useState(String(treatment?.durationMins ?? 30));
  const [description, setDescription] = useState(treatment?.description ?? "");
  const [location, setLocation] = useState(treatment?.location ?? "");
  const [colour, setColour] = useState(treatment?.colour ?? "");
  // One price box per answer ("" = everyone, when the gym asks no price question). Left empty = not offered to them.
  const keys = audiences.length ? audiences : [""];
  const [prices, setPrices] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      keys.map((k) => {
        const p = treatment?.prices.find((x) => (x.audience ?? "") === k) ?? treatment?.prices.find((x) => x.audience === null);
        return [k, p ? String(p.cents / 100) : ""];
      })
    )
  );
  const [limit, setLimit] = useState(treatment?.freeLimit ? String(treatment.freeLimit.count) : "");
  const [period, setPeriod] = useState<string>(treatment?.freeLimit?.period ?? "month");
  const [weekly, setWeekly] = useState(treatment?.weekly ?? []);
  const [dates, setDates] = useState(treatment?.dates ?? []);
  const [blocked, setBlocked] = useState(treatment?.blocked ?? []);
  const [active, setActive] = useState(treatment?.active ?? true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Notice>(null);

  async function post(body: unknown) {
    setBusy(true);
    setProblem(null);
    const result = await send("/api/staff/treatments", body);
    setBusy(false);
    if (!result.ok) return setProblem(result);
    router.refresh();
    onDone(result);
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    void post({
      id: treatment?.id,
      name,
      providerName,
      providerEmail,
      durationMins: Number(durationMins),
      description,
      location,
      colour,
      prices: keys.filter((k) => prices[k]?.trim()).map((k) => ({ audience: k || null, cents: Math.round(Number(prices[k].replace(",", ".")) * 100) })),
      freeLimit: limit.trim() ? { count: Number(limit), period } : null,
      weekly,
      dates,
      blocked,
      active,
    });
  }

  return (
    <form onSubmit={save} className="surface-card space-y-4 p-4">
      <h3 className="text-sm font-semibold text-foreground">{treatment ? `Edit ${treatment.name}` : "New treatment"}</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Treatment<input className={`${field} mt-1`} required maxLength={80} placeholder="e.g. Physio" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className={label}>Given by<input className={`${field} mt-1`} required maxLength={80} value={providerName} onChange={(e) => setProviderName(e.target.value)} /></label>
        <label className={label}>Their email (for booking notices)<input type="email" className={`${field} mt-1`} maxLength={200} value={providerEmail} onChange={(e) => setProviderEmail(e.target.value)} /></label>
        <label className={label}>Minutes per appointment<input type="number" inputMode="numeric" className={`${field} mt-1`} required min={5} max={240} value={durationMins} onChange={(e) => setDurationMins(e.target.value)} /></label>
      </div>

      <fieldset className="space-y-2">
        <legend className={label}>Price in euro{audienceLabel ? ` by ${audienceLabel.toLowerCase()}` : ""}</legend>
        <p className="text-xs text-muted-foreground">Enter 0 for free.{audiences.length ? " Leave a box empty if that group can't book it." : ""}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {keys.map((k) => (
            <label key={k} className={label}>{k || "Everyone"}<input inputMode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" className={`${field} mt-1`} value={prices[k] ?? ""} onChange={(e) => setPrices({ ...prices, [k]: e.target.value })} /></label>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>Limit on free bookings per person<input type="number" inputMode="numeric" min={1} max={100} placeholder="No limit" className={`${field} mt-1`} value={limit} onChange={(e) => setLimit(e.target.value)} /></label>
          <label className={label}>
            Per
            <select className={`${field} mt-1`} value={period} onChange={(e) => setPeriod(e.target.value)}>
              <option value="week">Week</option>
              <option value="month">Month</option>
              <option value="year">Year</option>
            </select>
          </label>
        </div>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className={label}>Weekly hours</legend>
        {weekly.map((w, i) => (
          <div key={i} className={rowClass}>
            <select aria-label="Day" className={`${field} col-span-2 sm:w-40`} value={w.day} onChange={(e) => setWeekly(setRow(weekly, i, { day: Number(e.target.value) }))}>
              {WEEK.map((d) => (
                <option key={d} value={d}>{WEEKDAY_NAMES[d]}</option>
              ))}
            </select>
            <Hours from={w.from} to={w.to} onChange={(patch) => setWeekly(setRow(weekly, i, patch))} />
            <button type="button" className={`${small} col-span-2`} onClick={() => setWeekly(without(weekly, i))}>Remove</button>
          </div>
        ))}
        <button type="button" className={small} onClick={() => setWeekly([...weekly, { day: 1, from: "09:00", to: "17:00" }])}>Add weekly hours</button>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className={label}>One-off days</legend>
        {dates.map((d, i) => (
          <div key={i} className={rowClass}>
            <input type="date" aria-label="Date" required className={`${field} col-span-2 sm:w-44`} value={d.date} onChange={(e) => setDates(setRow(dates, i, { date: e.target.value }))} />
            <Hours from={d.from} to={d.to} onChange={(patch) => setDates(setRow(dates, i, patch))} />
            <button type="button" className={`${small} col-span-2`} onClick={() => setDates(without(dates, i))}>Remove</button>
          </div>
        ))}
        <button type="button" className={small} onClick={() => setDates([...dates, { date: "", from: "09:00", to: "17:00" }])}>Add a one-off day</button>
      </fieldset>

      <fieldset className="space-y-2">
        <legend className={label}>Blocked days (holidays)</legend>
        <p className="text-xs text-muted-foreground">First and last day. Blocking doesn&apos;t cancel appointments already booked; cancel those in the list above.</p>
        {blocked.map((b, i) => (
          <div key={i} className={rowClass}>
            <input type="date" aria-label="First day" required className={`${field} sm:w-44`} value={b.from} onChange={(e) => setBlocked(setRow(blocked, i, { from: e.target.value }))} />
            <input type="date" aria-label="Last day" className={`${field} sm:w-44`} value={b.to} onChange={(e) => setBlocked(setRow(blocked, i, { to: e.target.value }))} />
            <button type="button" className={`${small} col-span-2`} onClick={() => setBlocked(without(blocked, i))}>Remove</button>
          </div>
        ))}
        <button type="button" className={small} onClick={() => setBlocked([...blocked, { from: "", to: "" }])}>Block days</button>
      </fieldset>

      <label className={label}>Description (optional)<textarea className={`${field} mt-1`} rows={3} maxLength={MAX_DESCRIPTION} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <label className={label}>Room or online link (optional)<input className={`${field} mt-1`} maxLength={MAX_PLACE} value={location} onChange={(e) => setLocation(e.target.value)} /></label>
      <ClassColourPicker value={colour} onChange={setColour} gymColour={gymColour} />
      <label className="flex min-h-11 items-center gap-2 text-sm text-foreground">
        <input type="checkbox" className="h-5 w-5" checked={active} onChange={(e) => setActive(e.target.checked)} />
        Can be booked
      </label>

      <Said notice={problem} />
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primary} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" className={small} disabled={busy} onClick={() => onDone(null)}>Close</button>
        {treatment ? (
          <button type="button" className={small} disabled={busy} onClick={() => { if (window.confirm(`Remove ${treatment.name}?`)) void post({ removeId: treatment.id }); }}>Remove</button>
        ) : null}
      </div>
    </form>
  );
}

export function CancellationRules({ initial }: { initial: TreatmentSettings }) {
  const router = useRouter();
  const [hours, setHours] = useState(String(initial.noticeHours));
  const [note, setNote] = useState(initial.policyNote);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setNotice(await send("/api/staff/treatments/settings", { noticeHours: Number(hours), policyNote: note }));
    router.refresh();
    setBusy(false);
  }

  return (
    <form onSubmit={save} className="surface-card space-y-3 p-5">
      <h2 className="text-base font-semibold text-foreground">Cancelling</h2>
      <label className={label}>Hours of notice needed for an automatic refund<input type="number" inputMode="numeric" required min={0} max={336} className={`${field} mt-1 sm:w-40`} value={hours} onChange={(e) => setHours(e.target.value)} /></label>
      <label className={label}>Your own cancellation wording (optional, shown before booking)<textarea className={`${field} mt-1`} rows={3} maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <p className="text-xs text-muted-foreground">If you cancel an appointment you choose whether to refund it, and you can refund any past one from the list above.</p>
      <Said notice={notice} />
      <button type="submit" className={primary} disabled={busy}>{busy ? "Saving…" : "Save"}</button>
    </form>
  );
}
