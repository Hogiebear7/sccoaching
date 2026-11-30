"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";

import { appStoreListingUrl, playStoreListingUrl, storeListingsLive } from "@/lib/app-links";

// Images are served with a one-year browser cache, so a new set always goes in a new folder (here 2026-11/): reusing a filename would leave
// returning visitors on the old pictures.
// The pictures are SAMPLE screens of the member app, drawn with the app's real design values and filled with made-up data (no real member, booking or
// number appears); the source is scripts/app-screens/screens.html and render.mjs writes them. There are two sets, dark and light, and the visitor picks
// which one to see with the switch above them (it opens on light, the owner's preferred look, with a note for anyone who prefers dark). The page says "sample data" under the pictures.
// Seven screens: 4 + 3 on a wide screen, 3 + 3 + 1 at tablet width. On a phone they are one swipeable row, one large screen at a time with the next
// peeking in, because two per row left the text inside them too small to read (owner request, 2026-11-12). Redrawn 2026-11-30 in the current look.
const APP_SCREENS: { file: string; alt: string; label: string; description: string }[] = [
  {
    file: "home",
    alt: "App home screen showing this week's readiness, today's score, the next class and recovery",
    label: "Home",
    description: "Your day at a glance: readiness, your next class and recovery in one place.",
  },
  {
    file: "schedule",
    alt: "App schedule screen showing the gym's classes with spaces to book",
    label: "Schedule",
    description: "Book classes in seconds: see what's on at the gym and grab your spot.",
  },
  {
    file: "train",
    alt: "App training screen showing logged sessions and lifts over time",
    label: "Train",
    description: "Every set, every PB: log your sessions and watch your lifts climb week by week.",
  },
  {
    file: "nutrition",
    alt: "App nutrition screen showing today's calories and macros against the target",
    label: "Nutrition",
    description: "Calories that fit your training: a daily target that learns your real burn from your logs.",
  },
  {
    file: "recovery",
    alt: "App recovery screen showing a readiness score and a daily check-in",
    label: "Recovery",
    description: "Train when you're ready: quick daily check-ins turn into a readiness score.",
  },
  {
    file: "community",
    alt: "App community screen showing members' shared sessions and personal bests",
    label: "Community",
    description: "Train together: share sessions, celebrate PBs and climb the leaderboard.",
  },
  {
    file: "cycle",
    alt: "App cycle tracking screen showing the current phase with training and recovery guidance",
    label: "Cycle",
    description: "Guidance for your cycle: phase-aware training and recovery tips, private to you.",
  },
];

type AppScreen = (typeof APP_SCREENS)[number];
type AppTheme = "dark" | "light";

const screenSrc = (screen: AppScreen, theme: AppTheme) => `/marketing/app/2026-11/${theme}/${screen.file}.jpg`;

// On a phone the homepage shows just these two (to keep the page short); wider screens show every screen. The full feature list is on /the-app.
const HOME_PREVIEW = ["Home", "Nutrition"];

// Plain rounded-rect device frame rather than a fake notch/camera cutout —
// the screenshots themselves already read clearly as a phone UI, so a
// heavier mockup would add visual noise without adding believability.
// Hovering (or focusing, for keyboard/touch users) fades in the
// description over the screenshot; clicking opens it full-size.
function PhoneFrame({ screen, theme, onOpen, compact = false }: { screen: AppScreen; theme: AppTheme; onOpen: () => void; compact?: boolean }) {
  return (
    // Under sm: each screen takes most of the row's width so the next one
    // peeks in, which is what shows the row can be swiped. A fixed 220px at
    // sm: and up, matching the row widths set in AppScreensGrid (3 per row at
    // tablet width, 4 from lg:).
    <div className={compact ? "w-full sm:w-[220px] sm:max-w-[220px] sm:flex-none" : "w-[72%] max-w-[280px] flex-none snap-center sm:w-[220px] sm:max-w-[220px]"}>
      <button
        type="button"
        onClick={onOpen}
        className="group relative block w-full overflow-hidden rounded-[22px] border border-white/[0.12] bg-black text-left shadow-[0_24px_60px_-20px_rgba(0,0,0,0.65)] transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        aria-label={`Open a larger view of the ${screen.label} screen`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- real static screenshots, not a next/image-worthy asset */}
        <img src={screenSrc(screen, theme)} alt={screen.alt} width={862} height={1874} className="block h-auto w-full" loading="lazy" />
        <div className="absolute inset-0 flex items-end bg-gradient-to-t from-black/90 via-black/40 to-transparent p-4 opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
          <p className="text-xs leading-relaxed text-zinc-100">{screen.description}</p>
        </div>
      </button>
      <p className="mt-3 text-center text-xs font-medium uppercase tracking-wide text-zinc-500">{screen.label}</p>
      {/* A phone has no hover, so the description that fades in over the screenshot on a wide screen is written out here instead. */}
      {compact ? null : <p className="mt-1 text-center text-sm leading-relaxed text-zinc-400 sm:hidden">{screen.description}</p>}
    </div>
  );
}

