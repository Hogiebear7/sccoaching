import { describe, expect, it } from "vitest";

import { classTint, onlineLink, placeForViewer, resolveColourInput, resolveDescriptionInput, resolvePlaceInput } from "@/lib/class-details";
import { planSeriesEdit } from "@/lib/class-series-edit";
import type { ClassSeriesRecord } from "@/lib/db";
import { bookingConfirmationEmail } from "@/lib/email-templates";

const TEAMS = "https://teams.microsoft.com/l/meetup-join/abc?context=%7b%7d";
const email = (extra: { place?: string | null; description?: string | null }) =>
  bookingConfirmationEmail({ memberName: "Alex", className: "Talk", classDate: "Thu", startTime: "12:00", durationLabel: "30 min", cancellationCutoffHours: 2, ...extra });

describe("room or online link", () => {
  it("tells a room from a link, and completes a link pasted without https", () => {
    expect(onlineLink("Studio 2")).toBeNull();
    expect(onlineLink(TEAMS)).toBe(TEAMS);
    expect(onlineLink("javascript:alert(1)")).toBeNull();
    expect(resolvePlaceInput(" zoom.us/j/123 ")).toEqual({ ok: true, value: "https://zoom.us/j/123" });
    expect(resolvePlaceInput("Room 1.2")).toEqual({ ok: true, value: "Room 1.2" });
    expect(resolvePlaceInput("")).toEqual({ ok: true, value: null });
    expect(resolvePlaceInput(undefined)).toEqual({ ok: true, value: undefined });
    expect(resolvePlaceInput(`Join here ${TEAMS}`).ok).toBe(false);
    expect(resolveDescriptionInput("x".repeat(1001)).ok).toBe(false);
  });

  it("accepts only a real colour, and tints nothing without one", () => {
    expect(resolveColourInput("#3B82F6")).toEqual({ ok: true, value: "#3b82f6" });
    expect(resolveColourInput("")).toEqual({ ok: true, value: null });
    expect(resolveColourInput("red; background:url(x)").ok).toBe(false);
    expect(classTint(null)).toBeUndefined();
    expect(classTint("#3b82f6")?.borderColor).toBe("#3b82f68c");
  });

  it("gives an online link only to someone who is booked in", () => {
    expect(placeForViewer(TEAMS, false)).toEqual({ location: null, isOnline: true });
    expect(placeForViewer(TEAMS, true)).toEqual({ location: TEAMS, isOnline: true });
    expect(placeForViewer("Studio 2", false)).toEqual({ location: "Studio 2", isOnline: false });
  });

  it("puts the room or the link, and the description, in the booking email", () => {
    const online = email({ place: TEAMS, description: "Bring <questions>" });
    expect(online.text).toContain(`Join online: ${TEAMS}`);
    expect(online.html).toContain("Join online");
    expect(online.html).toContain("Bring &lt;questions&gt;");
    const room = email({ place: "Studio 2" });
    expect(room.text).toContain("Where: Studio 2");
    expect(room.html).not.toContain("Join online");
  });

  it("can be changed or removed for every upcoming session of a repeating class", () => {
    const series = { id: "s", title: "Talk", startTime: "12:00", durationMins: 30, capacity: 10, location: "Studio 2" } as ClassSeriesRecord;
    const plan = planSeriesEdit(series, [], () => 0, { location: TEAMS, description: "" }, Date.now());
    expect(plan.changes).toEqual({ location: TEAMS });
    expect(planSeriesEdit(series, [], () => 0, { location: "" }, Date.now()).changes).toEqual({ location: "" });
  });
});
