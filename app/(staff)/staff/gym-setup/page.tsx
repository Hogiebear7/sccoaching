import Link from "next/link";

import { countsOnlyPaidMembers, platformMemberCount } from "@/lib/platform-members";
import { gymAiUsage } from "@/lib/ai-gym-cap";
import { aiTopUpEnabled, topUpExpiresAt, topUpMinEur } from "@/lib/ai-topup";
import { findClasses, findGymById, findMembersInGym, findStaffUsers } from "@/lib/db";
import { resolveBranding } from "@/lib/gym-branding";
import { getConfiguredEmailFrom } from "@/lib/app-config";
import { bareAddress, domainStateText, gymMayUseCustomEmailDomain } from "@/lib/gym-email-domain";
import { requireStaffPage } from "@/lib/staff-auth";
import { tenantAccess } from "@/lib/tenant-billing";
import { canExtendDraft, draftCountdownText, draftExpiresAt, draftIdleHoursFromEnv } from "@/lib/gym-draft-expiry";
import { gymIsLive, gymNotLive, REFUND_WINDOWS_TEXT } from "@/lib/tenant-live";
import { SaveSetupCard } from "./SaveSetupCard";
import { bandRank, MEMBER_CHECK_CONTACT } from "@/lib/tenant-member-check";
import { BAND_RULE_TEXT, bandForCount, bandLabel, tenantPriceMap } from "@/lib/tenant-pricing";
import { tenantSubscriptionConfigured } from "@/lib/tenant-subscription";
import { BrandingForm } from "./BrandingForm";
import { gymSearchCode } from "@/lib/gym-search-code";
import { GymProfileCard } from "./GymProfileCard";
import { EmailDomainCard } from "./EmailDomainCard";
import { SubscriptionCard } from "./SubscriptionCard";
import { TopUpCard } from "./TopUpCard";

