import type { Metadata } from "next";
import Link from "next/link";

import { BusinessFeatureGrid, type BusinessFeature } from "@/components/marketing/BusinessFeatureGrid";
import { BrochureShelf } from "@/components/marketing/BrochureShelf";
import { BusinessScreens } from "@/components/marketing/BusinessScreens";
import { BUTTON_PRIMARY, BUTTON_SECONDARY, CtaBand, H2, MarketingPage, PageIntro, SECTION, SectionLabel } from "@/components/marketing/MarketingPage";
import { BRAND_NAME } from "@/lib/content";

export const metadata: Metadata = {
  title: `The app for your business — ${BRAND_NAME}`,
  alternates: { canonical: "/for-business" },
  description:
    "Run your gym or coaching business on the S&C platform: classes and booking, memberships and payments, member reports, a community, an AI coach for every member and weekly and monthly business reports, all in one place.",
};

// What a gym gets. Everything here exists in the staff area today (see the staff navigation and the Gym guide); nothing is promised that is not built.
const FEATURES: readonly BusinessFeature[] = [
  {
    title: "Classes and booking",
    icon: "calendar",
    wide: true,
    tags: ["Repeating series", "Check in your way"],
    body: "Create classes and repeating series, set how many can come, and let members book in the app. Check people in however you like: members scan a QR code at the door, a live code on a screen, or you tick them in by hand.",
  },
  {
    title: "Know who is coming",
    icon: "users",
    body: "Before every class, see who is booked and the key things to know about each member, so coaches walk in prepared instead of finding out mid-session.",
  },
  {
    title: "Member reports",
    icon: "chart",
    body: "See who is turning up and who has gone quiet, member by member, so you can send a friendly message before they drift away.",
  },
  {
    title: "Weekly and monthly briefings",
    icon: "report",
    body: "A plain-English report on how your business is doing, with a short list of what to look at next. Trends over time are one tap away, and everything exports to a spreadsheet.",
  },
  {
    title: "A community for your members",
    icon: "message",
    body: "Your members get their own gym community with posts, groups and leaderboards, with reporting and moderation tools so you stay in charge of what is said.",
  },
  {
    title: "An AI coach for every member",
    icon: "sparkles",
    wide: true,
    tags: ["Nutrition Coach", "Ask the app", "Adaptive targets", "Full programmes"],
    body: "The Nutrition Coach, Ask the app, adaptive targets and full programmes, built into the app your members already use. You watch the monthly allowance, you are told before it runs out, and you can top it up whenever you need more.",
  },
  {
    title: "Memberships and pricing",
    icon: "tag",
    body: "Add a package and its price in one form: monthly plans, class packs, one-off trial passes. Copy a package to make the next one in seconds, and preview what members will see.",
  },
  {
    title: "Payments that go straight to you",
    icon: "card",
    wide: true,
    tags: ["Card payments by Stripe", "Renews by itself", "Your own account"],
    body: "Press Connect Stripe once and follow Stripe's own sign-up. Members then pay by card in the app or on the website and get their membership or passes by themselves, and monthly or yearly memberships renew until they cancel. The money goes straight into your own Stripe account and Stripe's fees come out of it. The platform never receives it or holds it. Cash and bank transfers can still be recorded by hand.",
  },
  {
    title: "Connect the tools you already use",
    icon: "plug",
    body: "Send new members to your mailing list, log every booking in a spreadsheet, or alert your team when a class is cancelled. It works with Zapier, Make and n8n, with no code.",
  },
  {
    title: "Found by members near you",
    icon: "target",
    body: "Members find your gym on the map in the app, or type your own gym code (like 1a2b-3c4d) to find you straight away. Put the code on your posters and social media. You choose whether your email, your phone number or either one is shown.",
  },
  {
    title: "Your branding",
    icon: "palette",
    body: "Your gym's logo and name appear in the app and on your member pages, so it feels like your gym, not someone else's.",
  },
  {
    title: "Fast to get going",
    icon: "bolt",
    body: "A setup checklist walks you through it, and every step is a button that takes you straight there. Invite your whole membership at once by pasting a list or uploading a file. A built-in guide answers how to run each part.",
  },
  {
    title: "Your data stays yours",
    icon: "shield",
    body: "Each gym's members, classes, class types and records are kept separate from every other gym. Everyone shares one exercise library, and you change only the exercises you add. Nothing is ever deleted if a payment is late, and everything comes straight back when it is paid.",
  },
];

// The money-back window depends on the gym's size (refundWindowDays in lib/tenant-live.ts).
const REFUND_FOOTNOTE = "*14 days for gyms with up to 150 members, 7 days for 151 to 300, and 3 days for more than 300.";

