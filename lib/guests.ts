import { or, isNull, ne, sql } from "drizzle-orm";

import { members } from "@/db/schema";

/**
 * Guests (regular visitors who aren't members) are stored as member records so their
 * attendance can be tracked. They are marked with this membership code and kept in a
 * household named "Guests". They must not count as members anywhere else: member lists,
 * member and household counts, membership reports, statistics or the plan's member limit.
 */
export const GUEST_MEMBERSHIP_CODE = "GUEST";
export const GUEST_HOUSEHOLD_NAME = "Guests";

/** Condition for members that are real members, not guests. */
export const notGuestMember = or(
  isNull(members.membershipCode),
  ne(members.membershipCode, GUEST_MEMBERSHIP_CODE),
)!;

/**
 * Condition for households that are not guest-only. A household is guest-only when it has
 * at least one guest and no real members. Empty households are kept.
 */
export const notGuestOnlyHousehold = sql`(
  NOT EXISTS (
    SELECT 1 FROM members gm
    WHERE gm.household_id = household.id AND gm.membership_code = ${GUEST_MEMBERSHIP_CODE}
  )
  OR EXISTS (
    SELECT 1 FROM members rm
    WHERE rm.household_id = household.id
      AND (rm.membership_code IS NULL OR rm.membership_code <> ${GUEST_MEMBERSHIP_CODE})
  )
)`;

export function isGuest(member: { membershipCode?: string | null }): boolean {
  return member.membershipCode === GUEST_MEMBERSHIP_CODE;
}
