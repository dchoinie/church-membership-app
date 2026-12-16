/**
 * Utility functions for checking setup completion status
 */

/** How long a church keeps access after a payment first fails */
export const PAYMENT_GRACE_PERIOD_DAYS = 14;

interface Church {
  subscriptionStatus: "active" | "past_due" | "canceled" | "unpaid";
  pastDueSince?: Date | string | null;
}

/**
 * Check if a church may use the app. True when:
 * - Subscription status is "active", or
 * - It is "past_due" and still within the grace period
 */
export function isSetupComplete(church: Church | null): boolean {
  if (!church) {
    return false;
  }

  if (church.subscriptionStatus === "active") {
    return true;
  }

  if (church.subscriptionStatus === "past_due") {
    // Every write of past_due also sets the date; if it's missing, don't lock out a paying church
    if (!church.pastDueSince) return true;
    const graceEndsAt =
      new Date(church.pastDueSince).getTime() + PAYMENT_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000;
    return Date.now() < graceEndsAt;
  }

  return false;
}