// A tenant gym's setup page: the checklist for getting a new gym ready, and the form for its logo and accent colour. Each tick is worked out from the gym's real data, so it
// cannot drift from what is actually set up. The S&C primary gym has no tenant record to set up and is shown a short note instead.
export default async function StaffGymSetupPage({ searchParams }: { searchParams?: Promise<{ subscription?: string; topup?: string }> }) {
  const user = await requireStaffPage("gym.manageBranding", { allowNotLive: true });
  const gym = user.gymId ? findGymById(user.gymId) : undefined;
  if (!gym) {
    return (
      <div className="max-w-xl space-y-3">
        <h1 className="text-xl font-semibold text-zinc-50">Gym setup</h1>
        <p className="text-sm text-zinc-400">This page is for gyms set up on the platform. S&C Performance Coaching&apos;s own brand and set-up are managed by the platform team.</p>
      </div>
    );
  }

  const resolved = resolveBranding(gym);
  const classCount = findClasses().filter((c) => c.gymId === gym.id).length;
  const staffCount = findStaffUsers().filter((u) => u.gymId === gym.id && !u.archivedAt).length;
  const memberCount = findMembersInGym(gym.id).length;
  const billing = tenantAccess(gym, new Date());
  const aiUsage = gymAiUsage(gym.id);
  const aiPercent = aiUsage ? Math.min(100, Math.round(aiUsage.share * 100)) : null;
  // Top-ups (lib/ai-topup.ts): off unless TENANT_AI_TOPUP_ENABLED is on, and only for a live, paid gym. The date is when credit bought today stops being valid.
  const topUpValidUntil = aiTopUpEnabled() && gymIsLive(gym) && gym.platformBilling?.stripeCustomerId ? topUpExpiresAt(gym.platformBilling.firstPaidAt ?? gym.createdAt, new Date().getTime()) : null;
  const dayText = (iso: string) => new Date(iso).toLocaleDateString("en-IE", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Dublin" });

  // Each step links to where it is done: a section further down this page, or the staff page for it. The approval step is the platform team's, so it has no link.
  const steps: { done: boolean; title: string; detail: string; href?: string; cta?: string }[] = [
    { done: resolved.custom, title: "Add your logo and accent colour", detail: "Your members see these in the app and on the website. Until you set them, they see the S&C look.", href: "#branding-heading", cta: "Add logo and colour" },
    { done: Boolean(gym.tagline && gym.description), title: "Write your gym's tagline and description", detail: "Shown in the gym directory once you are approved.", href: "#profile-heading", cta: "Write them" },
    { done: gym.latitude !== null && gym.longitude !== null, title: "Confirm your address on the map", detail: "Needed so members nearby can find you. Enter it below and we place it on the map.", href: "#profile-heading", cta: "Enter address" },
    { done: gym.status === "active", title: "Get approved for the directory", detail: gym.status === "pending" ? "Your gym is waiting for approval. You can set everything up in the meantime." : gym.status === "suspended" ? "Your listing is paused. Contact the platform team." : "You are listed." },
    { done: classCount > 0, title: "Create your first class", detail: "Add a class members can book.", href: "/staff/classes", cta: "Open classes" },
    { done: staffCount > 1, title: "Invite your coaches", detail: "Give each coach the role that fits what they should see.", href: "/staff/staff-users", cta: "Open staff" },
    { done: memberCount > 0, title: "Invite your first members", detail: "Send invites by email, or share your gym's invite link.", href: "/staff/members", cta: "Open members" },
    { done: billing.state === "active" && Boolean(gym.platformBilling), title: "Platform subscription paid", detail: gym.platformBilling ? "Your S&C platform subscription is up to date." : "Subscribe below (or use the payment link the platform team sends you).", href: "#subscription-heading", cta: gym.platformBilling ? "View subscription" : "Subscribe" },
  ];
  const doneCount = steps.filter((s) => s.done).length;
  const params = await searchParams;
  const returned = params?.subscription;
  const topUpReturned = params?.topup;
  const band = gym.platformBilling?.band;
  // A paying gym with more members (or a bigger busiest day this period) than its plan covers can move up now; the first-week check (lib/tenant-member-check.ts) warns and then pauses it.
  const billedCount = platformMemberCount(gym.id);
  const neededBand = band ? bandForCount(Math.max(gym.platformBilling?.memberHighWater?.peak ?? 0, billedCount)) : null;
  const upgradeTo = tenantPriceMap() && band && neededBand && gym.platformBilling?.stripeCustomerId && bandRank(neededBand) > bandRank(band) ? neededBand : null;
  const memberCheck = gym.platformBilling?.memberCheck;
  const memberCheckOpen = memberCheck?.status === "warned" || memberCheck?.status === "locked";
  const planNote = tenantPriceMap()
    ? `${band ? `Your plan: ${bandLabel(band)}. You have ${billedCount} ${countsOnlyPaidMembers(gym.id) ? "paying members (people registered without a membership are not counted)" : "members"} now; the most this period is ${Math.max(gym.platformBilling?.memberHighWater?.peak ?? 0, billedCount)}. ` : "Your plan is set by your gym's size: up to 50 members, 51 to 100, 101 to 150, 151 to 300, 301 to 500, or more than 500. "}${BAND_RULE_TEXT} You are told by notification and email when you are close to the top of your plan and when you go over it.`
    : null;
  const statusLine = !gym.platformBilling
    ? "You have not subscribed to the S&C platform yet."
    : billing.state === "active"
      ? `Your platform subscription is paid up to ${billing.paidThrough}.`
      : billing.state === "grace"
        ? `Your platform payment is overdue. Access pauses in ${billing.graceDaysLeft ?? "a few"} day${billing.graceDaysLeft === 1 ? "" : "s"} unless it is paid.`
        : "Your platform subscription is overdue and access is paused.";

  const profileSection = (
    <section id="profile-heading" aria-labelledby="profile-title" className="scroll-mt-20 space-y-2">
      <h2 id="profile-title" className="text-base font-semibold text-zinc-50">Your gym&apos;s details</h2>
      <GymProfileCard
        initial={{ tagline: gym.tagline ?? "", description: gym.description ?? "", contactEmail: gym.contactEmail, addressLine: gym.addressLine, located: gym.latitude !== null && gym.longitude !== null, contactPhone: gym.contactPhone ?? "", hideContactEmail: gym.hideContactEmail === true, hideContactPhone: gym.hideContactPhone === true, eircode: gym.eircode ?? "", searchCode: gymSearchCode(gym) }}
      />
    </section>
  );
  const brandingSection = (
    <section aria-labelledby="branding-heading" className="scroll-mt-20 space-y-3">
      <h2 id="branding-heading" className="text-base font-semibold text-zinc-50">Logo and accent colour</h2>
      <BrandingForm initialAccent={gym.branding?.accentColor ?? ""} initialLogo={gym.branding?.logoUrl ?? ""} initialBackground={gym.branding?.logoBackground ?? "dark"} gymName={gym.name} />
    </section>
  );
  const subscriptionSection = (
    <section aria-labelledby="subscription-heading" className="scroll-mt-20 space-y-3">
      <h2 id="subscription-heading" className="text-base font-semibold text-zinc-50">Platform subscription</h2>
      {memberCheckOpen && upgradeTo ? (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {memberCheck?.status === "locked"
            ? "Your gym is paused because it has more members than its plan covers."
            : `Your gym has more members than its plan covers. Please move up by ${memberCheck?.lockAt ? dayText(memberCheck.lockAt) : "the date we emailed you"}, or access will be paused.`}{" "}
          Moving up costs only the difference for the rest of this billing month. If you think this is a mistake, contact {MEMBER_CHECK_CONTACT}.
        </p>
      ) : null}
      <SubscriptionCard
        enabled={tenantSubscriptionConfigured()}
        hasCustomer={Boolean(gym.platformBilling?.stripeCustomerId ?? gym.pendingStripeCustomerId)}
        statusLine={statusLine}
        planNote={planNote}
        justReturned={returned === "success" || returned === "cancelled" ? returned : null}
        askMemberCount={Boolean(tenantPriceMap()) && !gym.platformBilling}
        upgrade={upgradeTo ? { label: bandLabel(upgradeTo), urgent: memberCheckOpen } : null}
      />
    </section>
  );

  // Not paid yet (lib/tenant-live.ts, off by default): make the profile, then pay. Nothing else is offered until then.
  if (gymNotLive(gym)) {
    return (
      <div className="max-w-2xl space-y-8">
        <header>
          <h1 className="text-xl font-semibold text-zinc-50">Open {gym.name}</h1>
          <p className="mt-1 text-sm text-zinc-400">
            First add your gym&apos;s details (and your logo, if you have it). Then subscribe below. Your gym opens as soon as the payment is confirmed, and classes, prices, staff and members all appear here. {REFUND_WINDOWS_TEXT}
          </p>
        </header>
        {profileSection}
        {brandingSection}
        {subscriptionSection}
        <SaveSetupCard expiresText={draftCountdownText(draftExpiresAt(gym, draftIdleHoursFromEnv()), new Date())} canExtend={canExtendDraft(gym)} />
      </div>
    );
  }

  return (
    <div className="max-w-2xl space-y-8">
      <header>
        <h1 className="text-xl font-semibold text-zinc-50">Set up {gym.name}</h1>
        <p className="mt-1 text-sm text-zinc-400">
          {doneCount} of {steps.length} done. New here? Read the <Link href="/staff/gym-guide" className="underline underline-offset-2 hover:text-zinc-100">gym guide</Link>.
        </p>
      </header>

      <ol className="space-y-2" aria-label="Setup checklist">
        {steps.map((s) => {
          const body = (
            <>
              <span aria-hidden="true" className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${s.done ? "bg-emerald-400 text-emerald-950" : "border border-white/25 text-transparent"}`}>
                ✓
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-zinc-100">
                  {s.title}
                  <span className="sr-only">{s.done ? " (done)" : " (not done yet)"}</span>
                </span>
                <span className="block text-xs text-zinc-400">{s.detail}</span>
              </span>
              {s.href ? (
                <span aria-hidden="true" className="ml-auto shrink-0 self-center text-xs font-semibold text-gold">
                  {s.done ? "Edit" : s.cta ?? "Open"} →
                </span>
              ) : null}
            </>
          );
          return (
            <li key={s.title}>
              {s.href ? (
                <Link href={s.href} className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3 transition-colors hover:border-white/25 hover:bg-white/[0.06]">
                  {body}
                </Link>
              ) : (
                <div className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3">{body}</div>
              )}
            </li>
          );
        })}
      </ol>

      {subscriptionSection}

      {aiPercent !== null ? (
        <section aria-labelledby="ai-heading" className="space-y-2">
          <h2 id="ai-heading" className="text-base font-semibold text-zinc-50">AI allowance</h2>
          <div className="space-y-2 rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <p className="text-sm text-zinc-300">Your gym has used {aiPercent}% of its AI allowance for the last 30 days. Everyone in the gym, members and staff, shares it.</p>
            <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={aiPercent} aria-label="AI allowance used" className="h-2 overflow-hidden rounded-full bg-white/10">
              <div className={`h-full rounded-full ${aiPercent >= 100 ? "bg-red-400" : aiPercent >= 80 ? "bg-amber-400" : "bg-emerald-400"}`} style={{ width: `${aiPercent}%` }} />
            </div>
            <p className="text-xs leading-relaxed text-zinc-400">If it runs out, AI features pause for your members until usage from earlier days drops out of the 30 days. Everything else keeps working. A bigger plan has a bigger allowance. You are told by notification and email when you reach 80% and when it runs out.</p>
            {aiUsage?.credit ? (
              <p className="text-xs leading-relaxed text-zinc-300">
                Top-up credit: {aiUsage.credit.percentLeft}% left, included in the bar above. {aiUsage.credit.active.length === 1 ? "It is" : "The soonest is"} valid until {dayText(aiUsage.credit.active[0].expiresAt)}.
              </p>
            ) : null}
            {topUpReturned === "success" ? <p className="text-xs text-foreground">Thank you. Your top-up is added as soon as the payment is confirmed, usually within a minute. Refresh this page to see it.</p> : null}
            {topUpReturned === "cancelled" ? <p className="text-xs text-zinc-400">No payment was taken.</p> : null}
            {topUpValidUntil ? <TopUpCard validUntilText={dayText(topUpValidUntil)} minEur={topUpMinEur()} /> : null}
          </div>
        </section>
      ) : null}

      {profileSection}

      <section aria-labelledby="email-heading" className="space-y-2">
        <h2 id="email-heading" className="text-base font-semibold text-zinc-50">Where your emails come from</h2>
        <EmailDomainCard
          gymName={gym.name}
          contactEmail={gym.contactEmail}
          sendingAddress={bareAddress(getConfiguredEmailFrom() || "onboarding@resend.dev")}
          initial={{ allowed: gymMayUseCustomEmailDomain(gym), domain: gym.emailDomain ?? null, ...domainStateText(gym.emailDomain) }}
        />
      </section>

      {brandingSection}
    </div>
  );
}
