// The backup source for research search, used only when Europe PMC cannot be reached: PubMed itself (US National Library of Medicine, E-utilities).
// Same records, same "MED:<pubmed id>" ids. A paper counts as free to read when PubMed lists a PubMed Central copy of it.
import type { PaperDetail } from "@/lib/research-papers";

const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const TIMEOUT_MS = 8000;

async function get(url: string): Promise<Response> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`PubMed answered ${res.status}`);
  return res;
}

export function pubmedSearchUrl(query: string, page: number, size: number, reviewsOnly = false): string {
  const filter = reviewsOnly ? " AND (review[pt] OR meta-analysis[pt] OR systematic review[pt])" : "";
  const params = new URLSearchParams({ db: "pubmed", term: `(${query}) AND hasabstract${filter}`, retmode: "json", retmax: String(size), retstart: String((page - 1) * size), sort: "relevance" });
  return `${EUTILS}/esearch.fcgi?${params.toString()}`;
}

export function pubmedFetchUrl(pmids: string[]): string {
  return `${EUTILS}/efetch.fcgi?${new URLSearchParams({ db: "pubmed", id: pmids.join(","), retmode: "xml" }).toString()}`;
}

function text(xml: string): string {
  return xml
    .replace(/<[^>]*>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const first = (xml: string, tag: string): string => new RegExp(`<${tag}(?: [^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml)?.[1] ?? "";

/** Reads a PubMed efetch response into papers, in the order PubMed sent them. */
export function parsePubmedXml(xml: string): PaperDetail[] {
  const out: PaperDetail[] = [];
  for (const match of xml.matchAll(/<PubmedArticle>([\s\S]*?)<\/PubmedArticle>/g)) {
    // The reference list holds the ids of OTHER papers, so it goes before any id is read.
    const a = match[1].replace(/<ReferenceList>[\s\S]*<\/ReferenceList>/, "");
    const pmid = text(first(a, "PMID"));
    const title = text(first(a, "ArticleTitle")).replace(/\.$/, "");
    if (!/^\d{1,9}$/.test(pmid) || !title) continue;

    const authors = [...first(a, "AuthorList").matchAll(/<Author(?: [^>]*)?>([\s\S]*?)<\/Author>/g)]
      .map((m) => [text(first(m[1], "LastName")), text(first(m[1], "Initials"))].filter(Boolean).join(" ") || text(first(m[1], "CollectiveName")))
      .filter(Boolean)
      .join(", ");
    const journal = first(a, "Journal");
    const date = first(journal, "PubDate");
    const year = text(first(date, "Year")) || /\d{4}/.exec(text(first(date, "MedlineDate")))?.[0] || "";
    const abstract = [...first(a, "Abstract").matchAll(/<AbstractText([^>]*)>([\s\S]*?)<\/AbstractText>/g)]
      .map((m) => {
        const label = /Label="([^"]*)"/.exec(m[1])?.[1];
        return (label ? `${text(label)}: ` : "") + text(m[2]);
      })
      .join("\n");
    const pmc = /<ArticleId IdType="pmc">\s*(PMC\d+)\s*<\/ArticleId>/.exec(a)?.[1];
    const doi = text(/<ArticleId IdType="doi">([\s\S]*?)<\/ArticleId>/.exec(a)?.[1] ?? "");

    out.push({
      id: `MED:${pmid}`,
      title,
      authors,
      journal: text(first(journal, "Title")),
      year,
      openAccess: !!pmc,
      doi: doi || null,
      url: pmc ? `https://pmc.ncbi.nlm.nih.gov/articles/${pmc}/` : `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
      abstract: abstract || null,
    });
  }
  return out;
}

export async function pubmedPapers(pmids: string[]): Promise<PaperDetail[]> {
  if (pmids.length === 0) return [];
  return parsePubmedXml(await (await get(pubmedFetchUrl(pmids))).text());
}

export async function pubmedSearch(query: string, page: number, size: number, reviewsOnly = false): Promise<PaperDetail[]> {
  const json = (await (await get(pubmedSearchUrl(query, page, size, reviewsOnly))).json()) as { esearchresult?: { idlist?: unknown } };
  const ids = json.esearchresult?.idlist;
  if (!Array.isArray(ids)) throw new Error("PubMed sent no result list");
  return pubmedPapers(ids.filter((id): id is string => typeof id === "string" && /^\d{1,9}$/.test(id)));
}
