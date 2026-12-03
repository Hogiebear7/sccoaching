// The words on a locked AI screen on the website. A gym membership includes the App Subscription features only while GYM_MEMBERSHIP_INCLUDES_APP is on.
import { gymBundleEnabled } from "./membership-entitlement";

export function aiLockCopy(): { body: string; membershipLink: boolean } {
  return gymBundleEnabled()
    ? { body: "It comes with a gym membership, or with the App Subscription in the S&C app. Logging workouts, food and recovery stays free.", membershipLink: true }
    : { body: "It comes with the App Subscription in the S&C app. Logging workouts, food and recovery stays free.", membershipLink: false };
}
