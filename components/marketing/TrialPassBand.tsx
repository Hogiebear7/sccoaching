import Link from "next/link";

import { TRIAL_PASS } from "@/lib/marketing-classes";

// The 3-class trial pass for Semi-Private Personal Training, drawn like a ticket: a big price stub, a dashed tear line, then the offer and its button.
// `compact` stacks it for narrow columns (the Semi-Private section on /classes); otherwise it runs across the page (homepage, under the class cards).
export function TrialPassBand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="relative overflow-hidden rounded-[6px] border border-gold/35 bg-gradient-to-r from-gold/[0.14] via-gold/[0.05] to-transparent">
      <div className={`flex flex-col ${compact ? "" : "sm:flex-row sm:items-stretch"}`}>
        <div
          className={`flex items-center gap-4 px-6 py-5 ${
            compact ? "border-b border-dashed border-gold/40" : "border-b border-dashed border-gold/40 sm:border-b-0 sm:border-r sm:pr-9"
          }`}
        >
          <p className="text-headline text-[56px] leading-none text-gold">{TRIAL_PASS.price}</p>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-zinc-200">
            {TRIAL_PASS.classes}-class
            <br />
            trial pass
          </p>
        </div>
        <div className={`flex flex-1 flex-col gap-4 px-6 py-5 ${compact ? "" : "sm:flex-row sm:items-center sm:justify-between sm:gap-8"}`}>
          <div>
            <p className="text-lg font-semibold leading-snug text-zinc-50">
              Not sure yet? Try {TRIAL_PASS.classes} classes for {TRIAL_PASS.price}.
            </p>
            <p className="mt-1 text-sm leading-relaxed text-zinc-300">
              For Semi-Private Personal Training. Come along, meet the coaches and see if it suits you before you sign up.
            </p>
          </div>
          <Link
            href={`/contact?class=${TRIAL_PASS.slug}`}
            className="group inline-flex h-11 shrink-0 items-center justify-center gap-2 self-start whitespace-nowrap rounded-[3px] bg-primary px-5 text-sm font-semibold text-primary-foreground transition-[background-color,transform] duration-150 hover:bg-[var(--primary-hover)] active:translate-y-px sm:self-auto"
          >
            Ask about the trial pass
            <span aria-hidden className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
