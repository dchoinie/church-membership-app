import { NextResponse } from "next/server";
import { eq, and, asc, inArray } from "drizzle-orm";

import { db } from "@/db";
import { household, members } from "@/db/schema";
import { getAuthContext } from "@/lib/api-helpers";
import { createErrorResponse } from "@/lib/error-handler";
import { notNonMemberOnlyHousehold } from "@/lib/guests";

/**
 * Every household in the church, for household pickers (member edit, move member).
 * Unlike GET /api/families this is not paginated: a picker that only had the first page
 * would be missing households, and the member edit form would show a blank household.
 * Guest-only households are left out: members can't be moved into them.
 */
export async function GET(request: Request) {
  try {
    const { churchId } = await getAuthContext(request);

    const households = await db
      .select({
        id: household.id,
        name: household.name,
        type: household.type,
      })
      .from(household)
      .where(and(eq(household.churchId, churchId), notNonMemberOnlyHousehold))
      .orderBy(asc(household.name), asc(household.id));

    // Member names, used to label households that have no name
    const householdIds = households.map((h) => h.id);
    const memberRows =
      householdIds.length > 0
        ? await db
            .select({
              householdId: members.householdId,
              firstName: members.firstName,
              lastName: members.lastName,
            })
            .from(members)
            .where(and(eq(members.churchId, churchId), inArray(members.householdId, householdIds)))
            .orderBy(asc(members.lastName), asc(members.firstName))
        : [];

    const membersByHousehold = new Map<string, Array<{ firstName: string; lastName: string }>>();
    memberRows.forEach((row) => {
      if (!row.householdId) return;
      const list = membersByHousehold.get(row.householdId) ?? [];
      list.push({ firstName: row.firstName, lastName: row.lastName });
      membersByHousehold.set(row.householdId, list);
    });

    return NextResponse.json({
      households: households.map((h) => {
        const householdMembers = membersByHousehold.get(h.id) ?? [];
        return {
          ...h,
          memberCount: householdMembers.length,
          members: householdMembers.slice(0, 3),
        };
      }),
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}
