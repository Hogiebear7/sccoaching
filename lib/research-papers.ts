// Research paper search for the member app's Resources area. Papers come from Europe PMC (a free, public index of PubMed records), so nothing here is
// copied from a paid service. If Europe PMC is down or slow, PubMed itself is asked instead (lib/pubmed.ts). We only ever read title, authors, journal, year and the abstract, and every result links back to the paper itself.

import { pubmedPapers, pubmedSearch } from "@/lib/pubmed";

const EUROPE_PMC = "https://www.ebi.ac.uk/europepmc/webservices/rest/search";
const REQUEST_TIMEOUT_MS = 5000;

export const MAX_QUERY_LENGTH = 200;
export const RESULTS_PER_PAGE = 10;

export class ResearchUnavailableError extends Error {
  constructor() {
    super("The research databases are having a service problem right now. This is not a fault in the app. Please try again later.");
  }
}

export interface PaperCard {
  /** "MED:<pubmed id>": the only kind of id accepted anywhere in this module. */
  id: string;
  title: string;
  authors: string;
  journal: string;
  year: string;
  openAccess: boolean;
  doi: string | null;
  /** The paper's own page on Europe PMC. */
  url: string;
}

export interface PaperDetail extends PaperCard {
  abstract: string | null;
}

const PAPER_ID_RE = /^MED:\d{1,9}$/;

export function isPaperId(value: unknown): value is string {
  return typeof value === "string" && PAPER_ID_RE.test(value);
}

/** Europe PMC first; PubMed when it cannot answer. Only when both fail does the member see the service message. */
async function withBackup<T>(primary: () => Promise<T>, backup: () => Promise<T>): Promise<T> {
  try {
    return await primary();
  } catch (err) {
    if (!(err instanceof ResearchUnavailableError)) throw err;
    try {
      return await backup();
    } catch (backupErr) {
      console.error("Research backup (PubMed) failed:", backupErr);
      throw err;
    }
  }
}

/** Cleans a typed search: control characters out, spaces collapsed, quotes and brackets that could change the query's meaning removed, length capped. */
export function cleanQuery(raw: string): string {
  return raw
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/["'()\[\]{}:\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_QUERY_LENGTH);
}

/** Abstracts come with light HTML (<h4>, <i>, <sup>) and entities. Plain text out, paragraphs kept. */
export function plainAbstract(html: string): string {
  return html
    .replace(/<\/(p|h\d|div|li)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function toCard(r: Record<string, unknown>): PaperCard | null {
  const pmid = str(r.pmid) || (str(r.source) === "MED" ? str(r.id) : "");
  if (!/^\d{1,9}$/.test(pmid)) return null;
  const title = plainAbstract(str(r.title)).replace(/\.$/, "");
  if (!title) return null;
  const doi = str(r.doi);
  return {
    id: `MED:${pmid}`,
    title,
    authors: str(r.authorString).replace(/\.$/, ""),
    journal: str(r.journalTitle) || str((r.journalInfo as { journal?: { title?: unknown } } | undefined)?.journal?.title),
    year: str(r.pubYear),
    openAccess: str(r.isOpenAccess).toUpperCase() === "Y",
    doi: doi || null,
    url: `https://europepmc.org/article/MED/${pmid}`,
  };
}

/** Reads a Europe PMC search response into paper cards, skipping anything that is not a PubMed record. */
export function parseSearchResponse(json: unknown): PaperCard[] {
  const list = (json as { resultList?: { result?: unknown } } | null)?.resultList?.result;
  if (!Array.isArray(list)) return [];
  const out: PaperCard[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const card = toCard(r as Record<string, unknown>);
    if (card && !seen.has(card.id)) {
      seen.add(card.id);
      out.push(card);
    }
  }
  return out;
}

export function parsePaperResponse(json: unknown): PaperDetail | null {
  const list = (json as { resultList?: { result?: unknown } } | null)?.resultList?.result;
  if (!Array.isArray(list) || list.length === 0 || !list[0] || typeof list[0] !== "object") return null;
  const first = list[0] as Record<string, unknown>;
  const card = toCard(first);
  if (!card) return null;
  const abstract = plainAbstract(str(first.abstractText));
  return { ...card, abstract: abstract || null };
}

async function getJson(url: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), headers: { Accept: "application/json" } });
  } catch {
    throw new ResearchUnavailableError();
  }
  if (!res.ok) throw new ResearchUnavailableError();
  try {
    return await res.json();
  } catch {
    throw new ResearchUnavailableError();
  }
}

