import { NextResponse } from "next/server";
import Stripe from "stripe";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { churches } from "@/db/schema";
import { requireAdmin } from "@/lib/api-helpers";
import { checkCsrfToken } from "@/lib/csrf";
import { createErrorResponse } from "@/lib/error-handler";
import { getSubscription, updateSubscriptionPlan } from "@/lib/stripe";

/**
 * POST /api/stripe/change-plan
 * Moves the church's existing subscription to another plan. Never use checkout for this: it
 * starts a second subscription, and the church pays for both.
 *
 * Body: { plan: "basic" | "premium" }
 */
export async function POST(request: Request) {
  try {
    const csrfError = await checkCsrfToken(request);
    if (csrfError) return csrfError;

    const { churchId } = await requireAdmin(request);
    const { plan } = await request.json();

    if (plan !== "basic" && plan !== "premium") {
      return NextResponse.json({ error: "Invalid subscription plan" }, { status: 400 });
    }

    const church = await db.query.churches.findFirst({
      where: eq(churches.id, churchId),
      columns: { stripeCustomerId: true, stripeSubscriptionId: true },
    });

    if (!church?.stripeSubscriptionId) {
      return NextResponse.json({ error: "No subscription to change" }, { status: 400 });
    }

    // Ask Stripe rather than trusting our copy, which can lag behind
    const subscription = await getSubscription(church.stripeSubscriptionId);

    if (subscription.customer !== church.stripeCustomerId) {
      return NextResponse.json({ error: "Invalid church or customer" }, { status: 403 });
    }

    if (subscription.status !== "active" && subscription.status !== "trialing") {
      return NextResponse.json(
        { error: "Your last payment didn't go through. Update your payment details before changing plans." },
        { status: 409 },
      );
    }

    try {
      await updateSubscriptionPlan(subscription, plan);
    } catch (error) {
      // The charge failed, so Stripe left the subscription on its current plan
      if (error instanceof Stripe.errors.StripeError && error.statusCode === 402) {
        return NextResponse.json(
          { error: "Your card was declined, so your plan hasn't changed. Update your payment details and try again." },
          { status: 402 },
        );
      }
      throw error;
    }

    // The webhook also sets this; doing it here shows the new plan right away
    await db.update(churches).set({ subscriptionPlan: plan }).where(eq(churches.id, churchId));

    return NextResponse.json({ plan });
  } catch (error) {
    return createErrorResponse(error);
  }
}
