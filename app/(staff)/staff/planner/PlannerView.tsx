"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import {
  DATE_CATEGORIES,
  formatLabel,
  itemsInMonth,
  itemsOnDate,
  monthGrid,
  MONTH_NAMES,
  MONTH_THEMES_2027,
  planSummaryText,
  POST_FORMATS,
  POST_STATUSES,
  shortDate,
  sortItems,
  statusLabel,
  STATUS_CLASS,
  type PlannerItem,
} from "@/lib/planner-shared";

const input =
  "w-full min-h-10 rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/20";
const labelCls = "mb-1 block text-sm font-medium text-foreground";
const btn = "min-h-10 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-accent disabled:opacity-60";
const btnPrimary = "min-h-10 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-60";

type Draft = {
  id?: string;
  kind: PlannerItem["kind"];
  title: string;
  date: string;
  time: string;
  format: PlannerItem["format"];
  status: PlannerItem["status"];
  category: PlannerItem["category"];
  caption: string;
  notes: string;
};

function blank(date: string, kind: PlannerItem["kind"] = "post"): Draft {
  return { kind, title: "", date, time: "", format: "single", status: "idea", category: "holiday", caption: "", notes: "" };
}

function draftFrom(i: PlannerItem): Draft {
  return { id: i.id, kind: i.kind, title: i.title, date: i.date, time: i.time, format: i.format, status: i.status, category: i.category, caption: i.caption, notes: i.notes };
}

