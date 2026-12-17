import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";

import { db } from "@/db";
import { churches } from "@/db/schema";
import { getUsableInvite, hasAccount, InviteError } from "@/lib/invitations";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const invite = await getUsableInvite(searchParams.get("code"));

    const church = await db.query.churches.findFirst({
      where: eq(churches.id, invite.churchId),
      columns: { name: true },
    });

    return NextResponse.json({
      valid: true,
      email: invite.email,
      expiresAt: invite.expiresAt,
      churchName: church?.name ?? null,
      // Whether to ask for a sign-in or a new account
      hasAccount: await hasAccount(invite.email),
    });
  } catch (error) {
    if (error instanceof InviteError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error validating invite:", error);
    return NextResponse.json(
      { error: "Failed to validate invitation" },
      { status: 500 },
    );
  }
}
