import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getTenantFromRequest } from "@/lib/tenant-context";
import { verifyUserBelongsToChurch, getUserChurchRole } from "@/lib/tenant-db";
import { handleAuthError } from "@/lib/error-handler";
import { isSetupComplete } from "@/lib/setup-helpers";
import { assertAccountSecured } from "@/lib/account-security";
import {
  canEditMembers,
  canEditGiving,
  canEditAttendance,
  canViewReports,
  canViewAnalytics,
  canViewGivingDetails,
  type SubscriptionPlan,
} from "@/lib/permissions";

/**
 * Get authenticated user and tenant context for API routes
 * Returns { user, churchId } or throws error response
 * 
 * For super admins: Allows overriding churchId via ?churchId query param or x-church-id header
 * This allows super admins to access any church's data regardless of subdomain
 *
 * Throws EMAIL_NOT_VERIFIED or TWO_FACTOR_SETUP_REQUIRED if the user still has to do those.
 *
 * Throws SUBSCRIPTION_REQUIRED if the church's subscription has lapsed (super admins are exempt).
 * Pass allowLapsed only for what a lapsed church needs to pay or get help.
 */
export async function getAuthContext(
  request: Request,
  { allowLapsed = false }: { allowLapsed?: boolean } = {},
): Promise<{
  user: { id: string; email: string; role: string; isSuperAdmin: boolean };
  churchId: string;
}> {
  // Get session - in API routes, use request headers directly
  // Using next/headers() in API routes can fail in production environments
  // Request headers work reliably in all environments
  const requestHeaders = new Headers();
  request.headers.forEach((value, key) => {
    requestHeaders.set(key, value);
  });
  
  // Ensure cookies are properly set (critical for session authentication)
  const cookieHeader = request.headers.get("cookie");
  if (cookieHeader) {
    requestHeaders.set("cookie", cookieHeader);
  }
  
  const session = await auth.api.getSession({
    headers: requestHeaders,
  });

  if (!session?.user) {
    throw new Error("UNAUTHORIZED");
  }

  // Get full user record first to check if super admin
  const { db } = await import("@/db");
  const { user } = await import("@/auth-schema");
  const { eq } = await import("drizzle-orm");

  const userRecord = await db.query.user.findFirst({
    where: eq(user.id, session.user.id),
  });

  if (!userRecord) {
    throw new Error("USER_NOT_FOUND");
  }

  assertAccountSecured(userRecord);

  // For super admins: Check if they're overriding the churchId
  let churchId: string | null = null;
  if (userRecord.isSuperAdmin) {
    // Super admins can override churchId via query param or header
    const url = new URL(request.url);
    const queryChurchId = url.searchParams.get("churchId");
    const headerChurchId = request.headers.get("x-church-id-override");
    
    if (queryChurchId || headerChurchId) {
      churchId = queryChurchId || headerChurchId;
    }
  }

  // If no override, get tenant context from subdomain
  if (!churchId) {
    churchId = await getTenantFromRequest(request);
  }

  if (!churchId) {
    throw new Error("TENANT_NOT_FOUND");
  }

  // Verify user belongs to church (unless super admin)
  if (!userRecord.isSuperAdmin) {
    const belongs = await verifyUserBelongsToChurch(userRecord.id, churchId);
    if (!belongs) {
      throw new Error("FORBIDDEN");
    }
  }

  // For super admins overriding churchId, verify the church exists
  if (userRecord.isSuperAdmin && (new URL(request.url).searchParams.get("churchId") || request.headers.get("x-church-id-override"))) {
    const { churches } = await import("@/db/schema");
    const church = await db.query.churches.findFirst({
      where: eq(churches.id, churchId),
    });
    if (!church) {
      throw new Error("TENANT_NOT_FOUND");
    }
  }

  // Get user's role for this specific church from junction table
  // For super admins, use their global role (they can access any church)
  let role: string = userRecord.role;
  if (!userRecord.isSuperAdmin) {
    const churchRole = await getUserChurchRole(userRecord.id, churchId);
    if (churchRole) {
      role = churchRole as string;
    } else {
      // User doesn't belong to this church (shouldn't happen after verifyUserBelongsToChurch check)
      throw new Error("FORBIDDEN");
    }

    if (!allowLapsed) {
      const { churches } = await import("@/db/schema");
      const church = await db.query.churches.findFirst({
        where: eq(churches.id, churchId),
        columns: { subscriptionStatus: true, pastDueSince: true },
      });
      if (!isSetupComplete(church ?? null)) {
        throw new Error("SUBSCRIPTION_REQUIRED");
      }
    }
  }

  return {
    user: {
      id: userRecord.id,
      email: userRecord.email,
      role,
      isSuperAdmin: userRecord.isSuperAdmin,
    },
    churchId,
  };
}

