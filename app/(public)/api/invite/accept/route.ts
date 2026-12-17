import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { user } from "@/auth-schema";
import { auth } from "@/lib/auth";
import { mustSetUp2FA } from "@/lib/account-security";
import { checkCsrfToken } from "@/lib/csrf";
import { createErrorResponse } from "@/lib/error-handler";
import { acceptInvite, getUsableInvite, InviteError } from "@/lib/invitations";
import { isSetupComplete } from "@/lib/setup-helpers";

/**
 * POST { inviteCode }
 * Accept an invitation with an existing account. The user must be signed in to the account the
 * invitation was sent to: knowing the code isn't enough, as the inviting admin can see it too.
 * People without an account use /api/invite-signup instead.
 */
export async function POST(request: Request) {
  try {
    const csrfError = await checkCsrfToken(request);
    if (csrfError) return csrfError;

    const session = await auth.api.getSession({ headers: request.headers });
    if (!session?.user) throw new Error("UNAUTHORIZED");

    const account = await db.query.user.findFirst({ where: eq(user.id, session.user.id) });
    if (!account) throw new Error("USER_NOT_FOUND");

    const { inviteCode } = await request.json();
    const invite = await getUsableInvite(inviteCode);

    if (invite.email.toLowerCase() !== account.email.toLowerCase()) {
      throw new InviteError(
        `This invitation was sent to a different email address. Sign in as ${invite.email} to accept it.`,
        403,
      );
    }

    // Anyone can create an unverified account with someone else's email address
    if (!account.emailVerified) {
      throw new InviteError(
        "Please verify your email address first, then open the invitation again.",
        403,
      );
    }

    const church = await acceptInvite(invite, account);

    return NextResponse.json({
      success: true,
      churchName: church.name,
      subdomain: church.subdomain,
      hasAccess: isSetupComplete(church),
      requires2FASetup: mustSetUp2FA(account),
    });
  } catch (error) {
    if (error instanceof InviteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return createErrorResponse(error);
  }
}
