"use client";

import { useState } from "react";

type Guide = { id: string; title: string; topic: string; summary: string };

interface Paper {
  id: string;
  title: string;
  authors: string;
  journal: string;
  year: string;
  openAccess: boolean;
  url: string;
}

const EXAMPLES = ["benefits of creatine", "protein intake and muscle growth", "sleep and recovery in athletes", "stretching and injury risk"];

export function ResourcesView({ guides, locked }: { guides: Guide[]; locked: boolean }) {
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState<string | null>(null);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(q: string) {
    const text = q.trim();
    if (text.length < 3) return;
    setBusy(true);
    setError(null);
    setSearched(text);
    try {
      const res = await fetch(`/api/mobile/resources/search?q=${encodeURIComponent(text)}`, { cache: "no-store" });
      const json = (await res.json()) as { success: boolean; message?: string; data?: { papers: Paper[] } };
      if (!res.ok || !json.success) throw new Error(json.message ?? "The research search is not available right now. Try again in a minute.");
      setPapers(json.data?.papers ?? []);
    } catch (e) {
      setPapers([]);
      setError(e instanceof Error ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-12">
      {guides.length > 0 ? (
        <section aria-labelledby="guides-heading" className="space-y-4">
          <div>
            <h2 id="guides-heading" className="text-headline text-[30px] text-zinc-50">S&amp;C guides</h2>
            <p className="mt-1 text-sm text-zinc-400">{locked ? "Included with a gym membership or the App Subscription." : "Open one to read it. For members only, so please do not share them."}</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {guides.map((g) =>
              locked ? (
                <div key={g.id} className="panel block p-5 opacity-70" aria-label={`${g.title}. Locked.`}>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">{g.topic}</p>
                  <p className="mt-1.5 text-lg font-semibold leading-snug text-zinc-50">{g.title}</p>
                  <p className="mt-1 text-sm text-zinc-400">{g.summary}</p>
                  <p className="mt-3 text-xs font-semibold text-zinc-300">Not included in your current plan</p>
                </div>
              ) : (
                <a key={g.id} href={`/api/guides/${g.id}`} target="_blank" rel="noopener noreferrer" className="panel hover-lift block p-5">
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gold">{g.topic}</p>
                  <p className="mt-1.5 text-lg font-semibold leading-snug text-zinc-50">{g.title}</p>
                  <p className="mt-1 text-sm text-zinc-400">{g.summary}</p>
                  <p className="mt-3 text-xs font-semibold text-zinc-300">Read the guide (PDF) &rarr;</p>
                </a>
              ),
            )}
          </div>
        </section>
      ) : null}

      <section aria-labelledby="research-heading" className="space-y-4">
        <div>
          <h2 id="research-heading" className="text-headline text-[30px] text-zinc-50">Research papers</h2>
          <p className="mt-1 text-sm text-zinc-400">Results come from PubMed, a free public library of scientific papers.</p>
        </div>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(query);
          }}
        >
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="e.g. benefits of creatine" aria-label="Search research papers" maxLength={200} className="input-field max-w-md" />
          <button type="submit" disabled={busy || query.trim().length < 3} className="btn-primary min-h-11 px-5 disabled:opacity-50">
            {busy ? "Searching…" : "Search papers"}
          </button>
        </form>

        {searched === null ? (
          <div className="flex flex-wrap gap-2" aria-label="Example searches">
            {EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => {
                  setQuery(ex);
                  void run(ex);
                }}
                className="min-h-11 rounded-[3px] border border-white/[0.14] px-3.5 text-sm text-zinc-300 transition-colors hover:border-white/30"
              >
                {ex}
              </button>
            ))}
          </div>
        ) : null}

        {error ? <p role="alert" className="text-sm text-red-400">{error}</p> : null}
        {searched !== null && !busy && !error && papers.length === 0 ? <p className="empty-state">No papers found for &ldquo;{searched}&rdquo;. Try fewer or different words.</p> : null}

        <ul className="space-y-3">
          {papers.map((p) => (
            <li key={p.id}>
              <a href={p.url} target="_blank" rel="noopener noreferrer" className="panel hover-lift block p-4">
                <p className="font-semibold leading-snug text-zinc-50">{p.title}</p>
                <p className="mt-1 text-sm text-zinc-400">{[p.authors, [p.journal, p.year].filter(Boolean).join(" ")].filter(Boolean).join(" · ")}</p>
                {p.openAccess ? <p className="mt-1 text-xs font-semibold text-emerald-400">Free to read in full</p> : null}
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