// Full-size view of whichever screen was clicked — mirrors the app's
// existing modal convention (fixed inset-0 backdrop + click-outside-to-
// close, see components/member/ExerciseSearchModal.tsx) rather than
// inventing a new one.
// Closing fades out for this long before the lightbox unmounts.
const LIGHTBOX_EXIT_MS = 150;

function ScreenLightbox({ screen, theme, onClose }: { screen: AppScreen; theme: AppTheme; onClose: () => void }) {
  const [closing, setClosing] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Every close path (Escape, backdrop, close button) plays the short exit
  // first; reduced-motion visitors close immediately.
  const requestClose = useCallback(() => {
    if (closeTimer.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      onClose();
      return;
    }
    setClosing(true);
    closeTimer.current = setTimeout(onClose, LIGHTBOX_EXIT_MS);
  }, [onClose]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") requestClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [requestClose]);

  useEffect(() => () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${screen.label} screen, enlarged`}
      className={`fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm ${
        closing ? "opacity-0 transition-opacity duration-150 ease-out" : "anim-lightbox-backdrop"
      }`}
      onClick={requestClose}
    >
      <div
        className={`max-h-full w-full max-w-sm overflow-y-auto ${
          closing ? "opacity-0 transition-opacity duration-150 ease-out" : "anim-lightbox-panel"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="overflow-hidden rounded-[28px] border border-white/[0.14] bg-black shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8)]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={screenSrc(screen, theme)} alt={screen.alt} width={862} height={1874} className="block h-auto w-full" />
        </div>
        <div className="mt-5 flex items-start justify-between gap-4">
          <div>
            <p className="text-base font-semibold text-zinc-50">{screen.label}</p>
            <p className="mt-1 text-base leading-relaxed text-zinc-300">{screen.description}</p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            className="shrink-0 rounded-full border border-white/[0.14] p-2 text-zinc-400 transition-colors hover:border-white/[0.3] hover:text-zinc-100"
            aria-label="Close"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden className="h-4 w-4">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}

function AppScreensGrid({ screens = APP_SCREENS, theme, compact = false }: { screens?: AppScreen[]; theme: AppTheme; compact?: boolean }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);

  return (
    <>
      {/* The row width decides how many screens sit side by side (each is 220px from sm:, gap-6 = 24px): 708px = 3 per row at tablet
          width, 952px = 4 per row from lg: (7 screens read as 4 + 3). Below sm: it is a single swipeable row that snaps to each screen
          and runs to the screen edges (-mx-6 cancels the section's px-6; px-6 puts the first and last screens back on the gutter). */}
      <div className={`${compact ? "grid grid-cols-2 gap-3 sm:flex" : "-mx-6 flex snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain px-6 pb-2 [scrollbar-width:none] sm:mx-auto sm:max-w-[708px] sm:snap-none sm:flex-wrap sm:justify-center sm:gap-6 sm:overflow-visible sm:px-0 sm:pb-0 lg:max-w-[952px] [&::-webkit-scrollbar]:hidden"} sm:mx-auto sm:max-w-[708px] sm:flex-wrap sm:justify-center sm:gap-6 lg:max-w-[952px]`}>
        {screens.map((screen, i) => (
          <div key={screen.label} className={compact && !HOME_PREVIEW.includes(screen.label) ? "max-sm:hidden" : undefined}>
            <PhoneFrame screen={screen} theme={theme} onOpen={() => setOpenIndex(i)} compact={compact} />
          </div>
        ))}
      </div>
      {openIndex !== null ? <ScreenLightbox screen={screens[openIndex]} theme={theme} onClose={() => setOpenIndex(null)} /> : null}
    </>
  );
}

// Dark / light choice for the pictures: a two-button switch, the chosen one pressed. Plain state (the pictures swap at once; nothing is remembered).
function ThemeSwitch({ theme, onChange }: { theme: AppTheme; onChange: (theme: AppTheme) => void }) {
  const option = (value: AppTheme, label: string, icon: ReactNode) => (
    <button
      type="button"
      aria-pressed={theme === value}
      onClick={() => onChange(value)}
      className={`inline-flex h-10 min-w-[104px] items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
        theme === value ? "bg-white text-[#0a1526]" : "text-zinc-300 hover:text-white"
      }`}
    >
      {icon}
      {label}
    </button>
  );
  return (
    <div role="group" aria-label="Show the app in dark or light mode" className="mx-auto mb-8 flex w-fit items-center gap-1 rounded-full border border-white/[0.16] bg-white/[0.04] p-1">
      {option(
        "dark",
        "Dark",
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="h-4 w-4">
          <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
        </svg>,
      )}
      {option(
        "light",
        "Light",
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="h-4 w-4">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>,
      )}
    </div>
  );
}

// Store badges: "Coming soon on" until a listing is public, then a link to it (lib/app-links.ts storeListingsLive, set at build time).
// While a listing is not live yet it shows a plain "coming soon" pill; once live it uses the official badge artwork.
function StoreBadge({ store }: { store: "apple" | "google" }) {
  const label = store === "apple" ? "App Store" : "Google Play";
  const live = storeListingsLive()[store === "apple" ? "appStore" : "googlePlay"];
  // Once a listing is public, use the store's own badge artwork (Apple's and Google's brand guidelines ask for the unmodified badges).
  if (live) {
    return (
      <a href={store === "apple" ? appStoreListingUrl() : playStoreListingUrl()} rel="noopener" className="inline-block transition-opacity duration-150 hover:opacity-85">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={store === "apple" ? "/marketing/badges/app-store-badge.svg" : "/marketing/badges/google-play-badge.png"}
          alt={store === "apple" ? "Download on the App Store" : "Get it on Google Play"}
          height={48}
          className="block h-12 w-auto"
        />
      </a>
    );
  }
  const Tag = live ? "a" : "span";
  return (
    <Tag
      {...(live ? { href: store === "apple" ? appStoreListingUrl() : playStoreListingUrl(), rel: "noopener" } : { "aria-disabled": true })}
      className={`inline-flex items-center gap-2.5 rounded-[3px] border px-4 py-2.5 ${
        live ? "border-white/[0.24] bg-white/[0.06] text-zinc-100 transition-colors duration-150 hover:border-primary/60" : "border-white/[0.14] bg-white/[0.03] text-zinc-400"
      }`}
    >
      {store === "apple" ? (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className="h-5 w-5 flex-shrink-0">
          <path d="M16.365 1.43c0 1.14-.415 2.043-1.246 2.708-.831.665-1.782.968-2.85.91-.083-1.09.34-2.06 1.223-2.71.883-.65 1.86-.976 2.873-.908ZM20.1 17.05c-.34.79-.75 1.53-1.23 2.24-.66.98-1.35 1.96-2.44 1.98-1.07.02-1.42-.63-2.64-.63-1.22 0-1.6.61-2.62.65-1.05.04-1.85-1.06-2.52-2.03-1.36-1.98-2.4-5.6-1-8.05.7-1.22 1.94-1.99 3.29-2.01 1.03-.02 2 .7 2.62.7.62 0 1.79-.86 3.02-.73.51.02 1.96.21 2.89 1.55-2.5 1.55-2.1 4.6.62 6.32Z" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className="h-5 w-5 flex-shrink-0">
          <path d="M4.5 2.5c-.3.3-.5.7-.5 1.2v16.6c0 .5.2.9.5 1.2l9.3-9.5-9.3-9.5Z" />
          <path d="M16.8 8.7l-3-1.8-3.5 3.6 3.5 3.6 3-1.8c.9-.5.9-1.9 0-2.5-.9-.5-.9-1.5 0-2Z" opacity=".55" />
        </svg>
      )}
      <span className="text-left leading-tight">
        <span className="block text-xs uppercase tracking-[0.08em] text-zinc-500">{live ? (store === "apple" ? "Download on the" : "Get it on") : "Coming soon on"}</span>
        <span className="block text-sm font-semibold text-zinc-200">{label}</span>
      </span>
    </Tag>
  );
}

// `children` renders between the screenshots and the launch line (the page
// puts the expandable full feature list there).
export function AppShowcase({ children, compact = false }: { children?: ReactNode; compact?: boolean }) {
  const screens = APP_SCREENS;
  const [theme, setTheme] = useState<AppTheme>("light");
  return (
    <div>
      <ThemeSwitch theme={theme} onChange={setTheme} />
      <p className="-mt-4 mb-8 text-center text-sm text-zinc-400">Not a fan of light mode? Choose Dark above. The app comes in both.</p>
      <AppScreensGrid screens={screens} theme={theme} compact={compact} />
      <p className="mt-6 text-center text-xs text-zinc-500">Screens show sample data.</p>

      {compact ? null : <>
      <div className="mt-10 flex flex-col items-start gap-4 border-t border-white/[0.08] pt-8 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-[60ch] text-base leading-relaxed text-zinc-300">
          Free to download, with workout, meal and check-in logging included. Unlock the whole coaching toolkit with the App Subscription: the
          Nutrition Coach, Ask the app, adaptive targets that move with your training, full programmes, and much, much more.{" "}
          <span className="font-semibold text-zinc-100">€12.99 a month or €119.99 a year</span>, with a 7-day free trial. No gym visit
          needed, and it&apos;s all included with a gym Membership.
        </p>
        <div className="flex flex-wrap gap-3">
          <StoreBadge store="apple" />
          <StoreBadge store="google" />
        </div>
      </div>
      </>}

      {children}
    </div>
  );
}
