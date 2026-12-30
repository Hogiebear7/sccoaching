import Link from "next/link";

import { TRIAL_PASS } from "@/lib/marketing-classes";

// The first-month offer (EUR 60, unlimited, one session a day) for Semi-Private Personal Training. Deliberately quieter than the membership it sits beside: an outlined button, never a filled one.
// `compact` (the Semi-Private section on /classes) is a small dashed note under the main button; otherwise (homepage, under the class cards) it is a slim
// ticket strip: price stub, dashed tear line, offer and a link-style button.
export function TrialPassBand({ compact = false }: { compact?: boolean }) {
  const href = `/contact?class=${TRIAL_PASS.slug}`;

  if (compact) {
    return (
      <div className="rounded-[6px] border border-dashed border-gold/40 bg-gold/[0.05] px-4 py-3.5">
        <p className="text-sm font-semibold leading-snug text-zinc-50">
          New here? Your first month is <span className="text-gold">{TRIAL_PASS.price}</span>.
        </p>
        <p className="mt-0.5 text-sm leading-relaxed text-zinc-400">Train as often as you like, one session a day, for Semi-Private Personal Training. New members only.</p>
        <Link href={href} className="group mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-gold transition-colors duration-150 hover:text-[var(--primary-hover)]">
          Ask about the first month
          <span aria-hidden className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3 rounded-[6px] border border-gold/25 bg-gold/[0.05] px-5 py-4 sm:flex-row sm:items-center sm:gap-6">
      <p className="flex items-baseline gap-2 sm:border-r sm:border-dashed sm:border-gold/35 sm:pr-6">
        <span className="text-headline text-[34px] leading-none text-gold">{TRIAL_PASS.price}</span>
        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-300">{TRIAL_PASS.label}</span>
      </p>
      <p className="flex-1 text-sm leading-relaxed text-zinc-300">
        <span className="font-semibold text-zinc-50">New here? Your first month is {TRIAL_PASS.price}.</span> Unlimited Semi-Private Personal Training, one session a day. New members only.
      </p>
      <Link
        href={href}
        className="group inline-flex h-11 shrink-0 items-center justify-center gap-1.5 self-start whitespace-nowrap rounded-[3px] border border-gold/50 px-4 text-sm font-semibold text-gold transition-colors duration-150 hover:bg-gold hover:text-[var(--gold-foreground)] sm:self-auto"
      >
        Ask about the first month
        <span aria-hidden className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
      </Link>
    </div>
  );
}
