import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockFindBookingsByClassId,
  mockFindClassById,
  mockFindClassWorkoutByClassId,
  mockFindWorkoutSessionByUserAndClass,
  mockSaveWorkoutSession,
} = vi.hoisted(() => ({
  mockFindBookingsByClassId: vi.fn(),
  mockFindClassById: vi.fn(),
  mockFindClassWorkoutByClassId: vi.fn(),
  mockFindWorkoutSessionByUserAndClass: vi.fn(),
  mockSaveWorkoutSession: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  findBookingsByClassId: mockFindBookingsByClassId,
  findClassById: mockFindClassById,
  findClassWorkoutByClassId: mockFindClassWorkoutByClassId,
  findWorkoutSessionByUserAndClass: mockFindWorkoutSessionByUserAndClass,
  saveWorkoutSession: mockSaveWorkoutSession,
}));

import { syncClassWorkoutToAllBooked, syncClassWorkoutToMember } from "@/lib/class-workout-sync";

const CLASS_RECORD = {
  id: "class-1",
  title: "Semi-Private PT",
  date: "2026-08-10",
  startTime: "07:00",
  durationMins: 45,
};

const TEMPLATE = {
  classId: "class-1",
  notes: "Focus on hinge pattern",
  exercises: [{ name: "Deadlift", weight: "60", reps: 5, sets: 3 }],
  updatedByStaffId: "staff-1",
  createdAt: "x",
  updatedAt: "x",
};

// The class is on 2026-08-10 at 07:00 Dublin time (06:00 UTC, summer time).
const BEFORE_CLASS = new Date("2026-08-10T05:59:00.000Z");
const AFTER_CLASS_START = new Date("2026-08-10T06:01:00.000Z");

const EXISTING_SESSION = {
  id: "session-existing",
  userId: "member-1",
  classId: "class-1",
  date: "2026-08-10",
  title: "Semi-Private PT",
  durationMins: 45,
  notes: "my own note",
  exercises: [{ name: "Deadlift", weight: "85", reps: 5, sets: 3 }],
  runs: [],
  recordedByStaffId: "staff-1",
  createdAt: "2026-08-09T07:00:00.000Z",
  updatedAt: "2026-08-09T07:00:00.000Z",
};

describe("syncClassWorkoutToMember", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(BEFORE_CLASS);
    mockFindClassById.mockReturnValue(CLASS_RECORD);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("no-ops when the class has no workout template", () => {
    mockFindClassWorkoutByClassId.mockReturnValue(undefined);
    syncClassWorkoutToMember("class-1", "member-1");
    expect(mockSaveWorkoutSession).not.toHaveBeenCalled();
  });

  it("creates a new session seeded from the template for a member with no prior session", () => {
    mockFindClassWorkoutByClassId.mockReturnValue(TEMPLATE);
    mockFindWorkoutSessionByUserAndClass.mockReturnValue(undefined);

    syncClassWorkoutToMember("class-1", "member-1");

    expect(mockSaveWorkoutSession).toHaveBeenCalledTimes(1);
    const session = mockSaveWorkoutSession.mock.calls[0][0];
    expect(session).toMatchObject({
      userId: "member-1",
      classId: "class-1",
      title: "Semi-Private PT",
      date: "2026-08-10",
      notes: "Focus on hinge pattern",
      recordedByStaffId: "staff-1",
    });
    expect(session.exercises).toEqual(TEMPLATE.exercises);
  });

  it("before the class starts, replaces the member's copy with the coach's latest version (removed exercises go, new ones appear)", () => {
    mockFindClassWorkoutByClassId.mockReturnValue({
      ...TEMPLATE,
      notes: "New focus",
      exercises: [
        { name: "Deadlift", weight: "60", reps: 5, sets: 3 },
        { name: "Plank", weight: null, reps: null, sets: 3 },
      ],
    });
    mockFindWorkoutSessionByUserAndClass.mockReturnValue({
      ...EXISTING_SESSION,
      exercises: [
        { name: "Deadlift", weight: "60", reps: 5, sets: 3 },
        { name: "Bench Press", weight: "40", reps: 8, sets: 3 },
        { name: "Row", weight: "30", reps: 8, sets: 3 },
      ],
    });

    syncClassWorkoutToMember("class-1", "member-1");

    const session = mockSaveWorkoutSession.mock.calls[0][0];
    expect(session.id).toBe("session-existing");
    expect(session.createdAt).toBe("2026-08-09T07:00:00.000Z");
    expect(session.notes).toBe("New focus");
    expect(session.exercises.map((e: { name: string }) => e.name)).toEqual(["Deadlift", "Plank"]);
  });

  it("once the class has started, never touches an existing session", () => {
    vi.setSystemTime(AFTER_CLASS_START);
    mockFindClassWorkoutByClassId.mockReturnValue({
      ...TEMPLATE,
      exercises: [{ name: "Plank", weight: null, reps: null, sets: 3 }],
    });
    mockFindWorkoutSessionByUserAndClass.mockReturnValue(EXISTING_SESSION);

    syncClassWorkoutToMember("class-1", "member-1");

    expect(mockSaveWorkoutSession).not.toHaveBeenCalled();
  });

  it("still creates a session for a member who has none after the class has started (a late booking)", () => {
    vi.setSystemTime(AFTER_CLASS_START);
    mockFindClassWorkoutByClassId.mockReturnValue(TEMPLATE);
    mockFindWorkoutSessionByUserAndClass.mockReturnValue(undefined);

    syncClassWorkoutToMember("class-1", "member-1");

    expect(mockSaveWorkoutSession).toHaveBeenCalledTimes(1);
    expect(mockSaveWorkoutSession.mock.calls[0][0].exercises).toEqual(TEMPLATE.exercises);
  });
});

describe("syncClassWorkoutToAllBooked", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(BEFORE_CLASS);
    mockFindClassById.mockReturnValue(CLASS_RECORD);
    mockFindWorkoutSessionByUserAndClass.mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 0 and does nothing when there's no template", () => {
    mockFindClassWorkoutByClassId.mockReturnValue(undefined);
    mockFindBookingsByClassId.mockReturnValue([{ userId: "member-1" }]);

    const count = syncClassWorkoutToAllBooked("class-1");

    expect(count).toBe(0);
    expect(mockSaveWorkoutSession).not.toHaveBeenCalled();
  });

  it("syncs every booked member, regardless of check-in", () => {
    mockFindClassWorkoutByClassId.mockReturnValue(TEMPLATE);
    mockFindBookingsByClassId.mockReturnValue([
      { userId: "member-1", attendedAt: "2026-08-10T07:05:00.000Z" },
      { userId: "member-2", attendedAt: null },
    ]);

    const count = syncClassWorkoutToAllBooked("class-1");

    expect(count).toBe(2);
    expect(mockSaveWorkoutSession).toHaveBeenCalledTimes(2);
  });
});
