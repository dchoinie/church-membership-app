import { or, isNull, ne, notInArray, sql } from "drizzle-orm";

import { members } from "@/db/schema";

/**
 * Some people are stored as member records without being members, so their attendance can
 * be kept. They are marked by membership code and grouped in their own household:
 *
 * - Guests: regular visitors, added from the attendance form ("Guests" household).
 * - Former members: people from a church's old attendance records who are no longer members,
 *   added by the attendance history import ("Former Members" household). Their past
 *   attendance counts in service totals.
 *
 * Neither counts as a member anywhere else: member lists, member and household counts,
 * membership reports, statistics or the plan's member limit.
 */
export const GUEST_MEMBERSHIP_CODE = "GUEST";
export const GUEST_HOUSEHOLD_NAME = "Guests";
export const FORMER_MEMBERSHIP_CODE = "FORMER";
export const FORMER_HOUSEHOLD_NAME = "Former Members";

const NON_MEMBER_CODES = [GUEST_MEMBERSHIP_CODE, FORMER_MEMBERSHIP_CODE];

/** Condition for members that aren't guests (former members included). */
export const notGuestMember = or(
  isNull(members.membershipCode),
  ne(members.membershipCode, GUEST_MEMBERSHIP_CODE),
)!;

/** Condition for real members: not guests and not former members. */
export const onlyRealMembers = or(
  isNull(members.membershipCode),
  notInArray(members.membershipCode, NON_MEMBER_CODES),
)!;

/**
 * Condition for households that hold at least one real member, or no one at all.
 * Leaves out the "Guests" and "Former Members" households.
 */
export const notNonMemberOnlyHousehold = sql`(
  NOT EXISTS (
    SELECT 1 FROM members nm
    WHERE nm.household_id = household.id
      AND nm.membership_code IN (${GUEST_MEMBERSHIP_CODE}, ${FORMER_MEMBERSHIP_CODE})
  )
  OR EXISTS (
    SELECT 1 FROM members rm
    WHERE rm.household_id = household.id
      AND (rm.membership_code IS NULL
        OR rm.membership_code NOT IN (${GUEST_MEMBERSHIP_CODE}, ${FORMER_MEMBERSHIP_CODE}))
  )
)`;

export function isGuest(member: { membershipCode?: string | null }): boolean {
  return member.membershipCode === GUEST_MEMBERSHIP_CODE;
}

export function isFormerMember(member: { membershipCode?: string | null }): boolean {
  return member.membershipCode === FORMER_MEMBERSHIP_CODE;
}
