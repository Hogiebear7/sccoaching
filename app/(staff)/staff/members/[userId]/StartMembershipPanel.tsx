"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

// Shown when this member joined a membership while their 6-week pass was still running, so it is held until the pass ends. If their classes are used up and they are
// ready, staff can start it now: the first payment is taken straight away and the membership becomes active.
export function StartMembershipPanel({ memberId, startsOn }: { memberId: string; startsOn: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const date = new Date(startsOn).toLocaleDateString("en-IE", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Dublin" });

  async function start() {
    if (!window.confirm("Start this membership now? The first payment is taken from the member's card straight away.")) return;
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/staff/members/${memberId}/start-membership`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const data = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string };
      setMessage({ ok: !!data.success, text: data.message ?? (data.success ? "Started." : "That did not work.") });
      if (data.success) router.refresh();
    } catch {
      setMessage({ ok: false, text: "Could not reach the server. Try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel p-6">
      <h3 className="text-lg font-semibold">Membership waiting to start</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        This member joined while their 6-week pass was running. Their membership starts on {date}, when the pass ends, and nothing is charged until then. If their pass is finished
        early, you can start it now.
      </p>
      <button type="button" onClick={start} disabled={busy} className="mt-3 inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-60">
        {busy ? "Starting…" : "Start membership now"}
      </button>
      {message ? <p className={`mt-2 text-sm ${message.ok ? "text-emerald-600" : "text-red-600"}`}>{message.text}</p> : null}
    </div>
  );
}
