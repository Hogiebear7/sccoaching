import { bookedCancellation } from "@/lib/booked-cancellation";
import { resolveSubscriptionEntitlement } from "@/lib/membership-entitlement";
import { cookies } from "next/headers";

import { findProfileByUserId, findSubscriptionByUserId, findUserById } from "@/lib/db";
import { SUBSCRIPTION_STATUS_LABEL } from "@/lib/membership-status";
import { resolveSupportEmail } from "@/lib/support-contact";
import { verifySession } from "@/lib/session";
import { SettingsView } from "./SettingsView";

export default async function SettingsPage() {
  const cookieStore = await cookies();
  const userId = verifySession(cookieStore.get("session")?.value)?.userId ?? null;
  const user = userId ? findUserById(userId) : undefined;
  const profile = user ? findProfileByUserId(user.id) : undefined;

  if (!user || !profile) {
    return (
      <div className="space-y-8">
        <div>
          <h1 className="text-headline text-[40px]">Settings</h1>
        </div>
        <div className="surface-card p-5">
          <p className="text-sm text-muted-foreground">
            We couldn&apos;t load settings for this account. Try logging out and
            back in.
          </p>
        </div>
      </div>
    );
  }

  const subscription = findSubscriptionByUserId(user.id);
  const plan = resolveSubscriptionEntitlement(subscription);

  const cancellation = bookedCancellation(subscription);

  return (
    <SettingsView
      email={user.email}
      profile={profile}
      membership={{
        planName: plan?.name ?? null,
        statusLabel: subscription ? SUBSCRIPTION_STATUS_LABEL[subscription.status] : null,
        statusIsActive: subscription?.status === "active",
        startedAt: subscription?.createdAt ?? null,
        renewsAt: cancellation ? cancellation.endsAt : subscription?.currentPeriodEnd ?? null,
        cancelled: !!cancellation,
      }}
      supportEmail={resolveSupportEmail(user.gymId)}
      canDeleteAccount={user.role === "member"}
    />
  );
}
