"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

// Staff switch for one member's AI features (POST /api/staff/members/[userId]/ai-pause, which checks the permission again). The website's
// twin of the Pause AI button in the app, so a paused member can be spotted and put right from either.
export function AiPausePanel({ memberId, paused }: { memberId: string; paused: boolean }) {
  const router = useRouter();
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function setPaused(next: boolean) {
    setIsSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/staff/members/${memberId}/ai-pause`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paused: next }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(data?.message ?? "Could not change this. Please try again.");
        return;
      }
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="panel p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold">AI features</h3>
          <p className={`mt-1 text-sm ${paused ? "font-semibold text-destructive" : "text-muted-foreground"}`} role="status">
            {paused
              ? "Paused. This member is told to contact the gym when they try an AI feature."
              : "Not paused. Pausing stops every AI feature for this member; the rest of the app is unaffected."}
          </p>
        </div>
        <button
          type="button"
          disabled={isSaving}
          onClick={() => setPaused(!paused)}
          className={paused ? "btn-primary px-4 py-2 text-sm" : "rounded-full border border-border px-4 py-2 text-sm font-semibold transition hover:border-primary disabled:opacity-50"}
        >
          {isSaving ? "Saving…" : paused ? "Resume AI" : "Pause AI"}
        </button>
      </div>
      {error ? <p className="mt-3 text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
