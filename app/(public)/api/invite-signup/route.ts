import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { auth } from "@/lib/auth";
import { user } from "@/auth-schema";
import {
  acceptInvite,
  assertRoomForInvite,
  getUsableInvite,
  hasAccount,
  InviteError,
} from "@/lib/invitations";
import { isSetupComplete } from "@/lib/setup-helpers";

/**
 * POST { email, password, name, inviteCode }
 * Create an account from an invitation and join the church with the invited role. Doesn't sign
 * the user in. People who already have an account sign in and use /api/invite/accept instead.
 */
export async function POST(request: Request) {
  try {
    const { email, password, name, inviteCode } = await request.json();

    if (!email || typeof email !== "string" || !password || !name || !inviteCode) {
      return NextResponse.json(
        { error: "Missing required fields." },
        { status: 400 },
      );
    }

    const invite = await getUsableInvite(inviteCode);
    if (invite.email.toLowerCase() !== email.trim().toLowerCase()) {
      throw new InviteError("This invitation was sent to a different email address.");
    }

    if (await hasAccount(invite.email)) {
      return NextResponse.json(
        {
          error: "You already have an account with this email address. Sign in to accept the invitation.",
          code: "ACCOUNT_EXISTS",
        },
        { status: 409 },
      );
    }

    // Before creating the account, so a full church doesn't leave a user without a church
    await assertRoomForInvite(invite);

    const response = await auth.api.signUpEmail({
      body: { email: invite.email, password, name },
      headers: request.headers,
      asResponse: true,
    });
    const signupData = await response.json().catch(() => null);
    const userId: string | undefined = signupData?.user?.id;

    if (!response.ok || !userId) {
      return NextResponse.json(
        { error: signupData?.message || "Failed to create account" },
        { status: response.ok ? 500 : response.status },
      );
    }

    // For invited users, automatically mark email as verified
    // They've already been invited via email, so no need for separate verification
    // Require 2FA setup before dashboard access (new users must complete MFA)
    // Done before joining: if that fails, they can sign in and accept the invitation again
    await db
      .update(user)
      .set({ emailVerified: true, requires2FASetup: true })
      .where(eq(user.id, userId));

    const church = await acceptInvite(invite, { id: userId, name, email: invite.email });

    return NextResponse.json({
      success: true,
      churchName: church.name,
      subdomain: church.subdomain,
      hasAccess: isSetupComplete(church),
      requires2FASetup: true,
    });
  } catch (error) {
    if (error instanceof InviteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Invite signup error:", error);
    return NextResponse.json(
      { error: "An error occurred during signup." },
      { status: 500 },
    );
  }
}
