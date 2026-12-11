import { bookedCancellation } from "@/lib/booked-cancellation";
import { describeDigitalPlan } from "@/lib/digital-entitlement";
import { resolveMemberAccessForUser, resolveSubscriptionEntitlement } from "@/lib/membership-entitlement";
import { staffCanViewMemberData } from "@/lib/member-tier-wall";
import { sameGym, staffAuthorizedForCatalogPackage } from "@/lib/gym-scope";
import { can, STAFF_ROLE_LABEL, type StaffRole } from "@/lib/permissions";
import { requireStaffPage } from "@/lib/staff-auth";
import Link from "next/link";
import { formatPriceCents } from "@/lib/billing";
import { formatBillingOptionCadence } from "@/lib/catalog";

import {
  findBodyWeightLogsByUserId,
  findPassLedgerByUserId,
  findBookingsByUserId,
  findClassById,
  findCoachNoteByUserId,
  findCyclePrivacyByUserId,
  findCycleSettingsByUserId,
  findDigitalEntitlementsByUserId,
  findMembershipBillingOptions,
  findMembershipCategories,
  findMembershipPackages,
  findMessagesByMemberId,
  findPregnancyStatusByUserId,
  findProfileByUserId,
  markMemberMessagesReadByStaff,
  findProgrammeByUserId,
  findRecoveryLogsByUserId,
  findSubscriptionByUserId,
  findUserById,
  findWorkoutSessionsByUserId,
} from "@/lib/db";
import { memberPhaseEstimate } from "@/lib/cycle-phase-data";
import { estimatePregnancy } from "@/lib/pregnancy";
import { nutritionStageFor } from "@/lib/pregnancy-nutrition";
import { trainingGuidanceFor } from "@/lib/pregnancy-training";
import { readinessGuidance, trainingLoadForLog } from "@/lib/recovery";
import { resolveCurrentWeightKg } from "@/lib/body-weight";
import { describeDrinkSettings } from "@/lib/drink-settings";
import { formatMembershipDate } from "@/lib/membership-status";
import { buildDrinkMix, buildDrinkPlan } from "@/lib/nutrition";
import { purchasedPassBalance } from "@/lib/payments";
import { classPassBalance } from "@/lib/scheduling-status";
import {
  computePersonalBests,
  findPersonalBestByKeywords,
  TRACKED_PERSONAL_BEST_EXERCISES,
} from "@/lib/workouts";
import { MessagesThread } from "@/components/messages/MessagesThread";
import { AiPausePanel } from "@/components/staff/AiPausePanel";
import { AiUsagePanel } from "@/components/staff/AiUsagePanel";
import { CoachSummaryPanel } from "@/components/staff/CoachSummaryPanel";
import { MemberSummaryPanel } from "@/components/staff/MemberSummaryPanel";
import { memberSummaryFor } from "@/lib/member-summary-data";
import { MemberAccountPanel } from "@/components/staff/MemberAccountPanel";
import { MembershipAccessPanel } from "@/components/staff/MembershipAccessPanel";
import { WorkoutHistoryPanel } from "@/components/staff/WorkoutHistoryPanel";
import { CyclePhaseCard } from "@/components/member/CyclePhaseCard";
import { DietaryRequirementsSummary } from "@/components/profile/DietaryRequirementsSummary";
import { ParqSummary } from "@/components/staff/ParqSummary";
import { WorkplaceMemberPanel } from "@/components/staff/WorkplaceMemberPanel";
import { staffWorkplaceView } from "@/lib/workplace";
import { StaffMemberEditor } from "./StaffMemberEditor";
import { StartMembershipPanel } from "./StartMembershipPanel";

function CycleInfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[180px_minmax(0,1fr)]">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-sm">{value}</span>
    </div>
  );
}

