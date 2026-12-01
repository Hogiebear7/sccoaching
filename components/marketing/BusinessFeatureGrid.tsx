"use client";

import { type ReactNode, useState } from "react";

// The "Everything you need" grid on /for-business. Each feature gets a line icon in a gold badge, a white Teko title and plain body text; a few of the
// biggest features run two columns wide on desktop and carry short tags, so the grid has a rhythm instead of twelve identical boxes.
export type BusinessFeature = {
  title: string;
  body: string;
  icon: keyof typeof ICONS;
  /** Runs two columns wide from the lg breakpoint. */
  wide?: boolean;
  /** Short facts shown as small tags on wide cards. */
  tags?: readonly string[];
};

const ICONS = {
  calendar: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    </>
  ),
  chart: (
    <>
      <path d="M3 3v18h18" />
      <path d="m7 15 4-4 3 3 5-6" />
    </>
  ),
  report: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6M8 13h8M8 17h8" />
    </>
  ),
  message: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  sparkles: (
    <>
      <path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
      <path d="m19 15 .7 1.8 1.8.7-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7z" />
    </>
  ),
  tag: (
    <>
      <path d="M20.59 13.41 13.42 20.58a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
      <circle cx="7" cy="7" r="1" />
    </>
  ),
  card: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="2" />
      <path d="M2 10h20" />
    </>
  ),
  plug: <path d="M12 22v-5M9 8V2M15 8V2M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z" />,
  palette: (
    <>
      <path d="M12 3a9 9 0 1 0 0 18c1 0 1.5-.7 1.5-1.4 0-.4-.2-.7-.4-1-.3-.3-.4-.6-.4-1 0-.8.6-1.4 1.4-1.4H16a5 5 0 0 0 5-5c0-4.4-4-8-9-8z" />
      <circle cx="7.5" cy="11" r="1" />
      <circle cx="11" cy="7" r="1" />
      <circle cx="16" cy="8" r="1" />
    </>
  ),
  bolt: <path d="M13 2 3 14h9l-1 8 10-12h-9z" />,
  shield: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
  utensils: <path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7" />,
  target: (
    <>
      <circle cx="12" cy="12" r="10" />
      <circle cx="12" cy="12" r="6" />
      <circle cx="12" cy="12" r="2" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8h3l1.5-2h7L17 8h3v11H4V8z" />
      <circle cx="12" cy="13" r="2.8" />
    </>
  ),
  moon: <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9z" />,
  trophy: (
    <>
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16" />
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22M18 2H6v7a6 6 0 0 0 12 0V2z" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 6v6l4 2" />
    </>
  ),
} satisfies Record<string, ReactNode>;

function Icon({ name, className }: { name: BusinessFeature["icon"]; className: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={className}>
      {ICONS[name]}
    </svg>
  );
}

export function BusinessFeatureGrid({ features }: { features: readonly BusinessFeature[] }) {
  // On a phone the cards are tap-to-open rows and only one is open at a time; from sm: up every card shows in full and the button does nothing.
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ul className="mt-12 grid gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3 lg:gap-5">
      {features.map((f) => {
        const isOpen = open === f.title;
        const panelId = `feature-${f.icon}-${f.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
        return (
          <li
            key={f.title}
            className={`group relative flex flex-col overflow-hidden rounded-[6px] border border-white/[0.1] bg-gradient-to-b from-white/[0.06] to-white/[0.015] p-5 transition-[border-color,transform] duration-200 ease-out hover:border-gold/40 sm:p-6 sm:hover:-translate-y-0.5 lg:p-7 ${
              f.wide ? "lg:col-span-2" : ""
            }`}
          >
            {/* Oversized, faint copy of the icon: depth on the wide cards, a soft glow on the rest when hovered. */}
            <Icon
              name={f.icon}
              className={`pointer-events-none absolute -bottom-6 -right-4 hidden text-gold transition-opacity duration-300 sm:block ${
                f.wide ? "h-44 w-44 opacity-[0.07]" : "h-32 w-32 opacity-0 group-hover:opacity-[0.07]"
              }`}
            />
            <button
              type="button"
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => setOpen(isOpen ? null : f.title)}
              className="relative flex w-full items-center gap-4 text-left sm:pointer-events-none sm:block"
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[4px] bg-gold/[0.12] text-gold ring-1 ring-gold/30">
                <Icon name={f.icon} className="h-5 w-5" />
              </span>
              <h3 className={`min-w-0 flex-1 text-headline text-zinc-50 sm:mt-5 ${f.wide ? "text-[26px] sm:text-[34px]" : "text-[24px] sm:text-[28px]"}`}>{f.title}</h3>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`h-5 w-5 shrink-0 text-gold transition-transform duration-200 sm:hidden ${isOpen ? "rotate-180" : ""}`}>
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
            <div id={panelId} className={`${isOpen ? "block" : "hidden"} sm:block`}>
              <p className={`relative mt-3 text-base leading-relaxed text-zinc-300 sm:mt-2 ${f.wide ? "max-w-xl" : ""}`}>{f.body}</p>
              {f.wide && f.tags ? (
                <ul className="relative mt-5 flex flex-wrap gap-2">
                  {f.tags.map((t) => (
                    <li key={t} className="rounded-full border border-gold/30 bg-gold/[0.08] px-3 py-1 text-xs font-semibold tracking-wide text-gold">
                      {t}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
