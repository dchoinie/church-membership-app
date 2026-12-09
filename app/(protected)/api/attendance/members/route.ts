import { NextResponse } from "next/server";
import { eq, and, inArray } from "drizzle-orm";

import { db } from "@/db";
import { members, household } from "@/db/schema";
import { getAuthContext } from "@/lib/api-helpers";
import { createErrorResponse } from "@/lib/error-handler";
import { decrypt } from "@/lib/encryption";
import { onlyRealMembers } from "@/lib/guests";

const ROLE_ORDER: Record<string, number> = { head_of_house: 0, spouse: 1, child: 2 };

const byName = (a: { lastName: string; firstName: string }, b: { lastName: string; firstName: string }) =>
  a.lastName.localeCompare(b.lastName, undefined, { sensitivity: "base" }) ||
  a.firstName.localeCompare(b.firstName, undefined, { sensitivity: "base" });

/** Birth date as a sortable YYYY-MM-DD string, or null when missing or unreadable */
function birthDateKey(encryptedDateOfBirth: string | null): string | null {
  if (!encryptedDateOfBirth) return null;
  try {
    const value = decrypt(encryptedDateOfBirth);
    return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
  } catch {
    return null;
  }
}

/**
 * Members for the attendance checklist, grouped by household so families appear together:
 * households in order of the head of house's name, and within each household the head of
 * house, then spouse, then children from oldest to youngest.
 */
export async function GET(request: Request) {
  try {
    const { churchId } = await getAuthContext(request);

    // Check if includeInactive query parameter is present
    const { searchParams } = new URL(request.url);
    const includeInactive = searchParams.get("includeInactive") === "true";

    // Build the where condition based on includeInactive flag
    const participationFilter = includeInactive
      ? inArray(members.participation, ["active", "inactive"])
      : eq(members.participation, "active");

    // Fetch members (filtered by churchId and participation status)
    const rows = await db
      .select({
        id: members.id,
        firstName: members.firstName,
        lastName: members.lastName,
        householdId: members.householdId,
        householdName: household.name,
        sequence: members.sequence,
        dateOfBirth: members.dateOfBirth,
      })
      .from(members)
      .leftJoin(household, eq(members.householdId, household.id))
      // Guests are entered separately on the attendance form, not in the member list
      .where(and(participationFilter, eq(members.churchId, churchId), onlyRealMembers));

    // Group by household; a member without a household is a group of their own
    const groups = new Map<string, typeof rows>();
    rows.forEach((row) => {
      const key = row.householdId ?? `member:${row.id}`;
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    });

    const birthDates = new Map(rows.map((row) => [row.id, birthDateKey(row.dateOfBirth)]));

    const orderedGroups = Array.from(groups.entries()).map(([key, group]) => {
      group.sort((a, b) => {
        const roleA = ROLE_ORDER[a.sequence ?? ""] ?? 3;
        const roleB = ROLE_ORDER[b.sequence ?? ""] ?? 3;
        if (roleA !== roleB) return roleA - roleB;
        // Children (and members without a role) from oldest to youngest; unknown ages last
        const dobA = birthDates.get(a.id);
        const dobB = birthDates.get(b.id);
        if (dobA && dobB && dobA !== dobB) return dobA.localeCompare(dobB);
        if (dobA && !dobB) return -1;
        if (!dobA && dobB) return 1;
        return byName(a, b);
      });

      // The household is placed by its head of house. Without one (roles are often not filled in),
      // use the oldest member, who is usually the head; if no birth dates either, the first by name.
      const oldest = group
        .filter((m) => birthDates.get(m.id))
        .sort((a, b) => birthDates.get(a.id)!.localeCompare(birthDates.get(b.id)!))[0];
      const anchor =
        group.find((m) => m.sequence === "head_of_house") ?? oldest ?? [...group].sort(byName)[0];
      const label = group[0].householdName || `${anchor.firstName} ${anchor.lastName}`;
      return { key, label, anchor, group };
    });

    orderedGroups.sort((a, b) => byName(a.anchor, b.anchor) || a.label.localeCompare(b.label));

    const memberList = orderedGroups.flatMap(({ key, label, group }) =>
      group.map((member) => ({
        id: member.id,
        firstName: member.firstName,
        lastName: member.lastName,
        householdKey: key,
        householdLabel: label,
      })),
    );

    return NextResponse.json({ members: memberList });
  } catch (error) {
    return createErrorResponse(error);
  }
}
