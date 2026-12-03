"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import type { UntickedInduction } from "@/lib/workplace";

export function UntickedInductions({ rows }: { rows: UntickedInduction[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function tick(bookingId: string) {
    setBusy(bookingId);
    setProblem(null);
    try {
      const res = await fetch("/api/staff/bookings/attendance", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId, attended: true }) });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) router.refresh();
      else setProblem(data?.message ?? "Could not save. Please try again.");
    } catch {
      setProblem("Something went wrong. Please try again.");
    }
    setBusy(null);
  }

  if (rows.length === 0) return <p className="mt-2 text-sm text-muted-foreground">Nothing waiting.</p>;
  return (
    <>
      <p className="mt-1 text-sm text-muted-foreground">Tick each person who turned up. They can&apos;t book classes until you do.</p>
      <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
        {rows.map((r) => (
          <li key={r.bookingId} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
            <span className="text-sm">
              <Link href={`/staff/members/${r.userId}`} className="font-semibold text-foreground underline-offset-4 hover:underline">{r.name}</Link>
              <span className="ml-2 text-muted-foreground">{r.when}</span>
            </span>
            <button type="button" disabled={busy !== null} onClick={() => tick(r.bookingId)} className="min-h-11 rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-accent disabled:opacity-60">
              {busy === r.bookingId ? "Saving…" : "Attended"}
            </button>
          </li>
        ))}
      </ul>
      {problem ? <p role="alert" className="mt-2 text-sm text-destructive">{problem}</p> : null}
    </>
  );
}
