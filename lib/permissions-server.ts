/**
 * Server-only permission functions
 * These functions require database access and should only be used in API routes
 */

import type { SubscriptionPlan } from "./permissions";
import { canManageGivingStatementsRole } from "./permissions";
import { isSetupComplete } from "./setup-helpers";
import { mustSetUp2FA } from "./account-security";

/**
 * Check if user can manage giving statements with DB lookup
 * Used in API routes to verify permissions. False if the church's subscription has
 * lapsed, or the user still has to verify their email or set up 2FA.
 */
export async function canManageGivingStatements(
  userId: string,
  churchId: string
): Promise<boolean> {
  // Server-only: Dynamic import to prevent client bundling
  if (typeof window !== "undefined") {
    throw new Error("canManageGivingStatements can only be called from server-side code");
  }
  
  try {
    const { db } = await import("@/db");
    const { userChurches, churches } = await import("@/db/schema");
    const { user } = await import("@/auth-schema");
    const { eq, and } = await import("drizzle-orm");

    // Get user's role and church subscription plan
    const result = await db
      .select({
        role: userChurches.role,
        subscriptionPlan: churches.subscriptionPlan,
        subscriptionStatus: churches.subscriptionStatus,
        pastDueSince: churches.pastDueSince,
        emailVerified: user.emailVerified,
        requires2FASetup: user.requires2FASetup,
        twoFactorEnabled: user.twoFactorEnabled,
        twoFactorExempt: user.twoFactorExempt,
      })
      .from(userChurches)
      .innerJoin(churches, eq(userChurches.churchId, churches.id))
      .innerJoin(user, eq(userChurches.userId, user.id))
      .where(and(eq(userChurches.userId, userId), eq(userChurches.churchId, churchId)))
      .limit(1);

    if (!result || result.length === 0) {
      return false;
    }

    if (!isSetupComplete(result[0]) || !result[0].emailVerified || mustSetUp2FA(result[0])) {
      return false;
    }

    const { role, subscriptionPlan } = result[0];
    
    // Use subscription plan directly (defaults to "basic" if null)
    const plan: SubscriptionPlan = (subscriptionPlan || "basic") as SubscriptionPlan;

    return canManageGivingStatementsRole(role, plan);
  } catch (error) {
    console.error("Error checking giving statements permission:", error);
    return false;
  }
}
