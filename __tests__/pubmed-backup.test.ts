// The PubMed backup: used only when Europe PMC cannot answer.
import { afterEach, describe, expect, it, vi } from "vitest";

import { parsePubmedXml } from "@/lib/pubmed";
import { fetchOverviewPapers, fetchPaper, ResearchUnavailableError, searchPapers } from "@/lib/research-papers";

const article = (pmid: string, extra = "") => `<PubmedArticle><MedlineCitation><PMID Version="1">${pmid}</PMID><Article><Journal><JournalIssue><PubDate><Year>2022</Year></PubDate></JournalIssue><Title>Sports Med</Title></Journal>
<ArticleTitle>Creatine <i>and</i> strength.</ArticleTitle><Abstract><AbstractText Label="BACKGROUND">We tested creatine &amp; strength.</AbstractText><AbstractText Label="RESULTS">It went up.</AbstractText></Abstract>
<AuthorList><Author><LastName>Smith</LastName><Initials>A</Initials></Author><Author><LastName>Jones</LastName><Initials>B</Initials></Author></AuthorList></Article></MedlineCitation>
<PubmedData><ArticleIdList><ArticleId IdType="pubmed">${pmid}</ArticleId>${extra}</ArticleIdList><ReferenceList><Reference><ArticleIdList><ArticleId IdType="pmc">PMC999</ArticleId></ArticleIdList></Reference></ReferenceList></PubmedData></PubmedArticle>`;
const XML = `<PubmedArticleSet>${article("111", '<ArticleId IdType="pmc">PMC123</ArticleId>')}${article("222")}</PubmedArticleSet>`;

function stub(pubmedUp: boolean) {
  const spy = vi.fn(async (url: string) => {
    const u = String(url);
    if (u.includes("ebi.ac.uk")) return new Response("down", { status: 503 });
    if (!pubmedUp) return new Response("down", { status: 503 });
    return u.includes("esearch") ? new Response(JSON.stringify({ esearchresult: { idlist: ["111", "222"] } })) : new Response(XML);
  });
  vi.stubGlobal("fetch", spy);
  return spy;
}
afterEach(() => vi.unstubAllGlobals());

describe("PubMed backup", () => {
  it("reads a paper, and takes the free-copy marker from the paper's own ids, not its references", () => {
    const [free, paid] = parsePubmedXml(XML);
    expect(free).toMatchObject({ id: "MED:111", title: "Creatine and strength", authors: "Smith A, Jones B", journal: "Sports Med", year: "2022", openAccess: true, url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC123/" });
    expect(free.abstract).toBe("BACKGROUND: We tested creatine & strength.\nRESULTS: It went up.");
    expect(paid).toMatchObject({ openAccess: false, url: "https://pubmed.ncbi.nlm.nih.gov/222/" });
  });
  it("answers search, a paper and an overview when Europe PMC is down", async () => {
    stub(true);
    expect((await searchPapers("creatine")).map((p) => p.id)).toEqual(["MED:111", "MED:222"]);
    expect((await fetchPaper("MED:111"))?.abstract).toContain("It went up.");
    expect((await fetchOverviewPapers("creatine")).map((p) => p.id)).toEqual(["MED:111", "MED:222"]);
  });
  it("says it is a service problem, not the app, when both are down", async () => {
    stub(false);
    await expect(searchPapers("creatine")).rejects.toThrow(ResearchUnavailableError);
    await expect(searchPapers("creatine")).rejects.toThrow("not a fault in the app");
  });
});
