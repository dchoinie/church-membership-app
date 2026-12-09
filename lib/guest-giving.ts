import { and, asc, eq } from "drizzle-orm";

import { db } from "@/db";
import { household, members } from "@/db/schema";
import { GUEST_HOUSEHOLD_NAME, GUEST_MEMBERSHIP_CODE } from "@/lib/guests";

/** Envelope number used for gifts from visitors */
export const GUEST_GIVING_ENVELOPE = 0;

/**
 * The church's one "Guest Giving" record, which every envelope-0 gift is recorded under.
 * It's a guest record with envelope 0 in the "Guests" household, so it stays out of member
 * lists and counts. Created the first time it's needed.
 */
export async function getGuestGivingMemberId(churchId: string): Promise<string> {
  const findExisting = async () => {
    const [existing] = await db
      .select({ id: members.id })
      .from(members)
      .where(
        and(
          eq(members.churchId, churchId),
          eq(members.membershipCode, GUEST_MEMBERSHIP_CODE),
          eq(members.envelopeNumber, GUEST_GIVING_ENVELOPE),
        ),
      )
      .orderBy(asc(members.createdAt))
      .limit(1);
    return existing?.id ?? null;
  };

  const existingId = await findExisting();
  if (existingId) return existingId;

  const [guestHousehold] = await db
    .select({ id: household.id })
    .from(household)
    .where(and(eq(household.churchId, churchId), eq(household.name, GUEST_HOUSEHOLD_NAME)))
    .orderBy(asc(household.createdAt))
    .limit(1);
  const householdId =
    guestHousehold?.id ??
    (
      await db
        .insert(household)
        .values({ churchId, name: GUEST_HOUSEHOLD_NAME, type: "other" })
        .returning({ id: household.id })
    )[0].id;

  await db.insert(members).values({
    churchId,
    householdId,
    firstName: "Guest",
    lastName: "Giving",
    membershipCode: GUEST_MEMBERSHIP_CODE,
    participation: "inactive",
    envelopeNumber: GUEST_GIVING_ENVELOPE,
  });

  // Re-read so that two first gifts at the same moment both end up on the oldest record
  return (await findExisting())!;
}
