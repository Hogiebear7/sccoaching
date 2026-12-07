import type { Metadata } from "next";
import Image from "next/image";

import { BUTTON_PRIMARY, CtaBand, MarketingPage, PageIntro, SECTION, SectionLabel } from "@/components/marketing/MarketingPage";
import { ScrollReveal } from "@/components/ui/ScrollReveal";
import { BRAND_NAME } from "@/lib/content";

export const metadata: Metadata = {
  title: `Brochures — ${BRAND_NAME}`,
  alternates: { canonical: "/brochures" },
  description: "Download the S&C brochures: for gym owners and coaches, for workplace and corporate gyms, and for members using the app.",
};

const BROCHURES = [
  {
    key: "gym-owners",
    label: "For gym owners and coaches",
    title: "Your gym, your brand, one platform",
    body: "Classes, memberships, payments, reports and coaching in one place, with your gym's name on the app your members use.",
    pdf: "/brochures/sc-gym-owners-brochure.pdf",
    cover: "/brochures/sc-gym-owners-cover.jpg",
  },
  {
    key: "workplace-gyms",
    label: "For workplace and corporate gyms",
    title: "The staff gym that runs itself",
    body: "Sign-ups with the details your site needs, inductions before access, a spreadsheet for your security team, and treatments for all staff.",
    pdf: "/brochures/sc-workplace-gyms-brochure.pdf",
    cover: "/brochures/sc-workplace-gyms-cover.jpg",
  },
  {
    key: "members",
    label: "For members",
    title: "Training, food and recovery in your pocket",
    body: "What the app does for you: log workouts fast, track food, know when to push, share recipes and train with your community.",
    pdf: "/brochures/sc-members-brochure.pdf",
    cover: "/brochures/sc-members-cover.jpg",
  },
] as const;

// /brochures — the three downloadable brochures (PDFs in public/brochures).
export default function BrochuresPage() {
  return (
    <MarketingPage>
      <PageIntro
        label="Brochures"
        title="Take it with you."
        intro="Short, print-ready brochures you can read, download and share. Pick the one that fits you."
      />
      <section className="relative border-t border-white/[0.06] bg-[var(--surface-1)]">
        <div className={SECTION}>
          <ScrollReveal>
            <div className="grid gap-8 md:grid-cols-3">
              {BROCHURES.map((b) => (
                <article key={b.key} className="flex flex-col">
                  <a href={b.pdf} target="_blank" rel="noopener noreferrer" aria-label={`Open the ${b.label} brochure (PDF)`} className="block overflow-hidden rounded-lg border border-white/[0.08] transition-transform duration-150 hover:-translate-y-0.5">
                    <Image src={b.cover} alt={`Cover of the ${b.label} brochure`} width={560} height={803} className="h-auto w-full" />
                  </a>
                  <div className="mt-5">
                    <SectionLabel>{b.label}</SectionLabel>
                    <h2 className="mt-3 text-headline text-[30px] text-zinc-50">{b.title}</h2>
                    <p className="mt-3 text-base leading-relaxed text-zinc-300">{b.body}</p>
                    <div className="mt-5">
                      <a href={b.pdf} target="_blank" rel="noopener noreferrer" className={BUTTON_PRIMARY}>
                        Open the PDF
                        <span aria-hidden className="transition-transform duration-150 group-hover:translate-x-0.5">→</span>
                      </a>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          </ScrollReveal>
        </div>
      </section>
      <CtaBand
        title="Want to talk it through?"
        body="Tell us about your gym or your goals and we will help."
        primary={{ label: "Contact us", href: "/contact" }}
        secondary={{ label: "See the app", href: "/the-app" }}
      />
    </MarketingPage>
  );
}