/** This gym's own prices, as "Record a payment" lists them. The App Subscription is sold in the app stores, so it is never one of them. */
function payableOptions(staff: { gymId?: string | null }) {
  const ownCategories = new Set(findMembershipCategories().filter((c) => sameGym(staff, c)).map((c) => c.id));
  const options = findMembershipBillingOptions();
  return findMembershipPackages()
    .filter((pkg) => pkg.deliveryChannel !== "app_only" && ownCategories.has(pkg.categoryId))
    .flatMap((pkg) =>
      options
        .filter((o) => o.packageId === pkg.id)
        .map((o) => ({
          id: o.id,
          label: `${pkg.name}: ${formatPriceCents(o.amountCents)} ${o.billingType === "one_time" ? "paid once" : formatBillingOptionCadence(o)}${pkg.visible && o.visible ? "" : " (hidden)"}`,
          recurring: o.billingType === "recurring",
        }))
    );
}

export default async function StaffMemberDetailPage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const staffUser = await requireStaffPage("members.view");
  const canEditBilling = can(staffUser.role, "members.billing");
  const canGrantTier = can(staffUser.role, "members.grantTier");
  const canManageAccount = can(staffUser.role, "members.account");
  const canHardDelete = can(staffUser.role, "members.hardDelete");
  const { userId } = await params;
  const user = findUserById(userId);

  // A member at a different gym reads as "not found," not "found but
  // walled" — see lib/gym-scope.ts. Distinct from the tier wall below,
  // which does show that a (same-gym) member exists.
  if (!user || !sameGym(staffUser, user)) {
    return (
      <section className="space-y-6">
        <Link href="/staff/members" className="text-sm text-gold transition hover:text-gold/80">
          ← Back to members
        </Link>
        <div>
          <p className="label-caps">Member</p>
          <h2 className="text-display mt-1 text-[28px] leading-tight">Member not found</h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            This member account no longer exists.
          </p>
        </div>
      </section>
    );
  }

  // A staff account (found via findMembersAndStaff on the list page) gets a
  // deliberately minimal view here — none of the tier-wall/subscription/
  // programme/workout machinery below applies to it. Account lifecycle
  // (archive, role change) already has its own dedicated surface at
  // /staff/staff-users, gated by staffUsers.manage — this branch links
  // there rather than duplicating management UI that doesn't work for a
  // staff row (app/api/staff/members/[userId]/archive/route.ts explicitly
  // rejects non-member accounts).
  if (user.role !== "member") {
    const staffProfile = findProfileByUserId(user.id);
    const canManageStaffUsers = can(staffUser.role, "staffUsers.manage");
    return (
      <section className="space-y-6">
        <Link href="/staff/members" className="text-sm text-gold transition hover:text-gold/80">
          ← Back to members
        </Link>
        <div>
          <p className="label-caps">Staff account</p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h2 className="text-display text-[28px] leading-tight">{staffProfile?.fullName ?? user.email}</h2>
            <span className="rounded-full bg-secondary px-3 py-1 text-xs font-semibold text-secondary-foreground">
              {STAFF_ROLE_LABEL[user.role as StaffRole] ?? "Staff"}
            </span>
            {user.archivedAt ? (
              <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">
                Archived
              </span>
            ) : null}
          </div>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{user.email}</p>
          {canManageStaffUsers ? (
            <Link href="/staff/staff-users" className="mt-2 inline-block text-sm text-gold transition hover:text-gold/80">
              Manage staff accounts →
            </Link>
          ) : null}
        </div>
        <AiUsagePanel memberId={user.id} />
      </section>
    );
  }

  // Workplace gyms only (lib/workplace.ts); null otherwise. The gym's own sign-up details, so shown whatever the member's plan.
  const workplace = can(staffUser.role, "members.edit") ? staffWorkplaceView(user) : null;

  // Free and App Subscription tier members' owned data stays fully behind
  // this wall until they hold a Membership-tier subscription — see
  // lib/member-tier-wall.ts. Everything below that reads workout/recovery/
  // nutrition/messages/emergency-contact data is skipped entirely while
  // walled, not just hidden in the JSX, so none of it ever reaches the
  // rendered HTML.
  const subscription = findSubscriptionByUserId(user.id);
  const walled = !staffCanViewMemberData(user.id);

  const profile = findProfileByUserId(user.id);
  const cycleSettings = !walled && profile?.cycleTrackingEligible
    ? findCycleSettingsByUserId(user.id)
    : undefined;
  const cyclePrivacy = !walled && profile?.cycleTrackingEligible
    ? findCyclePrivacyByUserId(user.id)
    : undefined;
  const pregnancyStatus = !walled && !staffUser.hideMemberHealth && profile?.cycleTrackingEligible
    ? findPregnancyStatusByUserId(user.id)
    : undefined;
  const pregnancyEstimate =
    pregnancyStatus?.isPregnant && pregnancyStatus.shareWithCoach
      ? estimatePregnancy(true, pregnancyStatus.dueDate, undefined, pregnancyStatus)
      : null;
  const pregnancyStage =
    pregnancyStatus?.isPregnant && pregnancyStatus.shareWithCoach
      ? nutritionStageFor(pregnancyStatus, new Date().toISOString().slice(0, 10))
      : null;
  const pregnancyTraining = pregnancyStage ? trainingGuidanceFor(pregnancyStage) : null;
  // A paused phase would reveal a pregnancy, so the coach only sees it when
  // the member shares their pregnancy; otherwise no phase is shown at all.
  const memberPhase = cycleSettings ? memberPhaseEstimate(user.id, cycleSettings) : null;
  const phaseEstimate =
    memberPhase?.pausedFor && !(pregnancyStatus?.isPregnant && pregnancyStatus.shareWithCoach) ? null : memberPhase;
  const programme = walled ? null : findProgrammeByUserId(user.id);
  const sessions = walled ? [] : findWorkoutSessionsByUserId(user.id);
  const personalBests = computePersonalBests(sessions);
  const coachNote = walled ? undefined : findCoachNoteByUserId(user.id);
  const recoveryLogs = walled ? [] : findRecoveryLogsByUserId(user.id).slice(0, 7);
  // Opening this page is the staff "I've seen it" signal for their thread —
  // mirrors how the member-side notification bell marks things read on open.
  // Skipped while walled: a walled member can't message staff at all (see
  // the tier gate in app/api/messages/send/route.ts), so there's nothing to
  // mark read, and no thread should be touched or fetched.
  const messages = walled ? [] : (markMemberMessagesReadByStaff(user.id), findMessagesByMemberId(user.id));
  // Only this gym's own plans (plus the platform-wide App Subscription), as on the Members list.
  const categories = findMembershipCategories();
  const packages = findMembershipPackages().filter((pkg) => pkg.visible && staffAuthorizedForCatalogPackage(staffUser, pkg, categories.find((c) => c.id === pkg.categoryId)));

  // Drink calculator summary — computed with the member's synced weight so
  // staff see the same numbers the member (and the AI coach) sees.
  const drinkSettings = walled ? null : profile?.drinkSettings ?? null;
  const drinkInput = drinkSettings
    ? {
        bodyWeightKg:
          resolveCurrentWeightKg(
            profile?.currentWeightKg ?? null,
            findBodyWeightLogsByUserId(user.id)
          ) ?? 75,
        ...drinkSettings,
      }
    : null;
  const drinkMix = drinkInput ? buildDrinkMix(drinkInput) : null;
  const drinkPlan = drinkInput ? buildDrinkPlan(drinkInput) : null;
  const subscriptionPlan = resolveSubscriptionEntitlement(subscription);

  // Server component: "now" at request time is exactly what is wanted here.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const upcomingBookings = walled
    ? []
    : findBookingsByUserId(user.id)
        .map((booking) => {
          const classRecord = findClassById(booking.classId);
          if (!classRecord) return null;
          return {
            bookingId: booking.id,
            title: classRecord.title,
            date: classRecord.date,
            startTime: classRecord.startTime,
            durationMins: classRecord.durationMins,
            isPast: new Date(`${classRecord.date}T${classRecord.startTime}`).getTime() < now,
          };
        })
        .filter((b): b is NonNullable<typeof b> => b !== null && !b.isPast)
        .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));

  return (
    <section className="space-y-6">
      <Link href="/staff/members" className="text-sm text-gold transition hover:text-gold/80">
        ← Back to members
      </Link>

      {/* Header */}
      <div>
        <p className="label-caps">Member</p>
        <div className="mt-1 flex flex-wrap items-center gap-3">
          <h2 className="text-display text-[28px] leading-tight">
            {profile?.fullName ?? user.email}
          </h2>
          {user.archivedAt ? (
            <span className="rounded-full bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">
              Archived
            </span>
          ) : null}
        </div>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">{user.email}</p>
      </div>

      {/* Account deactivation is an account-security action — admin+ only.
          The archive route enforces the same members.account capability. */}
      {canManageAccount ? (
        <MemberAccountPanel
          memberId={user.id}
          email={user.email}
          archivedAt={user.archivedAt ?? null}
          canHardDelete={canHardDelete}
        />
      ) : null}

      {/* The full member summary: only for a member with a gym Membership (the same wall as everything below). */}
      {!walled ? <MemberSummaryPanel summary={memberSummaryFor(user.id)} /> : null}

      {!walled ? <CoachSummaryPanel memberId={user.id} /> : null}

      {!walled ? <AiUsagePanel memberId={user.id} /> : null}

      {/* Not behind the wall: a member without a gym Membership can still use AI, so staff must still be able to see and change a pause. */}
      {canGrantTier ? <AiPausePanel memberId={user.id} paused={!!profile?.aiPausedAt} /> : null}

      {workplace ? <WorkplaceMemberPanel memberId={user.id} {...workplace} /> : null}

      {/* Membership & access is admin-only. A coach never sees this panel, and its API routes (tier / pause / subscription /
          extra-sessions) enforce the same capabilities server-side: granting needs members.grantTier, the rest members.billing. */}
      {canEditBilling && subscription?.status === "paused" && subscription.activatesAt ? (
        <StartMembershipPanel memberId={user.id} startsOn={subscription.activatesAt} />
      ) : null}

      {canGrantTier || canEditBilling ? (
        <MembershipAccessPanel
          memberId={user.id}
          canGrant={canGrantTier}
          canEditBilling={canEditBilling}
          access={resolveMemberAccessForUser(user.id)}
          digitalPlan={describeDigitalPlan(findDigitalEntitlementsByUserId(user.id))}
          packages={packages}
          currentPackageId={subscription?.packageId ?? null}
          currentPlanName={subscriptionPlan?.name ?? null}
          currentStatus={subscription?.status ?? null}
          currentProvider={subscription?.provider ?? null}
          currentUpdatedAt={subscription?.updatedAt ?? null}
          currentPeriodEnd={subscription?.currentPeriodEnd ?? null}
          cancellation={bookedCancellation(subscription)}
          currentPausedUntil={subscription?.pausedUntil ?? null}
          passBalance={subscriptionPlan && subscription ? classPassBalance(subscriptionPlan, subscription) : null}
          purchasedPasses={purchasedPassBalance(user.id)}
          payable={payableOptions(staffUser)}
          passLedger={findPassLedgerByUserId(user.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, 6)}
        />
      ) : null}

      {/* Drink calculator */}
      {drinkSettings && drinkMix && drinkPlan ? (
        <div className="panel p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-lg font-semibold">Drink calculator</h3>
            <span className="text-xs text-muted-foreground">
              {describeDrinkSettings(drinkSettings)}
              {profile?.drinkSettingsUpdatedAt
                ? ` · updated ${formatMembershipDate(profile.drinkSettingsUpdatedAt)}`
                : ""}
            </span>
          </div>
          <div className="mt-4 grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
            {[
              { name: "Maltodextrin", amount: `${drinkMix.maltodextrinG} g` },
              { name: "Beta-alanine", amount: `${drinkMix.betaAlanineG} g` },
              { name: "Chia seeds", amount: `${drinkMix.chiaG} g` },
              { name: "Beetroot powder", amount: `${drinkMix.beetrootG} g` },
              { name: "Orange concentrate", amount: `${drinkMix.orangeMl} ml` },
              { name: "Salt", amount: `${drinkMix.saltG.toFixed(2)} g` },
            ].map((row) => (
              <div key={row.name} className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-muted-foreground">{row.name}</span>
                <span className="text-sm font-medium tabular-nums">{row.amount}</span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-muted-foreground tabular-nums">
            {drinkMix.carbsG.toFixed(0)} g carbs · {drinkMix.sodiumTotalMg} mg sodium ·{" "}
            {drinkMix.nitrateMg} mg nitrate · {drinkMix.calories} kcal
          </p>
          <p className="mt-1 text-xs text-muted-foreground">{drinkPlan.bottleAdvice}</p>
        </div>
      ) : null}

      {walled ? (
        <div className="panel p-6">
          <h3 className="text-lg font-semibold">Free / App Subscription tier</h3>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            This member&apos;s profile, workouts, nutrition, recovery, and messages stay private until
            they hold a Membership-tier subscription. Grant Membership above to unlock their data.
          </p>
        </div>
      ) : !profile ? (
        <div className="panel p-6">
          <h3 className="text-lg font-semibold">Profile</h3>
          <p className="mt-3 text-sm text-muted-foreground">No profile data for this account yet.</p>
        </div>
      ) : (
        <StaffMemberEditor
          userId={user.id}
          email={user.email}
          profile={profile}
          initialNotes={coachNote?.notes ?? ""}
          canManageAccount={canManageAccount}
        />
      )}

      {/* Dietary requirements (read-only for staff) */}
      {!walled && profile ? <DietaryRequirementsSummary profile={profile} /> : null}

      {/* Health check (PAR-Q): hidden from staff an admin has blocked from member health details */}
      {!walled && profile && !staffUser.hideMemberHealth ? <ParqSummary parq={profile.parq} /> : null}

      {/* Cycle tracking */}
      {!walled && profile?.cycleTrackingEligible ? (
        <div className="panel p-6">
          <h3 className="text-lg font-semibold">Cycle tracking</h3>
          {!profile.cycleTrackingEnabled ? (
            <p className="mt-3 text-sm text-muted-foreground">
              Member has not enabled cycle tracking.
            </p>
          ) : !cyclePrivacy ||
            (!cyclePrivacy.shareCurrentPhaseWithCoach &&
              !cyclePrivacy.shareExactDatesWithCoach &&
              !cyclePrivacy.shareNotesWithCoach) ? (
            <p className="mt-3 text-sm text-muted-foreground">
              Cycle tracking is private — the member has not shared any information with coaches.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              <p className="text-xs text-muted-foreground">
                Shown based on member&apos;s sharing preferences. Approximate only — not medical
                information.
              </p>
              {cycleSettings?.updatedAt ? (
                <p className="text-xs text-muted-foreground/50">
                  Updated{" "}
                  {new Date(cycleSettings.updatedAt).toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  })}
                </p>
              ) : null}
              {cyclePrivacy.shareCurrentPhaseWithCoach ? (
                phaseEstimate && phaseEstimate.phase !== "Unknown" ? (
                  <CyclePhaseCard
                    phaseEstimate={phaseEstimate}
                    periodLengthDays={cycleSettings?.periodLengthDays ?? null}
                    revealExactPosition={cyclePrivacy.shareExactDatesWithCoach}
                  />
                ) : (
                  <CycleInfoRow label="Approx. cycle day" value="Not enough data to estimate" />
                )
              ) : null}
              {cyclePrivacy.shareExactDatesWithCoach && cycleSettings?.lastPeriodStartDate ? (
                <CycleInfoRow
                  label="Last period start"
                  value={new Date(cycleSettings.lastPeriodStartDate).toLocaleDateString(undefined, {
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  })}
                />
              ) : null}
              {cyclePrivacy.shareNotesWithCoach && cycleSettings?.privateNotes ? (
                <CycleInfoRow label="Notes" value={cycleSettings.privateNotes} />
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {/* Pregnancy — private by default: the panel only exists once the
          member turns sharing on (any stage). Showing it otherwise, even
          as "not shared", would reveal the pregnancy. */}
      {!walled && profile?.cycleTrackingEligible && pregnancyStatus?.isPregnant && pregnancyStatus.shareWithCoach && pregnancyEstimate ? (
        <div className="panel p-6">
          <h3 className="text-lg font-semibold">Pregnancy</h3>
          <div className="mt-4 space-y-3">
            <p className="text-xs text-muted-foreground">
              Shared by the member. General guidance only — not medical information.
            </p>
            <CycleInfoRow
              label="Stage"
              value={
                pregnancyEstimate.weeksPregnant !== null
                  ? `${pregnancyEstimate.content?.label ?? ""} · week ${pregnancyEstimate.weeksPregnant}`
                  : pregnancyEstimate.content?.label ?? "—"
              }
            />
            {pregnancyTraining ? (
              <CycleInfoRow label="Effort" value={pregnancyTraining.effort} />
            ) : null}
            <p className="text-xs text-muted-foreground/70">
              Adjust programming for reduced high-fall-risk, high-impact, and prolonged supine work as
              appropriate for this stage. The member&apos;s workout reviews flag exercises that need a swap.
            </p>
          </div>
        </div>
      ) : null}

      {/* Menopause stage — only when the member shares it. */}
      {!walled && profile?.menopauseStage && profile.menopauseShareWithCoach ? (
        <div className="panel p-6">
          <h3 className="text-lg font-semibold">Menopause</h3>
          <div className="mt-4 space-y-3">
            <p className="text-xs text-muted-foreground">Shared by the member. General guidance only — not medical information.</p>
            <CycleInfoRow label="Stage" value={profile.menopauseStage === "perimenopause" ? "Perimenopause" : "Post-menopause"} />
            <p className="text-xs text-muted-foreground/70">
              Prioritise progressive strength training (2–3 times a week, building to heavy loads), gradual impact work and
              balance. If the member has low bone density, progress heavy and impact work carefully.
            </p>
          </div>
        </div>
      ) : null}

      {!walled ? (
        <>
          {/* Programme */}
          <div className="panel p-6">
            <h3 className="text-lg font-semibold">Programme</h3>
            {!programme ? (
              <p className="mt-3 text-sm text-muted-foreground">No programme assigned yet.</p>
            ) : (
              <div className="mt-3 space-y-2">
                <p className="text-base font-semibold">{programme.title}</p>
                <p className="text-sm text-muted-foreground">
                  Status: {programme.status}
                  {programme.phase ? ` · ${programme.phase}` : ""}
                </p>
                {programme.currentWeek != null && programme.totalWeeks != null ? (
                  <p className="text-sm text-muted-foreground">
                    Week {programme.currentWeek} of {programme.totalWeeks}
                  </p>
                ) : null}
                {programme.focus ? (
                  <p className="text-sm text-muted-foreground">{programme.focus}</p>
                ) : null}
                {programme.notes ? (
                  <p className="text-sm text-muted-foreground">Notes: {programme.notes}</p>
                ) : null}
              </div>
            )}
          </div>

          {/* Personal bests — fixed set of movements coaches care about most;
              matched loosely against whatever the member actually typed, since
              there's no canonical exercise-library entry enforced. */}
          <div className="panel p-6">
            <h3 className="text-lg font-semibold">Personal bests</h3>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {TRACKED_PERSONAL_BEST_EXERCISES.map(({ label, keywords }) => {
                const best = findPersonalBestByKeywords(personalBests, keywords);
                return (
                  <div key={label} className="well p-4">
                    <p className="text-sm font-medium">{label}</p>
                    {!best ? (
                      <p className="mt-1 text-sm text-muted-foreground">No data yet.</p>
                    ) : (
                      <div className="mt-1 space-y-0.5">
                        {best.heaviestWeight ? (
                          <p className="text-sm text-foreground">
                            {best.heaviestWeight.weightStr}
                            {best.heaviestWeight.reps !== null ? ` × ${best.heaviestWeight.reps}` : ""}
                            <span className="ml-1.5 text-xs text-muted-foreground">
                              {best.heaviestWeight.date}
                            </span>
                          </p>
                        ) : null}
                        {best.highestReps ? (
                          <p className="text-sm text-foreground">
                            {best.highestReps.reps} reps
                            <span className="ml-1.5 text-xs text-muted-foreground">
                              {best.highestReps.date}
                            </span>
                          </p>
                        ) : null}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Workout history */}
          <WorkoutHistoryPanel sessions={sessions} />

          {/* Recovery */}
          <div className="panel p-6">
            <h3 className="text-lg font-semibold">Recovery (last 7 entries)</h3>
            {recoveryLogs.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">No recovery check-ins logged yet.</p>
            ) : (
              <div className="mt-5 space-y-3">
                {recoveryLogs.map((log) => {
                  const load = trainingLoadForLog(log);
                  return (
                    <div
                      key={log.id}
                      className="well p-4"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <p className="text-xs text-muted-foreground">{log.date}</p>
                          <p className="mt-1 text-sm">
                            Sleep {log.sleepHours}h · Quality {log.sleepQuality}/10 · Soreness{" "}
                            {log.soreness}/10 · Fatigue {log.fatigue}/5
                          </p>
                          {log.trainingDurationMins !== null || log.rpe !== null ? (
                            <p className="mt-1 text-sm text-muted-foreground">
                              {log.trainingDurationMins !== null ? `${log.trainingDurationMins} min` : null}
                              {log.trainingDurationMins !== null && log.rpe !== null ? " · " : null}
                              {log.rpe !== null ? `RPE ${log.rpe}` : null}
                            </p>
                          ) : null}
                          {log.goal ? (
                            <p className="mt-1 text-sm text-muted-foreground">Goal: {log.goal}</p>
                          ) : null}
                          {log.notes ? (
                            <p className="mt-1 text-sm text-muted-foreground">Notes: {log.notes}</p>
                          ) : null}
                          {log.readinessScore !== null ? (
                            <p className="mt-2 text-xs text-muted-foreground">
                              {readinessGuidance(log.readinessScore)}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                          <span className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">
                            Readiness {log.readinessScore ?? "—"}/100
                          </span>
                          {load !== null ? (
                            <span className="rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">
                              Load {load}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Upcoming bookings */}
          <div className="panel p-6">
            <h3 className="text-lg font-semibold">Upcoming bookings</h3>
            {upcomingBookings.length === 0 ? (
              <p className="mt-3 text-sm text-muted-foreground">No upcoming bookings.</p>
            ) : (
              <div className="mt-5 space-y-3">
                {upcomingBookings.map((booking) => (
                  <div
                    key={booking.bookingId}
                    className="well p-4"
                  >
                    <p className="text-xs text-muted-foreground">
                      {booking.date} · {booking.startTime}
                    </p>
                    <h4 className="mt-1 text-base font-semibold">{booking.title}</h4>
                    <span className="mt-2 inline-block rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground">
                      {booking.durationMins} min
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Messages */}
          <div id="messages" className="panel scroll-mt-6 p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-lg font-semibold">Messages</h3>
              <Link href="/staff/messages" className="text-sm text-gold transition hover:text-gold/80">
                ← Back to Messages
              </Link>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Conversation with {profile?.fullName ?? user.email}.
            </p>
            <div className="mt-4">
              <MessagesThread messages={messages} currentUserRole="staff" memberId={user.id} />
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
}
