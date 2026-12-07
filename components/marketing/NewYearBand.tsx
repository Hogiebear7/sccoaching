import Link from "next/link";

import { CAMPAIGN_CTA_HREF, currentCampaign, defaultCampaigns, longDate } from "@/lib/campaigns";
import type { CampaignRecord } from "@/lib/db";

/** The campaign wording for today (Dublin), or null. `list` is the staff-managed campaigns; the built-in ones apply when none are given. */
export function currentOffer(now: Date = new Date(), list: CampaignRecord[] = defaultCampaigns()) {
  return currentCampaign(list, now);
}

export function newYearOfferOn(now: Date = new Date(), list: CampaignRecord[] = defaultCampaigns()): boolean {
  return currentOffer(now, list) !== null;
}

// The homepage offer band ("Christmas special", "New Year special", any campaign set up in Staff > Campaigns). Renders nothing outside the campaign's dates, so it
// disappears by itself. `strip` is the slim line under the header; otherwise it is the ticket band that sits above the trial pass.
export function NewYearBand({ strip = false, now, campaigns }: { strip?: boolean; now?: Date; campaigns?: CampaignRecord[] }) {
  const o = currentOffer(now, campaigns);
  if (!o) return null;

  if (strip) {
    return (
      <div className="relative z-10 border-b border-gold/30 bg-gold/[0.12]">
        <p className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1 px-6 py-2.5 text-center text-sm text-zinc-100">
          <span className="font-semibold text-gold">{o.eyebrow}:</span>
          <span>{o.headline}</span>
          <Link href={CAMPAIGN_CTA_HREF} className="font-semibold text-gold underline-offset-4 hover:underline">
            {o.ctaLabel} →
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-[6px] border border-gold/50 bg-gold/[0.1] px-5 py-5 sm:flex-row sm:items-center sm:gap-6">
      <div className="flex-1">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-gold">{o.eyebrow} · On until {longDate(o.until)}</p>
        <p className="mt-1 text-xl font-semibold text-zinc-50">{o.headline}</p>
        {o.body ? <p className="mt-1 text-sm leading-relaxed text-zinc-300">{o.body}</p> : null}
      </div>
      <Link
        href={CAMPAIGN_CTA_HREF}
        className="group inline-flex h-11 shrink-0 items-center justify-center gap-1.5 self-start whitespace-nowrap rounded-[3px] bg-gold px-5 text-sm font-semibold text-[var(--gold-foreground)] transition-colors duration-150 hover:bg-[var(--primary-hover)] sm:self-auto"
      >
        {o.ctaLabel}
        <span aria-hidden className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
      </Link>
    </div>
  );
}
