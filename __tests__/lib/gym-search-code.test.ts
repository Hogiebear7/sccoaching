import { describe, expect, it } from "vitest";

import { findGymBySearchCode, gymSearchCode, newGymId, readSearchCode } from "@/lib/gym-search-code";
import { readEircode, readGymProfile } from "@/lib/gym-profile";

describe("the gym code", () => {
  it("is 8 characters written like 1a2b-3c4d, and the same every time for the same gym", () => {
    const code = gymSearchCode({ id: "3f1c2b7e-0000-4000-8000-123456789abc" });
    expect(code).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}$/);
    expect(gymSearchCode({ id: "3f1c2b7e-0000-4000-8000-123456789abc" })).toBe(code);
    expect(gymSearchCode({ id: "another-gym" })).not.toBe(code);
  });

  it("reads what a person typed: any case, with or without the dash or spaces", () => {
    const code = gymSearchCode({ id: "gym-one" });
    const bare = code.replace("-", "");
    expect(readSearchCode(code)).toBe(bare);
    expect(readSearchCode(code.toUpperCase())).toBe(bare);
    expect(readSearchCode(`  ${bare.slice(0, 4)} ${bare.slice(4)}  `)).toBe(bare);
    for (const bad of ["", "1234", "1a2b-3c4", "1a2b-3c4dd", "zzzz-zzzz", null, undefined, 12345678]) expect(readSearchCode(bad)).toBeNull();
  });

  it("finds the gym a code belongs to", () => {
    const gyms = [{ id: "gym-one" }, { id: "gym-two" }, { id: "gym-three" }];
    expect(findGymBySearchCode(gyms, gymSearchCode(gyms[1]))?.id).toBe("gym-two");
    expect(findGymBySearchCode(gyms, gymSearchCode(gyms[2]).toUpperCase())?.id).toBe("gym-three");
    expect(findGymBySearchCode(gyms, "0000-0000")).toBeUndefined();
    expect(findGymBySearchCode(gyms, "nonsense")).toBeUndefined();
  });

  it("a new gym id never reuses a code another gym has", () => {
    const existing = Array.from({ length: 200 }, (_, i) => ({ id: `g${i}` }));
    const taken = new Set(existing.map((g) => gymSearchCode(g)));
    for (let i = 0; i < 50; i += 1) expect(taken.has(gymSearchCode({ id: newGymId(existing) }))).toBe(false);
  });
});

describe("Eircodes", () => {
  it("accepts real-looking Eircodes and tidies them", () => {
    expect(readEircode("a65f4e2")).toBe("A65 F4E2");
    expect(readEircode(" D6W 4X5Y ")).toBe("D6W 4X5Y");
    expect(readEircode("C15 N2K9")).toBe("C15 N2K9");
  });

  it("refuses things that are not Eircodes", () => {
    for (const bad of ["", "12345", "B65 F4E2", "A65 F4E", "A65-F4E2", "SW1A 1AA", "A65 F4E2X"]) expect(readEircode(bad)).toBeNull();
  });

  it("is optional on the details form, but must be valid when given", () => {
    const base = { tagline: "", description: "", contactEmail: "a@gmail.com", addressLine: "1 Main St, Navan" };
    const none = readGymProfile(base);
    expect(none.ok && none.profile.eircode).toBeNull();
    const good = readGymProfile({ ...base, eircode: "c15 n2k9" });
    expect(good.ok && good.profile.eircode).toBe("C15 N2K9");
    expect(readGymProfile({ ...base, eircode: "nope" }).ok).toBe(false);
  });
});
