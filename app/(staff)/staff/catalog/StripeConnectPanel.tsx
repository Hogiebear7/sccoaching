"use client";

// A gym's own Stripe account, when automatic card payments are switched on (lib/gym-stripe.ts). One button: Stripe's own pages do the rest.
import { useState } from "react";

import type { GymStripeStatus } from "@/lib/gym-stripe";

const TEXT: Record<GymStripeStatus, { title: string; body: string; button: string | null }> = {
  none: {
    title: "Take card payments",
    body: "Connect Stripe once. After that, members pay in the app or on the website and get their membership or passes by themselves. The money goes straight into your own Stripe account, and Stripe's fees come out of it. We never receive or hold it.",
    button: "Connect Stripe",
  },
  unfinished: {
    title: "Finish setting up Stripe",
    body: "Stripe still needs some details before your members can pay by card. If you have just finished, give it a few minutes and reload this page. Until then members are told to pay at the gym.",
    button: "Continue with Stripe",
  },
  ready: {
    title: "Card payments are on",
    body: "Members pay in the app or on the website and get their membership or passes by themselves. The money goes straight into your own Stripe account. Sign in at stripe.com to see payments, refunds and payouts. Only use Record payment under Members for cash or bank transfers.",
    button: null,
  },
};

export function StripeConnectPanel({ status, canConnect }: { status: GymStripeStatus; canConnect: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { title, body, button } = TEXT[status];

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/staff/gym/stripe-connect", { method: "POST" });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.url) {
        window.location.assign(data.url);
        return; // stay busy while the browser leaves
      }
      setError(data?.message ?? "That didn't work. Please try again.");
    } catch {
      setError("Could not reach the server. Please try again.");
    }
    setBusy(false);
  }

  return (
    <section aria-label="How members pay you" className="mt-3 rounded-xl border border-primary/40 bg-primary/[0.06] px-4 py-3 text-sm leading-relaxed">
      <h3 className="font-semibold">{title}</h3>
      <p className="mt-1 text-muted-foreground">{body}</p>
      {button && canConnect ? (
        <button type="button" onClick={connect} disabled={busy} className="btn-primary mt-3 min-h-11 px-5 py-2.5 text-sm disabled:opacity-60">
          {busy ? "Opening Stripe…" : button}
        </button>
      ) : null}
      {button && !canConnect ? <p className="mt-2 font-medium">Ask your gym&rsquo;s owner or admin to do this.</p> : null}
      {error ? (
        <p role="alert" className="mt-2 text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
