import Link from "next/link";

import { HOME_OFFERS } from "@/lib/homepage-content";
import { dublinDate } from "@/lib/limited-offer";

/** The offer wording for today (Dublin), or null: each one shows only between its two dates, both included. */
export function currentOffer(now: Date = new Date()) {
  const today = dublinDate(now);
  return HOME_OFFERS.find((o) => today >= o.from && today <= o.until) ?? null;
}

export function newYearOfferOn(now: Date = new Date()): boolean {
  return currentOffer(now) !== null;
}

// The New Year special. Renders nothing outside its dates, so it disappears by itself after 31 January. `strip` is the slim line under the header; otherwise it is the
// ticket band that sits above the trial pass.
export function NewYearBand({ strip = false, now }: { strip?: boolean; now?: Date }) {
  const o = currentOffer(now);
  if (!o) return null;

  if (strip) {
    return (
      <div className="relative z-10 border-b border-gold/30 bg-gold/[0.12]">
        <p className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1 px-6 py-2.5 text-center text-sm text-zinc-100">
          <span className="font-semibold text-gold">{o.eyebrow}:</span>
          <span>{o.headline}</span>
          <Link href={o.cta.href} className="font-semibold text-gold underline-offset-4 hover:underline">
            {o.cta.label} →
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-[6px] border border-gold/50 bg-gold/[0.1] px-5 py-5 sm:flex-row sm:items-center sm:gap-6">
      <div className="flex-1">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">{o.eyebrow} · {o.untilLabel}</p>
        <p className="mt-1 text-xl font-semibold text-zinc-50">{o.headline}</p>
        <p className="mt-1 text-sm leading-relaxed text-zinc-300">{o.body}</p>
      </div>
      <Link
        href={o.cta.href}
        className="group inline-flex h-11 shrink-0 items-center justify-center gap-1.5 self-start whitespace-nowrap rounded-[3px] bg-gold px-5 text-sm font-semibold text-[var(--gold-foreground)] transition-colors duration-150 hover:bg-[var(--primary-hover)] sm:self-auto"
      >
        {o.cta.label}
        <span aria-hidden className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
      </Link>
    </div>
  );
}
