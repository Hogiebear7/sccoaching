"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ADDRESS_MAX, DESCRIPTION_MAX, TAGLINE_MAX } from "@/lib/gym-profile";

// The gym's public details and where member replies go. Any email address works for replies, a free one such as Gmail included.
export function GymProfileCard({ initial }: { initial: { tagline: string; description: string; contactEmail: string; addressLine: string; located: boolean } }) {
  const router = useRouter();
  const [tagline, setTagline] = useState(initial.tagline);
  const [description, setDescription] = useState(initial.description);
  const [contactEmail, setContactEmail] = useState(initial.contactEmail);
  const [addressLine, setAddressLine] = useState(initial.addressLine);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/staff/gym/profile", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tagline, description, contactEmail, addressLine }) });
      const json = (await res.json().catch(() => null)) as { message?: string; data?: { located?: boolean } } | null;
      setMessage({ text: json?.message ?? (res.ok ? "Saved." : "Could not save."), ok: res.ok && json?.data?.located !== false });
      if (res.ok) router.refresh();
    } catch {
      setMessage({ text: "Could not reach the server.", ok: false });
    } finally {
      setSaving(false);
    }
  }

  const label = "block text-xs font-medium text-zinc-300";
  return (
    <div className="space-y-3 rounded-xl border border-white/10 bg-white/[0.03] p-4">
      <label className={label}>
        Tagline
        <input className="input-field mt-1 w-full px-3 py-2 text-sm" value={tagline} maxLength={TAGLINE_MAX} onChange={(e) => setTagline(e.target.value)} placeholder="Small-group strength training in Navan" />
      </label>
      <label className={label}>
        Description
        <textarea className="input-field mt-1 w-full px-3 py-2 text-sm" rows={4} value={description} maxLength={DESCRIPTION_MAX} onChange={(e) => setDescription(e.target.value)} placeholder="Who you train, what you offer and what a first visit is like." />
      </label>
      <label className={label}>
        Address
        <input className="input-field mt-1 w-full px-3 py-2 text-sm" value={addressLine} maxLength={ADDRESS_MAX} onChange={(e) => setAddressLine(e.target.value)} placeholder="Street, town, county" autoComplete="street-address" />
        <span className="mt-1 block text-xs font-normal text-zinc-400">
          {initial.located ? "Found on the map." : "Not found on the map yet. Save to look it up; add the town or county if it still is not found."} Members nearby find you from this.
        </span>
      </label>
      <label className={label}>
        Send member replies to
        <input className="input-field mt-1 w-full px-3 py-2 text-sm" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="you@gmail.com" autoCapitalize="none" autoCorrect="off" />
        <span className="mt-1 block text-xs font-normal text-zinc-400">When a member replies to one of your gym&apos;s emails, it goes here. Any address works, Gmail included.</span>
      </label>
      <button type="button" disabled={saving} onClick={() => void save()} className="btn-primary px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60">
        {saving ? "Saving…" : "Save details"}
      </button>
      {message ? (
        <p role="status" className={`text-xs ${message.ok ? "text-emerald-300" : "text-amber-200"}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
