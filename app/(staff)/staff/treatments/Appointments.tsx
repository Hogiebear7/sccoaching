"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { StaffAppointment } from "@/lib/treatments";
import { euro } from "@/lib/treatments-shared";
import { send } from "./send";

const button = "min-h-11 rounded-lg border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-accent disabled:opacity-60";

export function Appointments({ rows }: { rows: StaffAppointment[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; message: string } | null>(null);
  const [showPast, setShowPast] = useState(false);

  async function act(bookingId: string, action: string, question: string) {
    if (!window.confirm(question)) return;
    setBusy(true);
    setNotice(await send("/api/staff/treatments/booking", { bookingId, action }));
    router.refresh();
    setBusy(false);
  }

  const upcoming = rows.filter((r) => r.upcoming);
  const past = rows.filter((r) => !r.upcoming);

  const item = (r: StaffAppointment) => {
    const money = r.priceCents === 0 ? "Free" : `${euro(r.priceCents)} ${r.refund === "refunded" ? "refunded" : r.refund === "due" ? "refund on the way" : r.paid ? "paid" : "being paid"}`;
    return (
      <li key={r.id} className="py-3">
        <p className="text-sm font-semibold text-foreground">{r.label} · {r.name} with {r.providerName}</p>
        <p className="mt-0.5 break-words text-sm text-muted-foreground">{r.person}{r.email && r.email !== r.person ? ` (${r.email})` : ""} · {money}{r.status === "cancelled" ? " · cancelled" : ""}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {r.upcoming && r.paid ? (
            <>
              <button type="button" className={button} disabled={busy} onClick={() => act(r.id, "cancel_refund", `Cancel and refund ${euro(r.priceCents)} to ${r.person}?`)}>Cancel and refund</button>
              <button type="button" className={button} disabled={busy} onClick={() => act(r.id, "cancel_keep", `Cancel WITHOUT a refund? ${r.person} paid ${euro(r.priceCents)}.`)}>Cancel, no refund</button>
            </>
          ) : r.upcoming ? (
            <button type="button" className={button} disabled={busy} onClick={() => act(r.id, "cancel_keep", `Cancel the appointment for ${r.person}?`)}>Cancel</button>
          ) : r.paid && r.refund === "none" ? (
            <button type="button" className={button} disabled={busy} onClick={() => act(r.id, "refund", `Refund ${euro(r.priceCents)} to ${r.person}?`)}>Refund</button>
          ) : null}
        </div>
      </li>
    );
  };

  return (
    <div className="mt-2">
      {notice ? <p role={notice.ok ? "status" : "alert"} className={`text-sm ${notice.ok ? "text-[var(--success)]" : "text-destructive"}`}>{notice.message}</p> : null}
      {upcoming.length === 0 ? <p className="py-2 text-sm text-muted-foreground">Nothing coming up.</p> : <ul className="divide-y divide-border">{upcoming.map(item)}</ul>}
      {past.length > 0 ? (
        <>
          <button type="button" className={`${button} mt-2`} aria-expanded={showPast} onClick={() => setShowPast(!showPast)}>{showPast ? "Hide" : "Show"} past and cancelled ({past.length})</button>
          {showPast ? <ul className="divide-y divide-border">{past.map(item)}</ul> : null}
        </>
      ) : null}
    </div>
  );
}
