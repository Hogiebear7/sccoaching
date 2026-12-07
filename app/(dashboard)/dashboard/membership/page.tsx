import { cookies } from "next/headers";

import {
  findMembershipBillingOptions,
  findMembershipCategories,
  findMembershipPackages,
  findSubscriptionByUserId,
  findUserById,
} from "@/lib/db";
import { isBillingProviderConfigured } from "@/lib/billing";
import { bookedCancellation } from "@/lib/booked-cancellation";
import { sellableWhenOpenedFromApp } from "@/lib/catalog";
import { memberPaymentView } from "@/lib/gym-stripe";
import { isGlobalCatalogPackage, sameGym } from "@/lib/gym-scope";
import { canManageCard } from "@/lib/member-card";
import { isPeriodLapsed } from "@/lib/membership-status";
import { withoutCategoriesEmptiedByTrialRule } from "@/lib/intro-pass";
import { packageRefusal } from "@/lib/limited-offer";
import { membershipStartNote } from "@/lib/membership-start-note";
import { resolveSubscriptionEntitlement } from "@/lib/membership-entitlement";
import { expiringPassSummary, passClockStatus, purchasedPassBalance } from "@/lib/payments";
import { classPassBalance } from "@/lib/scheduling-status";
import { verifySession } from "@/lib/session";
import { memberWorkplaceView, priceOfferedTo } from "@/lib/workplace";
import { MembershipView } from "./MembershipView";
import { WorkplacePanel } from "./WorkplacePanel";