function ItemForm({ initial, onDone, onCancel }: { initial: Draft; onDone: (message: string) => void; onCancel: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((p) => ({ ...p, [k]: v }));

  async function post(url: string, body: unknown): Promise<{ ok: boolean; message: string }> {
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => null)) as { message?: string } | null;
      return { ok: res.ok, message: json?.message ?? (res.ok ? "Saved." : "Could not save.") };
    } catch {
      return { ok: false, message: "Could not reach the server." };
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await post("/api/staff/planner", d);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    onDone("Saved.");
  }

  async function remove() {
    setBusy(true);
    const r = await post("/api/staff/planner/delete", { id: d.id });
    setBusy(false);
    if (!r.ok) return setError(r.message);
    onDone("Deleted.");
  }

  const isPost = d.kind === "post";
  return (
    <form onSubmit={save} className="space-y-4 rounded-xl border-2 border-primary/50 bg-surface-1 p-4 text-left">
      <h3 className="text-base font-semibold">{d.id ? "Edit" : "Add"}</h3>
      {error ? (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex gap-2" role="group" aria-label="What is it?">
        {(["post", "date"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={d.kind === k} onClick={() => set("kind", k)} className={`min-h-10 rounded-lg border px-4 py-2 text-sm font-medium ${d.kind === k ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>
            {k === "post" ? "A post" : "A key date"}
          </button>
        ))}
      </div>
      <div>
        <label className={labelCls} htmlFor="pl-title">
          Title
        </label>
        <input id="pl-title" className={input} value={d.title} onChange={(e) => set("title", e.target.value)} maxLength={120} placeholder={isPost ? "e.g. Over 50s: proper strength training" : "e.g. Easter Monday (bank holiday)"} />
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className={labelCls} htmlFor="pl-date">
            Date
          </label>
          <input id="pl-date" type="date" className={input} value={d.date} onChange={(e) => set("date", e.target.value)} />
        </div>
        <div>
          <label className={labelCls} htmlFor="pl-time">
            Time (optional)
          </label>
          <input id="pl-time" type="time" className={input} value={d.time} onChange={(e) => set("time", e.target.value)} />
        </div>
        {isPost ? (
          <div>
            <label className={labelCls} htmlFor="pl-format">
              Format
            </label>
            <select id="pl-format" className={input} value={d.format} onChange={(e) => set("format", e.target.value as Draft["format"])}>
              {POST_FORMATS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div>
            <label className={labelCls} htmlFor="pl-cat">
              Kind of date
            </label>
            <select id="pl-cat" className={input} value={d.category} onChange={(e) => set("category", e.target.value as Draft["category"])}>
              {DATE_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      {isPost ? (
        <>
          <div>
            <label className={labelCls} htmlFor="pl-status">
              Where is it up to?
            </label>
            <select id="pl-status" className={input} value={d.status} onChange={(e) => set("status", e.target.value as Draft["status"])}>
              {POST_STATUSES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}: {s.hint}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="pl-caption">
              Caption (optional)
            </label>
            <textarea id="pl-caption" className={input} rows={4} value={d.caption} onChange={(e) => set("caption", e.target.value)} maxLength={2200} />
          </div>
        </>
      ) : null}
      <div>
        <label className={labelCls} htmlFor="pl-notes">
          Notes (optional)
        </label>
        <textarea id="pl-notes" className={input} rows={2} value={d.notes} onChange={(e) => set("notes", e.target.value)} maxLength={600} />
      </div>
      <p className="rounded-lg bg-primary/[0.07] px-3 py-2 text-xs text-muted-foreground">This is a planning notebook. Saving here does not post or schedule anything on Instagram or Facebook.</p>
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={btnPrimary} disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" className={btn} onClick={onCancel}>
          Cancel
        </button>
        {d.id ? (
          confirmDelete ? (
            <>
              <button type="button" className="min-h-10 rounded-lg border border-destructive/50 px-4 py-2 text-sm font-semibold text-destructive" onClick={remove} disabled={busy}>
                Yes, delete it
              </button>
              <button type="button" className={btn} onClick={() => setConfirmDelete(false)}>
                Keep it
              </button>
            </>
          ) : (
            <button type="button" className="min-h-10 rounded-lg px-4 py-2 text-sm font-medium text-destructive" onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          )
        ) : null}
      </div>
    </form>
  );
}

function Chip({ item, onClick }: { item: PlannerItem; onClick: () => void }) {
  const cls = item.kind === "post" ? STATUS_CLASS[item.status] : "bg-[#e8b83a]/20 text-foreground";
  return (
    <button type="button" onClick={onClick} className={`block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] leading-tight ${cls}`} title={`${item.title}${item.kind === "post" ? ` (${formatLabel(item.format)}, ${statusLabel(item.status)})` : ""}`}>
      {item.time ? `${item.time} ` : ""}
      {item.title}
    </button>
  );
}

export function PlannerView({ items, today }: { items: PlannerItem[]; today: string }) {
  const router = useRouter();
  const [ty, tm] = today.split("-").map(Number);
  const [year, setYear] = useState(ty);
  const [month0, setMonth0] = useState(tm - 1);
  const [tab, setTab] = useState<"month" | "year" | "waiting">("month");
  const [editing, setEditing] = useState<Draft | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const weeks = useMemo(() => monthGrid(year, month0), [year, month0]);
  const monthItems = useMemo(() => itemsInMonth(items, year, month0), [items, year, month0]);
  const waiting = useMemo(() => sortItems(items.filter((i) => i.kind === "post" && i.status !== "posted" && i.date >= today && i.status !== "scheduled")), [items, today]);

  function go(delta: number) {
    const d = new Date(Date.UTC(year, month0 + delta, 1));
    setYear(d.getUTCFullYear());
    setMonth0(d.getUTCMonth());
  }

  function done(message: string) {
    setEditing(null);
    setNote(message);
    router.refresh();
  }

  async function copySummary() {
    try {
      await navigator.clipboard.writeText(planSummaryText(items, today, 60));
      setNote("Copied. Paste it into a chat with Claude to bring it up to date.");
    } catch {
      setNote("Could not copy. Your browser blocked it.");
    }
  }

  const theme = year === 2027 ? MONTH_THEMES_2027[month0] : null;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-display mt-1 text-[28px] leading-tight">Planner</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Social posts and key dates for S&amp;C. A planning notebook: it keeps track of what is an idea, drafted, approved or scheduled. It never posts for you.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={copySummary}>
            Copy next 60 days
          </button>
          <button type="button" className={btnPrimary} onClick={() => setEditing(blank(today))}>
            + Add
          </button>
        </div>
      </div>

      {note ? (
        <p role="status" className="rounded-lg bg-primary/[0.07] px-3 py-2 text-sm">
          {note}
        </p>
      ) : null}

      {editing ? <ItemForm key={editing.id ?? `new-${editing.date}-${editing.kind}`} initial={editing} onDone={done} onCancel={() => setEditing(null)} /> : null}

      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Planner views">
        {([["month", "Month"], ["year", "Year"], ["waiting", `Waiting for you (${waiting.length})`]] as const).map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`min-h-10 rounded-lg border px-4 py-2 text-sm font-medium ${tab === k ? "border-primary bg-primary text-primary-foreground" : "border-border"}`}>
            {label}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Key">
        {POST_STATUSES.map((s) => (
          <span key={s.value} className={`rounded px-1.5 py-0.5 ${STATUS_CLASS[s.value]}`}>
            {s.label}
          </span>
        ))}
        <span className="rounded bg-[#e8b83a]/20 px-1.5 py-0.5 text-foreground">Key date</span>
      </div>

      {tab === "month" ? (
        <section className="space-y-3" aria-label="Month view">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button type="button" className={btn} onClick={() => go(-1)} aria-label="Previous month">
                ‹
              </button>
              <h3 className="min-w-44 text-center text-xl font-semibold">
                {MONTH_NAMES[month0]} {year}
              </h3>
              <button type="button" className={btn} onClick={() => go(1)} aria-label="Next month">
                ›
              </button>
            </div>
            <button type="button" className={btn} onClick={() => { setYear(ty); setMonth0(tm - 1); }}>
              Today
            </button>
          </div>
          {theme ? <p className="rounded-lg bg-muted px-3 py-2 text-sm">{theme}</p> : null}
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
              <div key={d}>{d}</div>
            ))}
          </div>
          <div className="space-y-1">
            {weeks.map((week) => (
              <div key={week[0].date} className="grid grid-cols-7 gap-1">
                {week.map((c) => {
                  const here = itemsOnDate(items, c.date);
                  return (
                    <div key={c.date} className={`min-h-24 rounded-lg border p-1 ${c.inMonth ? "border-border" : "border-transparent bg-muted/40 opacity-60"} ${c.date === today ? "ring-2 ring-primary/60" : ""}`}>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold">{c.day}</span>
                        {c.inMonth ? (
                          <button type="button" className="rounded px-1 text-xs text-muted-foreground hover:bg-accent" aria-label={`Add something on ${shortDate(c.date)}`} onClick={() => setEditing(blank(c.date))}>
                            +
                          </button>
                        ) : null}
                      </div>
                      <div className="mt-1 space-y-0.5">
                        {here.map((i) => (
                          <Chip key={i.id} item={i} onClick={() => setEditing(draftFrom(i))} />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
          {monthItems.length === 0 ? <p className="text-sm text-muted-foreground">Nothing planned in {MONTH_NAMES[month0]} yet. Use + on a day to add a post or a key date.</p> : null}
        </section>
      ) : null}

      {tab === "year" ? (
        <section aria-label="Year view" className="space-y-3">
          <div className="flex items-center gap-2">
            <button type="button" className={btn} onClick={() => setYear(year - 1)} aria-label="Previous year">
              ‹
            </button>
            <h3 className="min-w-20 text-center text-xl font-semibold">{year}</h3>
            <button type="button" className={btn} onClick={() => setYear(year + 1)} aria-label="Next year">
              ›
            </button>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {MONTH_NAMES.map((name, m) => {
              const inMonth = itemsInMonth(items, year, m);
              const posts = inMonth.filter((i) => i.kind === "post");
              const dates = inMonth.filter((i) => i.kind === "date");
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    setMonth0(m);
                    setTab("month");
                  }}
                  className="rounded-xl border border-border p-4 text-left transition hover:bg-accent"
                  aria-label={`Open ${name} ${year}`}
                >
                  <p className="text-base font-semibold">{name}</p>
                  {year === 2027 ? <p className="mt-1 text-xs leading-snug text-muted-foreground">{MONTH_THEMES_2027[m]}</p> : null}
                  <p className="mt-2 text-xs">
                    {posts.length} post{posts.length === 1 ? "" : "s"} ({posts.filter((p) => p.status === "scheduled" || p.status === "posted").length} scheduled or posted), {dates.length} key date{dates.length === 1 ? "" : "s"}
                  </p>
                  {dates.length > 0 ? (
                    <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                      {dates.slice(0, 4).map((d) => (
                        <li key={d.id}>
                          {shortDate(d.date)}: {d.title}
                        </li>
                      ))}
                      {dates.length > 4 ? <li>and {dates.length - 4} more</li> : null}
                    </ul>
                  ) : null}
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground">Month themes are suggestions to confirm. They show for 2027 only.</p>
        </section>
      ) : null}

      {tab === "waiting" ? (
        <section aria-label="Waiting for you" className="space-y-2">
          {waiting.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is waiting. Every upcoming post is scheduled.</p> : null}
          <ul className="space-y-2">
            {waiting.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3">
                <div>
                  <p className="text-sm font-semibold">{i.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {shortDate(i.date)}
                    {i.time ? ` at ${i.time}` : ""} · {formatLabel(i.format)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded px-2 py-0.5 text-xs ${STATUS_CLASS[i.status]}`}>{statusLabel(i.status)}</span>
                  <button type="button" className={btn} onClick={() => setEditing(draftFrom(i))}>
                    Open
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