/**
 * Require admin role - throws error if user is not admin or super admin
 * Use this in POST/PUT/DELETE endpoints to prevent viewers from modifying data
 * Also use for user management operations (admin only)
 */
export async function requireAdmin(
  request: Request,
  options?: { allowLapsed?: boolean },
): Promise<{
  user: { id: string; email: string; role: string; isSuperAdmin: boolean };
  churchId: string;
}> {
  const context = await getAuthContext(request, options);

  // Super admins can always perform admin actions
  if (context.user.isSuperAdmin) {
    return context;
  }

  // Check if user is admin (not viewer)
  if (context.user.role !== "admin") {
    throw new Error("FORBIDDEN");
  }

  return context;
}

/**
 * Require specific permission - throws error if user doesn't have the required permission
 * Fetches church subscription plan and checks permission based on role and plan
 */
export async function requirePermission(
  permission:
    | "members_edit"
    | "giving_edit"
    | "attendance_edit"
    | "reports_view"
    | "analytics_view"
    | "giving_details_view"
    | "envelope_lookup",
  request: Request,
): Promise<{
  user: { id: string; email: string; role: string; isSuperAdmin: boolean };
  churchId: string;
  subscriptionPlan: SubscriptionPlan;
}> {
  const context = await getAuthContext(request);

  // Super admins can always perform any action
  if (context.user.isSuperAdmin) {
    // Fetch subscription plan for consistency
    const { db } = await import("@/db");
    const { churches } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");

    const church = await db.query.churches.findFirst({
      where: eq(churches.id, context.churchId),
    });

    return {
      ...context,
      subscriptionPlan: (church?.subscriptionPlan || "basic") as SubscriptionPlan,
    };
  }

  // Fetch church subscription plan
  const { db } = await import("@/db");
  const { churches } = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");

  const church = await db.query.churches.findFirst({
    where: eq(churches.id, context.churchId),
  });

  if (!church) {
    throw new Error("TENANT_NOT_FOUND");
  }

  const subscriptionPlan = (church.subscriptionPlan || "basic") as SubscriptionPlan;

  // Check permission based on role and subscription plan
  let hasPermission = false;

  switch (permission) {
    case "members_edit":
      hasPermission = canEditMembers(context.user.role, subscriptionPlan);
      break;
    case "giving_edit":
      hasPermission = canEditGiving(context.user.role, subscriptionPlan);
      break;
    case "attendance_edit":
      hasPermission = canEditAttendance(context.user.role, subscriptionPlan);
      break;
    case "reports_view":
      hasPermission = canViewReports(context.user.role, subscriptionPlan);
      break;
    case "analytics_view":
      hasPermission = canViewAnalytics(context.user.role, subscriptionPlan);
      break;
    case "giving_details_view":
      hasPermission = canViewGivingDetails(context.user.role, subscriptionPlan);
      break;
    case "envelope_lookup":
      // Names and envelope numbers only (no amounts): counters and report viewers
      hasPermission =
        canEditGiving(context.user.role, subscriptionPlan) ||
        canViewReports(context.user.role, subscriptionPlan);
      break;
  }

  if (!hasPermission) {
    throw new Error("FORBIDDEN");
  }

  return {
    ...context,
    subscriptionPlan,
  };
}

/**
 * Get the auth context plus whether the user may see donor names next to amounts.
 * Does not throw for users without access: callers should mask donor identity instead.
 */
export async function getGivingAccess(request: Request): Promise<{
  user: { id: string; email: string; role: string; isSuperAdmin: boolean };
  churchId: string;
  canViewGivingDetails: boolean;
}> {
  const context = await getAuthContext(request);

  if (context.user.isSuperAdmin) {
    return { ...context, canViewGivingDetails: true };
  }

  const { db } = await import("@/db");
  const { churches } = await import("@/db/schema");
  const { eq } = await import("drizzle-orm");

  const church = await db.query.churches.findFirst({
    where: eq(churches.id, context.churchId),
  });

  const subscriptionPlan = (church?.subscriptionPlan || "basic") as SubscriptionPlan;

  return {
    ...context,
    canViewGivingDetails: canViewGivingDetails(context.user.role, subscriptionPlan),
  };
}

// Re-export handleAuthError for backward compatibility
export { handleAuthError };

