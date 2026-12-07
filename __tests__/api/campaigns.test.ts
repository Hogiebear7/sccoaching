// Homepage campaigns: the built-in Christmas / New Year wording applies until staff first save; then the staff list rules. Platform operator only; dates validated; overlaps refused.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

let fx: IapFixture;
let operatorId: string;

async function post(route: string, userId: string, body: unknown) {
  const mod = (await import(`@/app/api/${route}/route`)) as { POST: (r: NextRequest) => Promise<Response> };
  return mod.POST(new NextRequest(`http://localhost/api/${route}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: fx.cookie(userId) }, body: JSON.stringify(body) }));
}
const easter = { name: "Easter 2027", eyebrow: "Easter special", headline: "16 sessions over 6 weeks for €160.", body: "", ctaLabel: "Join the Easter special", from: "2027-03-20", until: "2027-04-05", enabled: true };

beforeEach(async () => {
  fx = await createFixture();
  operatorId = fx.db.createUserWithRole("operator@example.test", "x", "platform_operator", null).id;
});
afterEach(() => fx.cleanup());

describe("homepage campaigns", () => {
  it("uses the built-in campaigns until staff first save, with Christmas to 26 Dec and nothing on 27 Dec", async () => {
    const { allCampaigns, currentCampaign } = await import("@/lib/campaigns");
    const list = allCampaigns();
    expect(list.map((c) => c.eyebrow)).toEqual(["Christmas special", "New Year special"]);
    expect(currentCampaign(list, new Date("2026-12-26T23:00:00Z"))?.eyebrow).toBe("Christmas special");
    expect(currentCampaign(list, new Date("2026-12-27T12:00:00Z"))).toBeNull();
    expect(currentCampaign(list, new Date("2026-12-28T00:00:00Z"))?.eyebrow).toBe("New Year special");
  });

  it("adds a campaign (keeping the built-in ones), shows it on its dates and not before or after", async () => {
    const res = await post("staff/campaigns", operatorId, easter);
    expect(res.status).toBe(200);
    const { allCampaigns, currentCampaign } = await import("@/lib/campaigns");
    const list = allCampaigns();
    expect(list.map((c) => c.name)).toEqual(["Christmas special", "New Year special", "Easter 2027"]);
    expect(currentCampaign(list, new Date("2027-03-19T12:00:00Z"))).toBeNull();
    expect(currentCampaign(list, new Date("2027-03-20T00:00:00Z"))?.eyebrow).toBe("Easter special");
    expect(currentCampaign(list, new Date("2027-04-05T12:00:00Z"))?.eyebrow).toBe("Easter special");
    expect(currentCampaign(list, new Date("2027-04-06T12:00:00Z"))).toBeNull();
  });

  it("changes, switches off and deletes a campaign", async () => {
    const created = await (await post("staff/campaigns", operatorId, easter)).json();
    const id = created.data.id as string;
    expect((await post("staff/campaigns", operatorId, { ...easter, id, headline: "New wording." })).status).toBe(200);
    expect((await post("staff/campaigns", operatorId, { ...easter, id, headline: "New wording.", enabled: false })).status).toBe(200);
    const { allCampaigns, currentCampaign } = await import("@/lib/campaigns");
    expect(allCampaigns().find((c) => c.id === id)).toMatchObject({ headline: "New wording.", enabled: false });
    expect(currentCampaign(allCampaigns(), new Date("2027-03-25T12:00:00Z"))).toBeNull();
    expect((await post("staff/campaigns/delete", operatorId, { id })).status).toBe(200);
    expect(allCampaigns().some((c) => c.id === id)).toBe(false);
    expect((await post("staff/campaigns/delete", operatorId, { id })).status).toBe(404);
  });

  it("refuses bad dates, missing wording and overlapping campaigns", async () => {
    for (const bad of [{ from: "2027-02-30" }, { until: "2027-03-01" }, { headline: "" }, { ctaLabel: "" }, { name: "x".repeat(61) }]) {
      expect((await post("staff/campaigns", operatorId, { ...easter, ...bad })).status).toBe(400);
    }
    const overlap = await post("staff/campaigns", operatorId, { ...easter, from: "2026-12-20", until: "2026-12-30" });
    expect(overlap.status).toBe(409);
    expect((await overlap.json()).message).toContain("Christmas special");
    // A switched-off campaign can sit over other dates.
    expect((await post("staff/campaigns", operatorId, { ...easter, from: "2026-12-20", until: "2026-12-30", enabled: false })).status).toBe(200);
  });

  it("is for the platform operator only", async () => {
    expect((await post("staff/campaigns", fx.adminA.id, easter)).status).toBe(403);
    expect((await post("staff/campaigns", fx.adminB.id, easter)).status).toBe(403);
    expect((await post("staff/campaigns/delete", fx.adminA.id, { id: "builtin-christmas" })).status).toBe(403);
    const { allCampaigns } = await import("@/lib/campaigns");
    expect(allCampaigns()).toHaveLength(2);
  });
});
