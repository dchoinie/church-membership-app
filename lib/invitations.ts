import { randomBytes } from "crypto";
import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/db";
import { churches, invitations, userChurches } from "@/db/schema";
import { user } from "@/auth-schema";
import { checkAdminLimit } from "@/lib/admin-limits";
import { sendSuperAdminInviteJoinAlert } from "@/lib/email";
import type { UserRole } from "@/lib/permissions";

type Invitation = typeof invitations.$inferSelect;

/** A reason an invitation can't be used, worded for the person accepting it */
export class InviteError extends Error {
  constructor(
    message: string,
    public status: number = 400,
  ) {
    super(message);
  }
}

/** Create an invitation, replacing any earlier one for this person that wasn't accepted */
export async function createInvite(email: string, churchId: string, role: UserRole) {
  const code = randomBytes(16).toString("hex");

  await db.transaction(async (tx) => {
    await tx
      .delete(invitations)
      .where(
        and(
          eq(invitations.email, email),
          eq(invitations.churchId, churchId),
          isNull(invitations.acceptedAt),
        ),
      );
    await tx.insert(invitations).values({
      email,
      code,
      churchId,
      role,
      expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 24 * 7), // 7 days
    });
  });

  return code;
}

/** The invitation with this code. Throws InviteError if it's unknown, used or expired. */
export async function getUsableInvite(code: unknown): Promise<Invitation> {
  if (!code || typeof code !== "string") {
    throw new InviteError("Invitation code is required");
  }

  const invite = await db.query.invitations.findFirst({
    where: eq(invitations.code, code.trim()),
  });

  if (!invite) throw new InviteError("Invalid invitation code", 404);
  if (invite.acceptedAt) throw new InviteError("This invitation has already been used");
  if (invite.expiresAt && invite.expiresAt.getTime() < Date.now()) {
    throw new InviteError("This invitation has expired. Please ask for a new one.");
  }
  return invite;
}

/** True if someone already has an account with this email, at any church */
export async function hasAccount(email: string): Promise<boolean> {
  const existing = await db.query.user.findFirst({
    where: eq(user.email, email.toLowerCase()),
    columns: { id: true },
  });
  return !!existing;
}

/**
 * Throws InviteError if the invitation is for an admin and the church has no admin places left.
 * Checked again on accepting, as several admin invitations can be pending at once.
 */
export async function assertRoomForInvite(invite: Invitation): Promise<void> {
  if (invite.role !== "admin") return;
  const { allowed } = await checkAdminLimit(invite.churchId, 1);
  if (!allowed) {
    throw new InviteError(
      "This church has reached its limit of admin users. Please ask the person who invited you for help.",
      403,
    );
  }
}

/**
 * Add the user to the inviting church with the role chosen on the invitation, and mark the
 * invitation used. Callers must first make sure that the invitation was sent to this user.
 * Returns the church, for sending the user there.
 */
export async function acceptInvite(
  invite: Invitation,
  account: { id: string; name: string; email: string },
) {
  const existingMembership = await db.query.userChurches.findFirst({
    where: and(eq(userChurches.userId, account.id), eq(userChurches.churchId, invite.churchId)),
    columns: { id: true },
  });
  if (!existingMembership) await assertRoomForInvite(invite);

  await db.transaction(async (tx) => {
    const claimed = await tx
      .update(invitations)
      .set({ acceptedAt: new Date() })
      .where(and(eq(invitations.id, invite.id), isNull(invitations.acceptedAt)))
      .returning({ id: invitations.id });
    if (claimed.length === 0) throw new InviteError("This invitation has already been used");

    // Someone who is already a user of this church keeps their current role
    await tx
      .insert(userChurches)
      .values({ userId: account.id, churchId: invite.churchId, role: invite.role })
      .onConflictDoNothing();
  });

  const church = await db.query.churches.findFirst({
    where: eq(churches.id, invite.churchId),
    columns: { name: true, subdomain: true, subscriptionStatus: true, pastDueSince: true },
  });
  if (!church) throw new InviteError("Church not found", 404);

  // Fire-and-forget: a failed alert mustn't stop the user joining
  sendSuperAdminInviteJoinAlert({
    userName: account.name,
    userEmail: account.email,
    churchName: church.name,
    churchId: invite.churchId,
  }).catch((err) => console.error("Super admin invite join alert error:", err));

  return church;
}
