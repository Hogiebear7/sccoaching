"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

type Saved = { posts: number | null; reach: number | null; newFollowers: number | null; highlight: string } | null;

// The monthly report's optional social media box. The manager reads the numbers from Instagram or Facebook's own insights once a month and types them in; a month left empty adds nothing to the email.
export function SocialUpdateForm({ month, label, saved }: { month: string; label: string; saved: Saved }) {
  const router = useRouter();
  const text = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(n));
  const [posts, setPosts] = useState(text(saved?.posts));
  const [reach, setReach] = useState(text(saved?.reach));
  const [followers, setFollowers] = useState(text(saved?.newFollowers));
  const [highlight, setHighlight] = useState(saved?.highlight ?? "");
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const [saving, setSaving] = useState(false);

  async function save() {
    const toCount = (t: string) => (t.trim() === "" ? null : Number(t));
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch("/api/staff/social-update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month, posts: toCount(posts), reach: toCount(reach), newFollowers: toCount(followers), highlight }),
      });
      const data = await res.json().catch(() => null);
      setStatus({ ok: res.ok, message: data?.message ?? (res.ok ? "Saved." : "Something went wrong.") });
      if (res.ok) router.refresh();
    } catch {
      setStatus({ ok: false, message: "Something went wrong. Please try again." });
    } finally {
      setSaving(false);
    }
  }

  const input = "w-full rounded-lg border border-border bg-input px-3 py-2 text-sm text-foreground outline-none transition focus:border-teal-600/60 focus:ring-2 focus:ring-teal-600/15";
  const digits = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(e.target.value.replace(/[^0-9]/g, ""));
  return (
    <div id="social" className="panel p-6">
      <h3 className="text-lg font-semibold">Social media for {label}</h3>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
        Optional. Read these from your Instagram or Facebook insights and type them in once a month. They appear as a short section in your monthly report email. Leave everything empty to
        leave the section out.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <label className="text-xs text-muted-foreground">
          Posts published
          <input className={`${input} mt-1`} inputMode="numeric" value={posts} onChange={digits(setPosts)} placeholder="e.g. 12" />
        </label>
        <label className="text-xs text-muted-foreground">
          People reached
          <input className={`${input} mt-1`} inputMode="numeric" value={reach} onChange={digits(setReach)} placeholder="e.g. 4200" />
        </label>
        <label className="text-xs text-muted-foreground">
          New followers
          <input className={`${input} mt-1`} inputMode="numeric" value={followers} onChange={digits(setFollowers)} placeholder="e.g. 38" />
        </label>
      </div>
      <label className="mt-3 block text-xs text-muted-foreground">
        One line to highlight (optional)
        <input className={`${input} mt-1`} maxLength={160} value={highlight} onChange={(e) => setHighlight(e.target.value)} placeholder="e.g. The Start here post was our most saved" />
      </label>
      <div className="mt-3 flex items-center gap-3">
        <button type="button" onClick={save} disabled={saving} className="rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-60">
          {saving ? "Saving…" : "Save social update"}
        </button>
        {status ? <span className={`text-xs ${status.ok ? "text-muted-foreground" : "text-destructive"}`}>{status.message}</span> : null}
      </div>
    </div>
  );
}
