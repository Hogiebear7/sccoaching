// S&C's own gym has no record in the live datastore, so it stands in (lib/primary-gym.ts) for the gym code and the gym search, and a real record always wins.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { gymSearchCode } from "@/lib/gym-search-code";
import { PRIMARY_GYM_FALLBACK, PRIMARY_GYM_SLUG, withPrimaryGym } from "@/lib/primary-gym";

import { createFixture, type IapFixture } from "../helpers/iap-fixture";

let fx: IapFixture;

beforeEach(async () => {
  fx = await createFixture();
});
afterEach(() => fx.cleanup());

describe("S&C's stand-in gym", () => {
  it("is added only when the datastore has no record for S&C, and a real record wins", () => {
    expect(withPrimaryGym([]).map((g) => g.slug)).toEqual([PRIMARY_GYM_SLUG]);
    const real = { ...PRIMARY_GYM_FALLBACK, id: "real-sc", name: "Real S&C" };
    const list = withPrimaryGym([real]);
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe("real-sc");
  });

  it("can be found by its gym code", async () => {
    const { GET } = await import("@/app/api/mobile/gyms/by-code/route");
    const res = await GET(new NextRequest(`http://localhost/api/mobile/gyms/by-code?code=${gymSearchCode(PRIMARY_GYM_FALLBACK)}`, { headers: { Cookie: fx.cookie(fx.memberA.id) } }));
    expect(res.status).toBe(200);
    expect((await res.json()).data).toMatchObject({ slug: PRIMARY_GYM_SLUG, name: "S&C Performance Coaching" });
  });

  it("shows in the nearby search, pinned first as recommended, for someone near Navan", async () => {
    const { GET } = await import("@/app/api/mobile/gyms/nearby/route");
    const res = await GET(new NextRequest("http://localhost/api/mobile/gyms/nearby?lat=53.65&lng=-6.69", { headers: { Cookie: fx.cookie(fx.memberA.id) } }));
    const json = await res.json();
    expect(json.data[0]).toMatchObject({ slug: PRIMARY_GYM_SLUG, recommended: true });
  });
});
