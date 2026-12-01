import { describe, expect, it } from "vitest";

import { ADDRESS_MAX, DESCRIPTION_MAX, readGymProfile, TAGLINE_MAX } from "@/lib/gym-profile";

const good = { tagline: "Strength in Navan", description: "Small groups.", contactEmail: "coach@gmail.com", addressLine: "1 Main Street, Navan, Co. Meath" };

describe("readGymProfile", () => {
  it("accepts a free Gmail address as the reply email", () => {
    const r = readGymProfile(good);
    expect(r).toEqual({ ok: true, profile: good });
  });

  it("treats a blank tagline or description as not written yet", () => {
    const r = readGymProfile({ ...good, tagline: "  ", description: "" });
    expect(r.ok && r.profile.tagline).toBeNull();
    expect(r.ok && r.profile.description).toBeNull();
  });

  it("tidies spaces and line breaks", () => {
    const r = readGymProfile({ ...good, description: "  Small \n\n groups.  " });
    expect(r.ok && r.profile.description).toBe("Small groups.");
  });

  it("needs a real reply email and an address", () => {
    expect(readGymProfile({ ...good, contactEmail: "not an email" }).ok).toBe(false);
    expect(readGymProfile({ ...good, contactEmail: "" }).ok).toBe(false);
    expect(readGymProfile({ ...good, addressLine: "  " }).ok).toBe(false);
    expect(readGymProfile(null).ok).toBe(false);
  });

  it("keeps each field within its limit", () => {
    expect(readGymProfile({ ...good, tagline: "x".repeat(TAGLINE_MAX + 1) }).ok).toBe(false);
    expect(readGymProfile({ ...good, description: "x".repeat(DESCRIPTION_MAX + 1) }).ok).toBe(false);
    expect(readGymProfile({ ...good, addressLine: "x".repeat(ADDRESS_MAX + 1) }).ok).toBe(false);
    expect(readGymProfile({ ...good, tagline: "x".repeat(TAGLINE_MAX) }).ok).toBe(true);
  });
});
