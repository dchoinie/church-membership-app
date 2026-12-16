import { NextResponse } from "next/server";
import { and, eq, isNull, ne, or } from "drizzle-orm";
import { Resend, type WebhookEventPayload } from "resend";

import { db } from "@/db";
import { churches, givingStatements, household, userChurches } from "@/db/schema";
import { user } from "@/auth-schema";
import { GIVING_STATEMENT_EMAIL_TAG, sendStatementBouncedEmail } from "@/lib/email";

export const dynamic = "force-dynamic";

const resend = new Resend(process.env.RESEND_API_KEY);

// How long to ask Resend to retry when the statement isn't found (see below)
const RETRY_WINDOW_MS = 10 * 60 * 1000;

/** Why an email wasn't delivered, or null for events that aren't about a failed delivery */
function getDeliveryFailure(event: WebhookEventPayload) {
  switch (event.type) {
    case "email.bounced":
      return { data: event.data, reason: event.data.bounce?.message };
    case "email.suppressed":
      // Resend won't send to an address that has bounced before
      return { data: event.data, reason: event.data.suppressed?.message };
    case "email.failed":
      return { data: event.data, reason: event.data.failed?.reason };
    default:
      return null;
  }
}

/** The person who sent the statement, or the church's admins if they no longer have access */
async function getNotifyEmails(churchId: string, sentBy: string | null): Promise<string[]> {
  const staff = await db
    .select({ id: user.id, email: user.email, role: userChurches.role })
    .from(userChurches)
    .innerJoin(user, eq(userChurches.userId, user.id))
    .where(eq(userChurches.churchId, churchId));

  const sender = staff.find((s) => s.id === sentBy);
  return sender ? [sender.email] : staff.filter((s) => s.role === "admin").map((s) => s.email);
}

/**
 * POST /api/resend/webhook
 * Resend calls this when an email bounces. If it was a giving statement, marks the statement as
 * bounced and emails the person who sent it.
 */
export async function POST(request: Request) {
  const webhookSecret = process.env.RESEND_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error("RESEND_WEBHOOK_SECRET is not set");
    return NextResponse.json({ error: "Webhook not configured" }, { status: 500 });
  }

  const payload = await request.text();
  let event: WebhookEventPayload;
  try {
    event = resend.webhooks.verify({
      payload,
      headers: {
        id: request.headers.get("svix-id") ?? "",
        timestamp: request.headers.get("svix-timestamp") ?? "",
        signature: request.headers.get("svix-signature") ?? "",
      },
      webhookSecret,
    });
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  const failure = getDeliveryFailure(event);
  if (!failure || failure.data.tags?.type !== GIVING_STATEMENT_EMAIL_TAG) {
    return NextResponse.json({ received: true });
  }

  try {
    const emailId = failure.data.email_id;
    const reason = failure.reason || "The email could not be delivered";

    // Resend can send the same event more than once: only the first one changes the statement,
    // so staff are only notified once
    const [statement] = await db
      .update(givingStatements)
      .set({ emailStatus: "bounced", emailError: reason })
      .where(
        and(
          eq(givingStatements.resendEmailId, emailId),
          or(isNull(givingStatements.emailStatus), ne(givingStatements.emailStatus, "bounced")),
        ),
      )
      .returning();

    if (!statement) {
      const [alreadyHandled] = await db
        .select({ id: givingStatements.id })
        .from(givingStatements)
        .where(eq(givingStatements.resendEmailId, emailId))
        .limit(1);

      // A bounce can arrive before the send has been saved. An error makes Resend try again
      // shortly. After a while, the statement must have been deleted, regenerated or sent again.
      const isRecent = Date.now() - new Date(event.created_at).getTime() < RETRY_WINDOW_MS;
      if (!alreadyHandled && isRecent) {
        return NextResponse.json({ error: "Statement not found yet" }, { status: 404 });
      }
      return NextResponse.json({ received: true });
    }

    // The statement is already marked, so a problem here mustn't fail the webhook
    try {
      const [details] = await db
        .select({ householdName: household.name, churchName: churches.name })
        .from(household)
        .innerJoin(churches, eq(household.churchId, churches.id))
        .where(eq(household.id, statement.householdId))
        .limit(1);

      await sendStatementBouncedEmail({
        to: await getNotifyEmails(statement.churchId, statement.sentBy),
        churchName: details?.churchName || "Simple Church Tools",
        householdName: details?.householdName || "a household",
        year: statement.year,
        recipientEmail: statement.sentTo || failure.data.to.join(", "),
        reason,
      });
    } catch (error) {
      console.error(`Could not notify staff about bounced statement ${statement.id}:`, error);
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("Error handling Resend webhook:", error);
    return NextResponse.json({ error: "Webhook handler failed" }, { status: 500 });
  }
}
