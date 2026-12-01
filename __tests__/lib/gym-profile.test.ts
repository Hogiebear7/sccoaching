import { describe, expect, it } from "vitest";

import { ADDRESS_MAX, DESCRIPTION_MAX, publicContact, readGymProfile, TAGLINE_MAX } from "@/lib/gym-profile";

const good = { tagline: "Strength in Navan", description: "Small groups.", contactEmail: "coach@gmail.com", addressLine: "1 Main Street, Navan, Co. Meath" };

describe("readGymProfile", () => {
  it("accepts a free Gmail address as the reply email", () => {
    const r = readGymProfile(good);
    expect(r).toEqual({ ok: true, profile: { ...good, eircode: null, contactPhone: null, hideContactEmail: false, hideContactPhone: false } });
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

describe("hiding a contact method in the gym search", () => {
  const withPhone = { ...good, contactPhone: "+353 87 123 4567" };

  it("lets a gym hide its email or its phone number, one of them", () => {
    expect(readGymProfile({ ...withPhone, hideContactEmail: true }).ok).toBe(true);
    expect(readGymProfile({ ...withPhone, hideContactPhone: true }).ok).toBe(true);
  });

  it("never lets a gym hide both", () => {
    const r = readGymProfile({ ...withPhone, hideContactEmail: true, hideContactPhone: true });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.message).toMatch(/either your email or your phone/);
  });

  it("will not hide the email when there is no phone number to show instead", () => {
    expect(readGymProfile({ ...good, hideContactEmail: true }).ok).toBe(false);
  });

  it("checks a phone number looks like one", () => {
    expect(readGymProfile({ ...good, contactPhone: "call me maybe" }).ok).toBe(false);
  });

  it("the public search shows what has not been hidden, and always at least one", () => {
    expect(publicContact({ contactEmail: "a@gmail.com", contactPhone: "0871234567" })).toEqual({ contactEmail: "a@gmail.com", contactPhone: "0871234567" });
    expect(publicContact({ contactEmail: "a@gmail.com", contactPhone: "0871234567", hideContactEmail: true })).toEqual({ contactEmail: "", contactPhone: "0871234567" });
    expect(publicContact({ contactEmail: "a@gmail.com", contactPhone: "0871234567", hideContactPhone: true })).toEqual({ contactEmail: "a@gmail.com", contactPhone: null });
    // Both somehow hidden, or the email hidden with no phone: the email is shown.
    expect(publicContact({ contactEmail: "a@gmail.com", contactPhone: "0871234567", hideContactEmail: true, hideContactPhone: true }).contactEmail).toBe("a@gmail.com");
    expect(publicContact({ contactEmail: "a@gmail.com", contactPhone: null, hideContactEmail: true }).contactEmail).toBe("a@gmail.com");
  });
});