export function searchUrl(query: string, page: number): string {
  const q = `(${query}) AND (SRC:MED) AND (HAS_ABSTRACT:y)`;
  const params = new URLSearchParams({ query: q, format: "json", resultType: "lite", pageSize: String(RESULTS_PER_PAGE), page: String(Math.max(1, Math.min(page, 20))), sort: "RELEVANCE" });
  return `${EUROPE_PMC}?${params.toString()}`;
}

export function paperUrl(id: string): string {
  const pmid = id.slice("MED:".length);
  const params = new URLSearchParams({ query: `EXT_ID:${pmid} AND SRC:MED`, format: "json", resultType: "core", pageSize: "1" });
  return `${EUROPE_PMC}?${params.toString()}`;
}

export async function searchPapers(rawQuery: string, page = 1): Promise<PaperCard[]> {
  const query = cleanQuery(rawQuery);
  if (query.length < 3) return [];
  const safePage = Math.max(1, Math.min(page, 20));
  return withBackup(
    async () => parseSearchResponse(await getJson(searchUrl(query, safePage))),
    async () =>
      (await pubmedSearch(query, safePage, RESULTS_PER_PAGE)).map((p) => ({ id: p.id, title: p.title, authors: p.authors, journal: p.journal, year: p.year, openAccess: p.openAccess, doi: p.doi, url: p.url })),
  );
}

export async function fetchPaper(id: string): Promise<PaperDetail | null> {
  if (!isPaperId(id)) return null;
  return withBackup(
    async () => parsePaperResponse(await getJson(paperUrl(id))),
    async () => (await pubmedPapers([id.slice("MED:".length)]))[0] ?? null,
  );
}

// ── Overview: the top few papers on a topic, with their abstracts ───────────
export const OVERVIEW_MAX_PAPERS = 6;
export const OVERVIEW_MIN_PAPERS = 2;

export function overviewUrl(query: string, reviewsOnly: boolean): string {
  const filter = reviewsOnly ? ' AND (PUB_TYPE:"Review" OR PUB_TYPE:"Meta-Analysis" OR PUB_TYPE:"Systematic Review")' : "";
  const q = `(${query}) AND (SRC:MED) AND (HAS_ABSTRACT:y)${filter}`;
  const params = new URLSearchParams({ query: q, format: "json", resultType: "core", pageSize: String(OVERVIEW_MAX_PAPERS), page: "1", sort: "RELEVANCE" });
  return `${EUROPE_PMC}?${params.toString()}`;
}

export type OverviewPaper = PaperCard & { abstract: string };

export function parseOverviewResponse(json: unknown): OverviewPaper[] {
  const list = (json as { resultList?: { result?: unknown } } | null)?.resultList?.result;
  if (!Array.isArray(list)) return [];
  const out: OverviewPaper[] = [];
  const seen = new Set<string>();
  for (const r of list) {
    if (!r || typeof r !== "object") continue;
    const rec = r as Record<string, unknown>;
    const card = toCard(rec);
    const abstract = plainAbstract(str(rec.abstractText));
    if (card && abstract && !seen.has(card.id)) {
      seen.add(card.id);
      out.push({ ...card, abstract });
    }
  }
  return out;
}

/** Reviews and meta-analyses first (they already weigh many studies); topped up with the best-matching other papers if there are too few. */
export async function fetchOverviewPapers(rawQuery: string): Promise<OverviewPaper[]> {
  const query = cleanQuery(rawQuery);
  if (query.length < 3) return [];
  return withBackup(
    () => reviewsFirst(async (reviewsOnly) => parseOverviewResponse(await getJson(overviewUrl(query, reviewsOnly)))),
    () => reviewsFirst(async (reviewsOnly) => (await pubmedSearch(query, 1, OVERVIEW_MAX_PAPERS, reviewsOnly)).filter((p): p is OverviewPaper => !!p.abstract)),
  );
}

async function reviewsFirst(find: (reviewsOnly: boolean) => Promise<OverviewPaper[]>): Promise<OverviewPaper[]> {
  const reviews = await find(true);
  if (reviews.length >= OVERVIEW_MAX_PAPERS) return reviews.slice(0, OVERVIEW_MAX_PAPERS);
  const others = await find(false);
  const have = new Set(reviews.map((p) => p.id));
  return [...reviews, ...others.filter((p) => !have.has(p.id))].slice(0, OVERVIEW_MAX_PAPERS);
}
