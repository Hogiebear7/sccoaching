"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { ADDRESS_MAX, DESCRIPTION_MAX, PHONE_MAX, TAGLINE_MAX } from "@/lib/gym-profile";

// The gym's public details and where member replies go. Any email address works for replies, a free one such as Gmail included.
export function GymProfileCard({ initial }: { initial: { tagline: string; description: string; contactEmail: string; addressLine: string; located: boolean; contactPhone: string; hideContactEmail: boolean; hideContactPhone: boolean; eircode: string; searchCode: string } }) {
  const router = useRouter();
  const [tagline, setTagline] = useState(initial.tagline);
  const [description, setDescription] = useState(initial.description);
  const [contactEmail, setContactEmail] = useState(initial.contactEmail);
  const [addressLine, setAddressLine] = useState(initial.addressLine);
  const [contactPhone, setContactPhone] = useState(initial.contactPhone);
  const [eircode, setEircode] = useState(initial.eircode);
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [hideEmail, setHideEmail] = useState(initial.hideContactEmail);
  const [hidePhone, setHidePhone] = useState(initial.hideContactPhone);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/staff/gym/profile", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tagline, description, contactEmail, addressLine, contactPhone, eircode, hideContactEmail: hideEmail, hideContactPhone: hidePhone }) });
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
        Eircode (optional)
        <input className="input-field mt-1 w-40 px-3 py-2 text-sm uppercase" value={eircode} maxLength={8} onChange={(e) => setEircode(e.target.value)} placeholder="A65 F4E2" autoCapitalize="characters" autoCorrect="off" />
        <span className="mt-1 block text-xs font-normal text-zinc-400">Helps place your gym exactly on the map.</span>
      </label>
      <label className={label}>
        Send member replies to
        <input className="input-field mt-1 w-full px-3 py-2 text-sm" type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="you@gmail.com" autoCapitalize="none" autoCorrect="off" />
        <span className="mt-1 block text-xs font-normal text-zinc-400">When a member replies to one of your gym&apos;s emails, it goes here. Any address works, Gmail included.</span>
      </label>
      <label className={label}>
        Phone number (optional)
        <input className="input-field mt-1 w-full px-3 py-2 text-sm" type="tel" value={contactPhone} maxLength={PHONE_MAX} onChange={(e) => setContactPhone(e.target.value)} placeholder="+353 87 123 4567" autoComplete="tel" />
      </label>
      <fieldset className="space-y-2 rounded-lg border border-white/10 p-3">
        <legend className="px-1 text-xs font-medium text-zinc-300">What members see in the gym search</legend>
        <label className="flex items-start gap-2 text-sm text-zinc-200">
          <input type="checkbox" className="mt-1" checked={hideEmail} disabled={!hidePhone && !contactPhone.trim()} onChange={(e) => { setHideEmail(e.target.checked); if (e.target.checked) setHidePhone(false); }} />
          <span>Hide my email address{!contactPhone.trim() ? " (add a phone number first)" : ""}</span>
        </label>
        <label className="flex items-start gap-2 text-sm text-zinc-200">
          <input type="checkbox" className="mt-1" checked={hidePhone} disabled={!contactPhone.trim()} onChange={(e) => { setHidePhone(e.target.checked); if (e.target.checked) setHideEmail(false); }} />
          <span>Hide my phone number</span>
        </label>
        <p className="text-xs text-zinc-400">You can hide one, not both: members always need a way to reach you. Replies to your gym&apos;s emails still go to your reply email above.</p>
      </fieldset>
      <div className="rounded-lg border border-white/10 p-3">
        <p className="text-xs font-medium text-zinc-300">Your gym code</p>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <code className="rounded bg-white/10 px-3 py-1.5 text-lg font-semibold tracking-wider text-zinc-50">{initial.searchCode}</code>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(initial.searchCode).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => undefined);
            }}
            className="rounded-md border border-white/15 px-3 py-1.5 text-xs font-semibold text-zinc-100"
          >
            {copied ? "Copied" : "Copy"}
          </button>
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard?.writeText(`${window.location.origin}/signup?gym=${initial.searchCode}`).then(() => { setLinkCopied(true); setTimeout(() => setLinkCopied(false), 2000); }).catch(() => undefined);
            }}
            className="rounded-md border border-white/15 px-3 py-1.5 text-xs font-semibold text-zinc-100"
          >
            {linkCopied ? "Link copied" : "Copy sign-up link"}
          </button>
        </div>
        <p className="mt-1 text-xs text-zinc-400">Anyone can type this code into the app (Find a gym) to find your gym straight away. Put it on your posters and social media. It never changes. New members can use your sign-up link, or choose &quot;Another gym&quot; when they create an account on the website and search for your name or type this code.</p>
      </div>
      <button type="button" disabled={saving} onClick={() => void save()} className="btn-primary px-4 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60">
        {saving ? "Saving…" : "Save details"}
      </button>
      {message ? (
        <p role="status" className={`rounded-lg border px-3 py-2 text-sm ${message.ok ? "border-primary/30 bg-primary/10 text-foreground" : "border-destructive/40 bg-destructive/10 text-destructive"}`}>
          {message.text}
        </p>
      ) : null}
    </div>
  );
}