const STEPS = [
  { title: "Create your gym", body: "Fill in a short form on this website. It takes a few minutes." },
  { title: "Set it up", body: "Add your logo, your details and address, your classes and your prices. The checklist shows what is left." },
  { title: "Invite your members", body: "Paste a list of emails or upload a file. They download the app and join your gym." },
  { title: "Run it day to day", body: "Bookings, check-ins, payments, reports and the community, all in one place." },
] as const;

const WHY = [
  { title: "One app, not five", body: "Booking, training, nutrition, recovery and community in one place, instead of separate tools that do not talk to each other." },
  { title: "Coaching built in", body: "Your members get a real coaching app, not just a booking calendar. That is what keeps them training with you." },
  { title: "No developer needed", body: "No custom build and no technical set-up. If you can use a phone, you can run it." },
  { title: "Priced for your size", body: "A simple monthly or yearly price based on how many members you have, with a 14-day money-back guarantee*. Grow into the next size and you pay only the difference, with your renewal date unchanged." },
] as const;

// /for-business — the pitch for gyms and coaches who want to run their own business on the platform.
export default function ForBusinessPage() {
  return (
    <MarketingPage>
      <PageIntro
        label="For gyms and businesses"
        title="The app for your business."
        intro="Give your members a coaching app that shows your gym's name and logo, and run your classes, bookings, payments and reports from one place."
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <Link href="/gym-signup" className={BUTTON_PRIMARY}>
            Set up your gym
            <span aria-hidden className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
          </Link>
          <Link href="/contact" className={BUTTON_SECONDARY}>
            Ask us a question
          </Link>
        </div>
      </PageIntro>

      <section className="relative border-t border-white/[0.06] bg-[var(--surface-1)]">
        <div className={SECTION}>
          <SectionLabel>Why gyms choose it</SectionLabel>
          <h2 className={`mt-4 max-w-3xl ${H2} text-zinc-50`}>Less admin. Better coaching. Members who stay.</h2>
          <ul className="mt-12 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
            {WHY.map((w) => (
              <li key={w.title} className="border-t-2 border-primary pt-4">
                <p className="text-base font-semibold text-zinc-50">{w.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-zinc-400">{w.body}</p>
              </li>
            ))}
          </ul>
          <p className="mt-8 text-sm text-zinc-400">{REFUND_FOOTNOTE}</p>
        </div>
      </section>

      <section className="relative border-t border-white/[0.06]">
        <div className={SECTION}>
          <SectionLabel>See it working</SectionLabel>
          <h2 className={`mt-4 max-w-3xl ${H2} text-zinc-50`}>What you see, and what it does for you.</h2>
          <BusinessScreens />
        </div>
      </section>

      <section id="everything" className="relative scroll-mt-16 lg:scroll-mt-[72px] border-t border-white/[0.06]">
        <div className={SECTION}>
          <SectionLabel>Everything you need</SectionLabel>
          <h2 className={`mt-4 max-w-3xl ${H2} text-zinc-50`}>Run the whole gym from one place.</h2>
          <p className="mt-6 max-w-2xl text-lg leading-relaxed text-zinc-300">Every part below is built and working today.</p>
          <BusinessFeatureGrid features={FEATURES} />
        </div>
      </section>

      <section className="relative border-t border-white/[0.06] bg-[var(--surface-1)]">
        <div className={SECTION}>
          <SectionLabel>How it works</SectionLabel>
          <h2 className={`mt-4 max-w-3xl ${H2} text-zinc-50`}>Up and running in an afternoon.</h2>
          <ol className="mt-12 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s) => (
              <li key={s.title} className="border-t-2 border-primary pt-4">
                <p className="text-headline text-[26px] text-zinc-50">{s.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-zinc-400">{s.body}</p>
              </li>
            ))}
          </ol>
          <p className="mt-12 max-w-[60ch] text-base leading-relaxed text-zinc-300">
            Pricing depends on how many members you have, and you can pay monthly or yearly. If it is not right for you, ask within 14 days of your first payment and you get your money back*.
          </p>
          <p className="mt-3 text-sm text-zinc-400">{REFUND_FOOTNOTE}</p>
        </div>
      </section>

      <BrochureShelf
        keys={["gym-owners", "workplace-gyms"]}
        label="Brochures"
        title="Take the details with you."
        intro="Short brochures you can read, download and share with your team: one for gyms and coaches, one for workplace and corporate gyms."
      />

      <CtaBand
        title="Ready to run your gym on the app?"
        body="Create your gym in a few minutes, or get in touch first and we will talk it through."
        primary={{ label: "Set up your gym", href: "/gym-signup" }}
        secondary={{ label: "Talk to us first", href: "/contact" }}
      />
    </MarketingPage>
  );
}
