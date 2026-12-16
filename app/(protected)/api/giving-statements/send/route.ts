import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { getTenantFromRequest } from "@/lib/tenant-context";
import { db } from "@/db";
import { givingStatements, household, members, churches } from "@/db/schema";
import { eq, and, isNotNull, sql } from "drizzle-orm";
import { canManageGivingStatements } from "@/lib/permissions-server";
import { sendGivingStatementEmail } from "@/lib/email";
import { checkCsrfToken } from "@/lib/csrf";

export const dynamic = "force-dynamic";

/**
 * POST /api/giving-statements/send
 * Emails one giving statement to its household. Statements are sent one at a time on purpose,
 * to stay within the email service's sending limits.
 * 
 * Body:
 * - statementId: string
 */
export async function POST(request: Request) {
  try {
    const csrfError = await checkCsrfToken(request);
    if (csrfError) {
      return csrfError;
    }

    const session = await auth.api.getSession({
      headers: await headers(),
    });
    
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    
    const userId = session.user.id;
    const churchId = await getTenantFromRequest(request);

    if (!churchId || !userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Check permissions
    const hasPermission = await canManageGivingStatements(userId, churchId);
    if (!hasPermission) {
      return NextResponse.json(
        { error: "You do not have permission to send giving statements" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const { statementId } = body;

    if (!statementId || typeof statementId !== "string") {
      return NextResponse.json(
        { error: "statementId is required" },
        { status: 400 }
      );
    }

    // Get church information
    const churchData = await db
      .select()
      .from(churches)
      .where(eq(churches.id, churchId))
      .limit(1);

    if (!churchData || churchData.length === 0) {
      return NextResponse.json({ error: "Church not found" }, { status: 404 });
    }

    const church = churchData[0];

    const [statement] = await db
      .select({
        id: givingStatements.id,
        householdId: givingStatements.householdId,
        year: givingStatements.year,
        totalAmount: givingStatements.totalAmount,
        statementNumber: givingStatements.statementNumber,
        pdfUrl: givingStatements.pdfUrl,
      })
      .from(givingStatements)
      .innerJoin(household, eq(givingStatements.householdId, household.id))
      .where(and(eq(givingStatements.churchId, churchId), eq(givingStatements.id, statementId)))
      .limit(1);

    if (!statement) {
      return NextResponse.json({ error: "Statement not found" }, { status: 404 });
    }

    // Send to someone in the household with an email: current members before removed ones, then
    // the head of household before others
    const [contact] = await db
      .select({
        email1: members.email1,
        firstName: members.firstName,
        lastName: members.lastName,
      })
      .from(members)
      .where(
        and(
          eq(members.householdId, statement.householdId),
          eq(members.churchId, churchId),
          isNotNull(members.email1)
        )
      )
      .orderBy(
        sql`${members.dateRemoved} is not null`,
        sql`${members.sequence} is distinct from 'head_of_house'`
      )
      .limit(1);

    const markFailed = async (error: string, status: number) => {
      await db
        .update(givingStatements)
        .set({ emailStatus: "failed", emailError: error })
        .where(eq(givingStatements.id, statement.id));
      return NextResponse.json({ error }, { status });
    };

    if (!contact?.email1) {
      return markFailed("No one in this household has an email address", 400);
    }
    if (!statement.pdfUrl) {
      return markFailed("This statement has no PDF. Generate it again, then send it.", 400);
    }

    const emailResult = await sendGivingStatementEmail({
      to: contact.email1,
      recipientName: `${contact.firstName} ${contact.lastName}`.trim(),
      churchName: church.name,
      year: statement.year,
      totalAmount: parseFloat(statement.totalAmount || "0"),
      pdfUrl: statement.pdfUrl,
      statementNumber: statement.statementNumber,
    });

    if (!emailResult.success) {
      return markFailed(emailResult.error || "Failed to send email", 502);
    }

    await db
      .update(givingStatements)
      .set({
        sentAt: new Date(),
        sentBy: userId,
        sentTo: contact.email1,
        resendEmailId: emailResult.emailId ?? null,
        emailStatus: "sent",
        emailError: null,
      })
      .where(eq(givingStatements.id, statement.id));

    return NextResponse.json({ success: true, email: contact.email1 });
  } catch (error) {
    console.error("Error sending giving statement:", error);
    return NextResponse.json(
      {
        error: "Failed to send giving statement",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
