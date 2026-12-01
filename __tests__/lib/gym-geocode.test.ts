import { afterEach, describe, expect, it, vi } from "vitest";

import { addressAttempts, geocodeAddress } from "@/lib/gym-geocode";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("addressAttempts", () => {
  it("goes from the exact address to the street and town", () => {
    const a = addressAttempts("32 Some Manor, Trim Road, Navan, Co. Meath");
    expect(a.map((x) => x.query)).toEqual([
      "32 Some Manor, Trim Road, Navan, Co. Meath",
      "Some Manor, Trim Road, Navan, Co. Meath",
      "Trim Road, Navan, Co. Meath",
      "Navan, Co. Meath",
    ]);
    expect(a.map((x) => x.exact)).toEqual([true, false, false, false]);
  });

  it("tries the Eircode first when there is one, and never repeats a query", () => {
    const a = addressAttempts("Main Street, Navan", "C15 N2K9");
    expect(a[0].query).toBe("Main Street, Navan, C15 N2K9");
    expect(new Set(a.map((x) => x.query.toLowerCase())).size).toBe(a.length);
    expect(a.length).toBeLessThanOrEqual(5);
  });
});

describe("geocodeAddress", () => {
  it("falls back to the street when the exact house is not on the map, and says it is not exact", async () => {
    vi.useFakeTimers();
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const q = decodeURIComponent(new URL(url).searchParams.get("q") ?? "");
        seen.push(q);
        return new Response(JSON.stringify(q === "Trim Road, Navan, Co. Meath" ? [{ lat: "53.65", lon: "-6.69" }] : []), { status: 200 });
      })
    );
    const pending = geocodeAddress("32 Some Manor, Trim Road, Navan, Co. Meath");
    await vi.runAllTimersAsync();
    const found = await pending;
    expect(found).toEqual({ latitude: 53.65, longitude: -6.69, exact: false });
    expect(seen).toEqual(["32 Some Manor, Trim Road, Navan, Co. Meath", "Some Manor, Trim Road, Navan, Co. Meath", "Trim Road, Navan, Co. Meath"]);
  });

  it("stops at the first answer and reports an exact match", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([{ lat: "53.1", lon: "-6.2" }]), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await geocodeAddress("1 Main St, Navan")).toEqual({ latitude: 53.1, longitude: -6.2, exact: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("gives up cleanly when nothing is found or the service is down", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
    const pending = geocodeAddress("1 Main St, Navan, Co. Meath");
    await vi.runAllTimersAsync();
    expect(await pending).toBeNull();
  });
});
