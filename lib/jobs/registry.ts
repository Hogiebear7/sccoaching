import { aiSpendAlertJob } from "./ai-spend-alert";
import { checkEmailUsageJob } from "./check-email-usage";
import { sendJourneyEmailsJob } from "./send-journey-emails";
import { sendFirstMonthEmailsJob } from "./send-first-month-emails";
import { sendNewYearEmailsJob } from "./send-new-year-emails";
import { startWaitingMembershipsJob } from "./start-waiting-memberships";
import { newsletterNudgeJob } from "./newsletter-nudge";
import { monthlyReportEmailJob } from "./monthly-report-email";
import { managerReportEmailJob } from "./manager-report-email";
import { cleanupPastWaitlistsJob } from "./cleanup-past-waitlists";
import { tenantMemberCheckJob } from "./tenant-member-check";
import { tenantMemberHighWaterJob } from "./tenant-member-high-water";
import { goLiveReminderJob } from "./go-live-reminder";
import { unpaidGymCleanupJob } from "./unpaid-gym-cleanup";
import { gymEmailDomainCheckJob } from "./gym-email-domain-check";
import { tenantAiCapNoticeJob } from "./tenant-ai-cap-notice";
import { detectNoShowsJob } from "./detect-no-shows";
import { dropLapsedManualMembershipsJob } from "./drop-lapsed-manual-memberships";
import { expireStaleCheckoutsJob } from "./expire-stale-checkouts";
import { generateClassSeriesJob } from "./generate-class-series";
import { notifyCommunityChallengesJob } from "./notify-community-challenges";
import { notifyExpiringPassesJob } from "./notify-expiring-passes";
import { notifyLowPassBalanceJob } from "./notify-low-pass-balance";
import { notifyLapsedMembershipsJob } from "./notify-lapsed-memberships";
import { notifyPregnancyGoalResumeJob } from "./notify-pregnancy-goal-resume";
import { processWaitlistOffersJob } from "./process-waitlist-offers";
import { reconcileAppStorePurchasesJob } from "./reconcile-app-store-purchases";
import { reconcileGooglePlayPurchasesJob } from "./reconcile-google-play-purchases";
import { retryGooglePlayAcknowledgementsJob } from "./retry-google-play-acknowledgements";
import { purgeExpiredResetTokensJob } from "./purge-expired-reset-tokens";
import { purgeOldRecoveryLogsJob } from "./purge-old-recovery-logs";
import { refreshBrandedFoodCacheJob } from "./refresh-branded-food-cache";
import { resumePausedMembershipsJob } from "./resume-paused-memberships";
import { sendCheckinPromptsJob } from "./send-checkin-prompts";
import { sendClassRemindersJob } from "./send-class-reminders";
import { sendProgrammeCheckinsJob } from "./send-programme-checkins";
import { sendProgrammeRemindersJob } from "./send-programme-reminders";
import { workplaceSignupsJob } from "./workplace-signups";
import type { JobDefinition } from "./types";

// Execution order:
// 1. Billing transitions (subscriptions must be current before other jobs read them).
// 2. Waitlist offer processing (expire stale offers, cascade, narrow windows).
// 3. Class reminders (reads effective bookings, not waitlist).
// 4. No-show detection (reads bookings for classes that have already ended).
// 5. Waitlist cleanup (purges terminal records for past classes).
// 6. Storage hygiene / independent maintenance (order doesn't matter).
export const ALL_JOBS: JobDefinition[] = [
  expireStaleCheckoutsJob,
  reconcileGooglePlayPurchasesJob,
  reconcileAppStorePurchasesJob,
  retryGooglePlayAcknowledgementsJob,
  notifyLapsedMembershipsJob,
  dropLapsedManualMembershipsJob,
  notifyExpiringPassesJob,
  notifyLowPassBalanceJob,
  resumePausedMembershipsJob,
  startWaitingMembershipsJob,
  generateClassSeriesJob,
  processWaitlistOffersJob,
  workplaceSignupsJob,
  sendClassRemindersJob,
  sendCheckinPromptsJob,
  sendProgrammeRemindersJob,
  sendProgrammeCheckinsJob,
  notifyPregnancyGoalResumeJob,
  notifyCommunityChallengesJob,
  aiSpendAlertJob,
  checkEmailUsageJob,
  sendJourneyEmailsJob,
  sendNewYearEmailsJob,
  sendFirstMonthEmailsJob,
  newsletterNudgeJob,
  monthlyReportEmailJob,
  managerReportEmailJob,
  detectNoShowsJob,
  cleanupPastWaitlistsJob,
  purgeExpiredResetTokensJob,
  purgeOldRecoveryLogsJob,
  refreshBrandedFoodCacheJob,
  tenantMemberHighWaterJob,
  tenantMemberCheckJob,
  tenantAiCapNoticeJob,
  gymEmailDomainCheckJob,
  goLiveReminderJob,
  unpaidGymCleanupJob,
];