export default async function DashboardMembershipPage({
  searchParams,
}: {
  searchParams: Promise<{ passes?: string; membership?: string; source?: string }>;
}) {
  // Return-from-Stripe banner state; informational only — entitlements come
  // from the webhook, never from this redirect. Accept both param names.
  const { passes, membership, source } = await searchParams;
  const openedFromApp = source === "app";
  const raw = membership ?? passes;
  const passCheckoutStatus = raw === "pending" ? "pending" : raw === "cancelled" ? "cancelled" : null;

  const cookieStore = await cookies();
  const userId = verifySession(cookieStore.get("session")?.value)?.userId ?? null;
  const user = userId ? findUserById(userId) : undefined;

  if (!user) {
    return (
      <div className="space-y-8">
        <div>
          <h1 className="text-headline text-[40px]">Membership</h1>
        </div>
        <div className="surface-card p-5">
          <p className="text-sm text-muted-foreground">
            We couldn&apos;t load account data. Try logging out and back in.
          </p>
        </div>
      </div>
    );
  }

  const subscription = findSubscriptionByUserId(user.id);
  const currentPlan = resolveSubscriptionEntitlement(subscription);

  // "Your plan" awareness in the catalog: only mark the catalog package/option
  // a member is ACTIVELY on (active + not lapsed). A lapsed/past-due/canceled
  // member should be free to re-subscribe, so we don't mark or block those.
  // Legacy subscriptions (planId, no packageId) leave both null — nothing in
  // the catalog matches, so the browser shows no "Your plan" marker and the
  // status card above still names their plan. Graceful, documented fallback.
  const activeUnlapsed =
    subscription?.status === "active" &&
    !isPeriodLapsed({ status: subscription.status, currentPeriodEnd: subscription.currentPeriodEnd ?? null });
  const currentPackageId = activeUnlapsed ? subscription?.packageId ?? null : null;
  const currentBillingOptionId = activeUnlapsed ? subscription?.billingOptionId ?? null : null;

  // Only visible catalog rows reach members; entitlement stays on the package.
  //
  // The catalog is also scoped to the member's own gym, resolved from the
  // server-side session user (never a client value). Only categories carry a
  // gym (package -> category -> gymId), so a package is offered if it is the
  // platform-wide app-only package (the sole global exception, the same rule
  // checkout enforces) or its category is in the member's gym (gymId null =
  // primary gym). A package with no resolvable category fails closed. Billing
  // options follow their surviving package. The catalog view renders packages
  // and options only nested under categories, so categories are the member
  // gym's own plus those of the surviving (global) packages.
  const allCategories = findMembershipCategories();
  const hiddenTrialCategoryIds = new Set<string>(); // categories that lost a trial pass this member cannot buy
  const packages = findMembershipPackages().filter((p) => {
    if (!p.visible) return false;
    // The trial pass is hidden once the member has bought it or has had a membership (lib/intro-pass.ts).
    // Hidden when it cannot be bought: the trial pass once used, a limited offer outside its dates or for someone who has been a member (lib/limited-offer.ts).
    if (packageRefusal(p, user.id)) {
      hiddenTrialCategoryIds.add(p.categoryId);
      return false;
    }
    if (openedFromApp && !sellableWhenOpenedFromApp(p)) return false;
    if (isGlobalCatalogPackage(p)) return true;
    const category = allCategories.find((c) => c.id === p.categoryId);
    return !!category && sameGym(user, category);
  });
  const packageIds = new Set(packages.map((p) => p.id));
  // Workplace gyms (lib/workplace.ts): a price limited to one answer is only ever sent to someone who gave it, and nobody sees any price
  // until their details are confirmed and, if they are new, their induction is booked.
  const workplace = memberWorkplaceView(user);
  const billingOptions = findMembershipBillingOptions().filter((o) => o.visible && packageIds.has(o.packageId) && priceOfferedTo(o, user));
  const visibleCategoryIds = new Set([
    ...allCategories.filter((c) => sameGym(user, c)).map((c) => c.id),
    ...packages.map((p) => p.categoryId),
  ]);
  const categories = withoutCategoriesEmptiedByTrialRule(
    allCategories.filter((c) => c.visible && visibleCategoryIds.has(c.id)),
    hiddenTrialCategoryIds,
    new Set(packages.map((p) => p.categoryId))
  );

  const payment = memberPaymentView(user.gymId, billingOptions);

  const pricesHidden = !!workplace && !workplace.showPrices;
  // With a price limited to other people's answers taken out, a package may have nothing left to sell.
  const priced = new Set(billingOptions.map((o) => o.packageId));
  const shownPackages = pricesHidden ? [] : workplace ? packages.filter((p) => priced.has(p.id)) : packages;
  const shownCategories = pricesHidden ? [] : workplace ? categories.filter((c) => shownPackages.some((p) => p.categoryId === c.id)) : categories;

  const view = (
    <MembershipView
      categories={shownCategories}
      packages={shownPackages}
      billingOptions={pricesHidden ? [] : payment.billingOptions}
      pricesHidden={pricesHidden}
      currentPackageId={currentPackageId}
      currentBillingOptionId={currentBillingOptionId}
      currentPlanId={subscription?.packageId ?? null}
      currentPlanName={currentPlan?.name ?? null}
      subscriptionStatus={subscription?.status ?? null}
      subscriptionUpdatedAt={subscription?.updatedAt ?? null}
      subscriptionCurrentPeriodEnd={subscription?.currentPeriodEnd ?? null}
      subscriptionPausedUntil={subscription?.pausedUntil ?? null}
      passBalance={currentPlan && subscription ? classPassBalance(currentPlan, subscription) : null}
      purchasedPasses={purchasedPassBalance(user.id)}
      expiringPasses={expiringPassSummary(user.id, 30)}
      passClock={passClockStatus(user.id)}
      startNote={membershipStartNote(subscription)}
      passCheckoutStatus={passCheckoutStatus}
      billingConfigured={isBillingProviderConfigured()}
      payDirectTo={payment.payDirectTo}
      paidTo={payment.paidTo}
      subscriptionProvider={subscription?.provider ?? null}
      manageCard={canManageCard(user, subscription)}
      cancellation={bookedCancellation(subscription)}
      openedFromApp={openedFromApp}
    />
  );
  if (!workplace) return view;
  return (
    <div className="space-y-8">
      <WorkplacePanel view={workplace} />
      {view}
    </div>
  );
}
