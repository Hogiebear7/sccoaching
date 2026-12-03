"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ClassPlace } from "@/components/ClassPlace";
import { classTint } from "@/lib/class-details";
import type { MemberTreatment, MemberTreatmentsView } from "@/lib/treatments";
import { cancellationRule, euro } from "@/lib/treatments-shared";

const field = "min-h-11 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground";
const primary = "min-h-11 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60";
const secondary = "min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60";

const dayLabel = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IE", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

type Notice = { ok: boolean; message: string; where: string } | null;

export function TreatmentsView({ view }: { view: MemberTreatmentsView }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);

  async function send(url: string, body: unknown, where: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      // Off to the gym's Stripe payment page; the buttons stay busy while the browser leaves.
      if (res.ok && data?.success && data.data?.checkoutUrl) {
        window.location.assign(data.data.checkoutUrl);
        return;
      }
      setNotice({ ok: res.ok && !!data?.success, message: data?.message ?? "That didn't work. Please try again.", where });
      router.refresh();
    } catch {
      setNotice({ ok: false, message: "Something went wrong. Please try again.", where });
    }
    setBusy(false);
  }

  const feedback = (where: string) =>
    notice?.where === where ? (
      <p role={notice.ok ? "status" : "alert"} className={`mt-3 text-sm ${notice.ok ? "text-[var(--success)]" : "text-destructive"}`}>{notice.message}</p>
    ) : null;

  return (
    <>
      {view.appointments.length > 0 ? (
        <section aria-labelledby="mine" className="space-y-3">
          <h2 id="mine" className="text-base font-semibold text-foreground">Your appointments</h2>
          {view.appointments.map((a) => (
            <div key={a.id} className="surface-card p-4">
              <p className="text-sm font-semibold text-zinc-50">{a.name} with {a.providerName}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">{a.label} · {a.durationMins} min · {euro(a.priceCents)}</p>
              {a.status === "booked" ? <ClassPlace location={a.location} className="mt-1 text-sm text-muted-foreground" /> : null}
              {a.status === "held" ? <p className="mt-1 text-sm text-amber-300">Waiting for payment. To try again, pick the time below.</p> : null}
              {a.status === "cancelled" ? (
                <p className="mt-1 text-sm text-muted-foreground">Cancelled{a.refund === "refunded" ? " · refunded" : a.refund === "due" ? " · refund on the way" : " · not refunded"}</p>
              ) : null}
              {a.upcoming && a.status === "booked" ? (
                <button
                  type="button"
                  className={`${secondary} mt-3`}
                  disabled={busy}
                  onClick={() => {
                    const money = !a.paid ? "" : a.refundIfCancelled ? ` ${euro(a.priceCents)} will be refunded.` : ` It is too close to the time: your ${euro(a.priceCents)} will not be refunded.`;
                    if (window.confirm(`Cancel this appointment?${money}`)) void send("/api/treatments/cancel", { bookingId: a.id }, "mine");
                  }}
                >
                  Cancel appointment
                </button>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
      {feedback("mine")}

      {view.hasDetails ? (
        <section aria-labelledby="book" className="space-y-3">
          <h2 id="book" className="text-base font-semibold text-foreground">Book</h2>
          {view.treatments.length === 0 ? <p className="text-sm text-muted-foreground">There is nothing to book at the moment.</p> : null}
          {view.treatments.map((t) => (
            <TreatmentCard key={t.id} treatment={t} busy={busy} onBook={(date, startTime) => void send("/api/treatments/book", { treatmentId: t.id, date, startTime, priceCents: t.priceCents }, t.id)}>
              {feedback(t.id)}
            </TreatmentCard>
          ))}
          <p className="text-sm text-muted-foreground">{cancellationRule(view.noticeHours)}</p>
          {view.policyNote ? <p className="whitespace-pre-line text-sm text-muted-foreground">{view.policyNote}</p> : null}
        </section>
      ) : null}
    </>
  );
}

function TreatmentCard({ treatment: t, busy, onBook, children }: { treatment: MemberTreatment; busy: boolean; onBook: (date: string, time: string) => void; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const day = t.days.find((d) => d.date === date);
  const chosen = day?.times.includes(time) ? time : "";
  const limit = t.priceCents === 0 && t.freeLimit ? ` · up to ${t.freeLimit.count} a ${t.freeLimit.period}` : "";

  return (
    <div className="surface-card p-4" style={classTint(t.colour)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-zinc-50">{t.name}</p>
          <p className="mt-0.5 text-sm text-muted-foreground">{t.providerName} · {t.durationMins} min{limit}</p>
        </div>
        <p className="shrink-0 text-sm font-semibold text-zinc-50">{euro(t.priceCents)}</p>
      </div>
      {t.description ? <p className="mt-2 whitespace-pre-line text-sm text-muted-foreground">{t.description}</p> : null}
      <ClassPlace location={t.location} isOnline={t.isOnline} className="mt-2 text-sm text-muted-foreground" />
      {!open ? (
        <button type="button" className={`${secondary} mt-3`} onClick={() => setOpen(true)} disabled={t.days.length === 0}>
          {t.days.length === 0 ? "No free times" : "Choose a time"}
        </button>
      ) : (
        <div className="mt-3 space-y-3">
          <label className="block text-sm font-medium text-foreground">
            Day
            <select className={`${field} mt-1`} value={day ? date : ""} onChange={(e) => { setDate(e.target.value); setTime(""); }}>
              <option value="">Choose a day…</option>
              {t.days.map((d) => (
                <option key={d.date} value={d.date}>{dayLabel(d.date)}</option>
              ))}
            </select>
          </label>
          {day ? (
            <div role="group" aria-label="Time" className="flex flex-wrap gap-2">
              {day.times.map((x) => (
                <button key={x} type="button" aria-pressed={chosen === x} onClick={() => setTime(x)} className={chosen === x ? primary : secondary}>{x}</button>
              ))}
            </div>
          ) : null}
          <button type="button" className={`${primary} w-full sm:w-auto`} disabled={busy || !chosen} onClick={() => onBook(date, chosen)}>
            {busy ? "Booking…" : t.priceCents === 0 ? "Book" : `Pay ${euro(t.priceCents)} and book`}
          </button>
        </div>
      )}
      {children}
    </div>
  );
}
