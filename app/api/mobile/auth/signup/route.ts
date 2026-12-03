import { setTopic } from "@/lib/comms-prefs";
import { NextResponse } from "next/server";

import { checkClientRateLimit } from "@/lib/client-ip";
import { createUserWithRole, findUserByEmail, saveProfile, saveCycleSettings, saveCyclePrivacy } from "@/lib/db";
import { redeemInviteForUser, resolveInviteGymId } from "@/lib/invites";
import { hashPassword, validatePasswordStrength } from "@/lib/password";
import { gymForSignupCode } from "@/lib/signup-gym";
import { MEMBER_SESSION_LIFETIME_MS, signSession } from "@/lib/session";
import {
  isFemaleGender,
  shouldShowSportPlayed,
  type CyclePrivacyPreferencesRecord,
  type CycleRegularity,
  type CycleSettingsRecord,
  type Gender,
  type PrimaryGoal,
  type ProfileRecord,
} from "@/lib/profile-schema";
import { GENDER_OPTIONS, PRIMARY_GOAL_OPTIONS, sanitizeDietaryFields } from "@/lib/profile-options";
import { DEFAULT_PALETTE, DEFAULT_THEME } from "@/lib/palettes";

const GENDER_VALUES = GENDER_OPTIONS.map((option) => option.value);
const PRIMARY_GOAL_VALUES = PRIMARY_GOAL_OPTIONS.map((option) => option.value);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Public account creation: 10 attempts per client per hour, its own bucket separate
// from web signup (see lib/client-ip.ts for how a "client" is identified, and
// lib/rate-limit.ts for the process-local caveat).
const SIGNUP_RATE_LIMIT = 10;
const SIGNUP_RATE_WINDOW_MS = 60 * 60 * 1000;

