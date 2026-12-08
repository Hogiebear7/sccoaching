import Image from "next/image";

import { BUTTON_PRIMARY, H2, SECTION, SectionLabel } from "@/components/marketing/MarketingPage";
import { ScrollReveal } from "@/components/ui/ScrollReveal";
import { BROCHURES, type BrochureKey } from "@/lib/brochures";

// A row of brochure covers with "Open the PDF" buttons, for the pages where a visitor would want them.
export function BrochureShelf({ keys, label, title, intro }: { keys: readonly BrochureKey[]; label: string; title: string; intro: string }) {
  const items = BROCHURES.filter((b) => keys.includes(b.key));
  return (
    <section className="relative border-t border-white/[0.06] bg-[var(--surface-1)]">
      <div className={SECTION}>
        <SectionLabel>{label}</SectionLabel>
        <h2 className={`mt-4 max-w-3xl ${H2} text-zinc-50`}>{title}</h2>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-zinc-300">{intro}</p>
        <ScrollReveal>
          <div className={`mt-12 grid gap-8 ${items.length > 1 ? "md:grid-cols-2" : "max-w-2xl"}`}>
            {items.map((b) => (
              <article key={b.key} className="flex flex-col sm:flex-row sm:items-stretch sm:gap-6">
                <a href={b.pdf} target="_blank" rel="noopener noreferrer" aria-label={`Open the ${b.label} brochure (PDF)`} className="block w-full shrink-0 self-start overflow-hidden rounded-lg border border-white/[0.08] transition-transform duration-150 hover:-translate-y-0.5 sm:w-44">
                  <Image src={b.cover} alt={`Cover of the ${b.label} brochure`} width={560} height={803} className="h-auto w-full" />
                </a>
                <div className="mt-5 flex flex-col sm:mt-0">
                  <h3 className="text-headline text-[26px] text-zinc-50">{b.title}</h3>
                  <p className="mt-3 text-base leading-relaxed text-zinc-300">{b.body}</p>
                  <div className="mt-5 sm:mt-auto sm:pt-5">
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
  );
}