// Mirrors app/api/auth/signup/route.ts field-for-field — the mobile signup
// wizard collects the same questions as the web one (see (auth)/signup/page.tsx),
// so this accepts the same optional profile/dietary/cycle payload. The only
// intentional gap is theme/palette: mobile has one fixed navy/gold design,
// so those always take the server default rather than a client choice.
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ success: false, message: "Invalid JSON body." }, { status: 400 });
  }

  const {
    marketingOptIn,
    email,
    password,
    fullName,
    phone,
    dateOfBirth,
    gender,
    primaryGoal,
    sportPlayed,
    currentWeightKg,
    heightCm,
    additionalInfo,
    emergencyContactName,
    emergencyContactPhone,
    emergencyContact2Name,
    emergencyContact2Phone,
    dietaryPreference,
    allergies,
    intolerancesOrMedical,
    dietaryNotes,
    cycleTrackingEnabled,
    menopauseSupportEnabled,
    lastPeriodStartDate,
    averageCycleLengthDays,
    periodLengthDays,
    regularity,
    privateNotes,
    shareCurrentPhaseWithCoach,
    shareExactDatesWithCoach,
    shareNotesWithCoach,
    inviteToken,
    gymCode,
  } = (body ?? {}) as Record<string, unknown>;

  if (typeof email !== "string" || !email.trim() || typeof password !== "string" || !password.trim()) {
    return NextResponse.json({ success: false, message: "Email and password are required." }, { status: 400 });
  }
  if (!EMAIL_RE.test(email.trim())) {
    return NextResponse.json({ success: false, message: "A valid email is required." }, { status: 400 });
  }

  const passwordError = validatePasswordStrength(password);
  if (passwordError) {
    return NextResponse.json({ success: false, message: passwordError }, { status: 400 });
  }

  if (typeof fullName !== "string" || !fullName.trim()) {
    return NextResponse.json({ success: false, message: "Full name is required." }, { status: 400 });
  }
  if (typeof phone !== "string" || !phone.trim()) {
    return NextResponse.json({ success: false, message: "Phone number is required." }, { status: 400 });
  }
  // Emergency contact is not collected at signup — see the matching comment
  // in app/api/auth/signup/route.ts.
  if (typeof gender !== "string" || !GENDER_VALUES.includes(gender as Gender)) {
    return NextResponse.json({ success: false, message: "A valid gender is required." }, { status: 400 });
  }
  if (typeof primaryGoal !== "string" || !PRIMARY_GOAL_VALUES.includes(primaryGoal as PrimaryGoal)) {
    return NextResponse.json({ success: false, message: "A valid primary goal is required." }, { status: 400 });
  }

  const genderValue = gender as Gender;
  const primaryGoalValue = primaryGoal as PrimaryGoal;
  const sportPlayedValue = typeof sportPlayed === "string" ? sportPlayed.trim() : "";

  if (shouldShowSportPlayed({ primaryGoal: primaryGoalValue }) && !sportPlayedValue) {
    return NextResponse.json(
      { success: false, message: "Sport played is required for a sports performance goal." },
      { status: 400 }
    );
  }

  // After the request's own fields are validated (a malformed request costs nothing
  // and does not use a slot) and before the first datastore lookup, so an attempt
  // that reaches the duplicate-email check or account creation always counts.
  const rate = checkClientRateLimit(request, "mobile-signup", SIGNUP_RATE_LIMIT, SIGNUP_RATE_WINDOW_MS);
  if (!rate.allowed) {
    return NextResponse.json(
      { success: false, message: "Too many attempts. Try again later." },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSecs) } }
    );
  }

  if (findUserByEmail(email)) {
    return NextResponse.json({ success: false, message: "Unable to create account." }, { status: 400 });
  }

  const todayISO = new Date().toISOString().slice(0, 10);
  const dobRaw = typeof dateOfBirth === "string" ? dateOfBirth.trim() : "";
  if (!dobRaw) {
    return NextResponse.json({ success: false, message: "Date of birth is required." }, { status: 400 });
  }
  if (!ISO_DATE_RE.test(dobRaw) || Number.isNaN(new Date(dobRaw).getTime()) || dobRaw >= todayISO) {
    return NextResponse.json(
      { success: false, message: "Date of birth must be a valid date in the past." },
      { status: 400 }
    );
  }

  const weightValue =
    typeof currentWeightKg === "string" && currentWeightKg.trim() !== "" ? Number(currentWeightKg) : null;

  const heightValue =
    typeof heightCm === "string" && heightCm.trim() !== "" ? Number(heightCm) : null;

  // A valid invite binds the new account to the INVITER's gym from the
  // moment it's created — never the primary-gym default, and never a
  // client-supplied value (gymId is never read from this request body at
  // all). A supplied invite that's invalid/expired/revoked/wrong-email/
  // unresolvable-inviter is a hard rejection here, NOT a fallback to the
  // primary gym — see the identical comment on the web signup route
  // (app/api/auth/signup/route.ts) for the full rationale. Only the absence
  // of any token at all gets today's primary-gym default. The generic
  // message and 400 status exactly match the duplicate-email rejection
  // above, so a bad invite is never distinguishable from any other "can't
  // create this account" case.
  const inviteResolution =
    typeof inviteToken === "string" && inviteToken.trim()
      ? resolveInviteGymId(inviteToken.trim(), email)
      : ({ kind: "none" } as const);

  if (inviteResolution.kind === "invalid") {
    return NextResponse.json({ success: false, message: "Unable to create account." }, { status: 400 });
  }

  // Without an invite, a gym code says which gym this is, exactly as on the website. A code that matches no gym is refused: the gym is set once and never moved.
  const codeGiven = inviteResolution.kind === "none" && typeof gymCode === "string" && gymCode.trim() !== "";
  const codeGym = codeGiven ? gymForSignupCode(gymCode) : null;
  if (codeGiven && !codeGym) {
    return NextResponse.json({ success: false, message: "No gym matches that gym code. Check it and try again." }, { status: 400 });
  }

  const passwordHash = hashPassword(password);
  const user = createUserWithRole(
    email,
    passwordHash,
    "member",
    inviteResolution.kind === "valid" ? inviteResolution.gymId : (codeGym?.gymId ?? null)
  );
  const cycleEligible = isFemaleGender(genderValue);
  const now = new Date().toISOString();

  const dietary = sanitizeDietaryFields({
    dietaryPreference,
    allergies,
    intolerancesOrMedical,
    dietaryNotes,
  });

  const profile: ProfileRecord = {
    userId: user.id,
    fullName: fullName.trim(),
    email: user.email,
    phone: phone.trim(),
    dateOfBirth: dobRaw,
    gender: genderValue,
    primaryGoal: primaryGoalValue,
    sportPlayed: sportPlayedValue || null,
    currentWeightKg: weightValue !== null && !Number.isNaN(weightValue) ? weightValue : null,
    heightCm: heightValue !== null && !Number.isNaN(heightValue) && heightValue > 0 ? heightValue : null,
    additionalInfo: typeof additionalInfo === "string" && additionalInfo.trim() ? additionalInfo.trim() : null,
    emergencyContactName:
      typeof emergencyContactName === "string" && emergencyContactName.trim() ? emergencyContactName.trim() : null,
    emergencyContactPhone:
      typeof emergencyContactPhone === "string" && emergencyContactPhone.trim() ? emergencyContactPhone.trim() : null,
    emergencyContact2Name:
      typeof emergencyContact2Name === "string" && emergencyContact2Name.trim() ? emergencyContact2Name.trim() : null,
    emergencyContact2Phone:
      typeof emergencyContact2Phone === "string" && emergencyContact2Phone.trim() ? emergencyContact2Phone.trim() : null,
    dietaryPreference: dietary.dietaryPreference,
    allergies: dietary.allergies,
    intolerancesOrMedical: dietary.intolerancesOrMedical,
    dietaryNotes: dietary.dietaryNotes,
    palette: DEFAULT_PALETTE,
    theme: DEFAULT_THEME,
    cycleTrackingEligible: cycleEligible,
    cycleTrackingEnabled: cycleEligible ? Boolean(cycleTrackingEnabled) : false,
    menopauseSupportEnabled: Boolean(menopauseSupportEnabled),
    reminderTimingsMins: null,
    emailNotificationsEnabled: true,
    // Newsletters and offers only if the person ticked the (never pre-ticked) box in the app; stores when and where, as proof of consent.
    emailPrefs: marketingOptIn === true ? setTopic(null, "marketing", true, "signup-app") : null,
    pushNotificationsEnabled: false,
    onboardingCompleted: true,
    dashboardTourCompleted: false,
    createdAt: now,
    updatedAt: now,
  };

  saveProfile(profile);

  if (cycleEligible && Boolean(cycleTrackingEnabled)) {
    const VALID_REGULARITIES = ["Regular", "Irregular", "Unsure"];
    const cycleSettings: CycleSettingsRecord = {
      userId: user.id,
      lastPeriodStartDate:
        typeof lastPeriodStartDate === "string" && lastPeriodStartDate.trim() ? lastPeriodStartDate.trim() : null,
      averageCycleLengthDays:
        typeof averageCycleLengthDays === "string" && averageCycleLengthDays.trim() !== ""
          ? Number(averageCycleLengthDays)
          : null,
      periodLengthDays:
        typeof periodLengthDays === "string" && periodLengthDays.trim() !== "" ? Number(periodLengthDays) : null,
      regularity:
        typeof regularity === "string" && VALID_REGULARITIES.includes(regularity)
          ? (regularity as CycleRegularity)
          : null,
      privateNotes: typeof privateNotes === "string" && privateNotes.trim() ? privateNotes.trim() : null,
      createdAt: now,
      updatedAt: now,
    };
    saveCycleSettings(cycleSettings);

    const cyclePrivacy: CyclePrivacyPreferencesRecord = {
      userId: user.id,
      shareCurrentPhaseWithCoach: Boolean(shareCurrentPhaseWithCoach),
      shareExactDatesWithCoach: Boolean(shareExactDatesWithCoach),
      shareNotesWithCoach: Boolean(shareNotesWithCoach),
      createdAt: now,
      updatedAt: now,
    };
    saveCyclePrivacy(cyclePrivacy);
  }

  // Same honor-system carry-through as the web signup route — a bad token
  // just leaves the new account on Free rather than blocking signup.
  if (typeof inviteToken === "string" && inviteToken.trim()) {
    await redeemInviteForUser(inviteToken.trim(), user);
  }

  const token = signSession({ userId: user.id }, MEMBER_SESSION_LIFETIME_MS);

  return NextResponse.json(
    {
      success: true,
      token,
      user: { id: user.id, email: user.email, role: user.role },
    },
    { status: 201 }
  );
}
