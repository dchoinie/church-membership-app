import { NextResponse } from "next/server";
import { eq, and, inArray, sql } from "drizzle-orm";
import { format, subMonths, subYears } from "date-fns";

import { db } from "@/db";
import { members, household, attendance, services } from "@/db/schema";
import { requirePermission } from "@/lib/api-helpers";
import { createErrorResponse } from "@/lib/error-handler";
import { onlyRealMembers } from "@/lib/guests";

const VALID_PARTICIPATION = ["active", "inactive", "homebound", "military", "school", "deceased"] as const;
type Participation = (typeof VALID_PARTICIPATION)[number];

// Groups don't overlap: each member is listed once, under how long it has been
const GROUPS = [
  { key: "5_years", label: "Not attended in 5 years or more" },
  { key: "2_years", label: "Not attended in 2 to 5 years" },
  { key: "1_year", label: "Not attended in 1 to 2 years" },
  { key: "6_months", label: "Not attended in 6 months to 1 year" },
  { key: "never", label: "No attendance recorded" },
] as const;

function escapeCsvValue(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  const stringValue = String(value);
  if (stringValue.includes(",") || stringValue.includes('"') || stringValue.includes("\n")) {
    return `"${stringValue.replace(/"/g, '""')}"`;
  }
  return stringValue;
}

/** Parse YYYY-MM-DD as a local date */
function parseLocalDate(value: string): Date {
  const [year, month, day] = value.split("-").map((part) => parseInt(part, 10));
  return new Date(year, month - 1, day);
}

/**
 * Members who have not attended a service in 6 months, 1, 2 or 5 years, for the elders.
 *
 * Query params:
 * - participation: comma-separated statuses to include (default "active")
 * - asOf: YYYY-MM-DD date to measure from (default today), e.g. the end of a quarter
 * - format: "json" (default) or "csv"
 */
export async function GET(request: Request) {
  try {
    const { churchId } = await requirePermission("reports_view", request);

    const { searchParams } = new URL(request.url);
    const responseFormat = searchParams.get("format") === "csv" ? "csv" : "json";

    const participationParam = searchParams.get("participation");
    const participation = (participationParam ? participationParam.split(",") : ["active"])
      .map((s) => s.trim().toLowerCase())
      .filter((s): s is Participation => (VALID_PARTICIPATION as readonly string[]).includes(s));
    if (participation.length === 0) {
      return NextResponse.json({ error: "Select at least one participation status" }, { status: 400 });
    }

    const asOfParam = searchParams.get("asOf");
    if (asOfParam && !/^\d{4}-\d{2}-\d{2}$/.test(asOfParam)) {
      return NextResponse.json({ error: "Invalid as-of date" }, { status: 400 });
    }
    const asOfDate = asOfParam ? parseLocalDate(asOfParam) : new Date();
    const asOf = format(asOfDate, "yyyy-MM-dd");

    // Cutoffs: a member last seen on or before a cutoff falls into that group
    const cutoffs = {
      "5_years": format(subYears(asOfDate, 5), "yyyy-MM-dd"),
      "2_years": format(subYears(asOfDate, 2), "yyyy-MM-dd"),
      "1_year": format(subYears(asOfDate, 1), "yyyy-MM-dd"),
      "6_months": format(subMonths(asOfDate, 6), "yyyy-MM-dd"),
    };

    // Last service each member attended, up to the as-of date
    const lastAttendedExpr = sql<string | null>`(
      SELECT max(s.service_date)
      FROM ${attendance} a
      JOIN ${services} s ON s.id = a.service_id
      WHERE a.member_id = ${members.id}
        AND a.attended = true
        AND s.church_id = ${churchId}
        AND s.service_date <= ${asOf}
    )`;

    const rows = await db
      .select({
        id: members.id,
        firstName: members.firstName,
        lastName: members.lastName,
        participation: members.participation,
        phoneHome: members.phoneHome,
        phoneCell1: members.phoneCell1,
        householdName: household.name,
        lastAttended: lastAttendedExpr,
      })
      .from(members)
      .leftJoin(household, eq(members.householdId, household.id))
      .where(
        and(
          eq(members.churchId, churchId),
          onlyRealMembers,
          inArray(members.participation, participation),
        ),
      )
      .orderBy(members.lastName, members.firstName);

    // Earliest attendance in the app: before it, "no attendance recorded" means "not tracked yet"
    const [firstRecord] = await db
      .select({ firstServiceDate: sql<string | null>`min(${services.serviceDate})` })
      .from(attendance)
      .innerJoin(services, eq(attendance.serviceId, services.id))
      .where(and(eq(services.churchId, churchId), eq(attendance.attended, true)));
    const attendanceRecordedSince = firstRecord?.firstServiceDate ?? null;

    const grouped: Record<string, Array<{
      id: string;
      name: string;
      household: string | null;
      phone: string | null;
      participation: string;
      lastAttended: string | null;
    }>> = Object.fromEntries(GROUPS.map((g) => [g.key, []]));

    rows.forEach((row) => {
      const last = row.lastAttended ? String(row.lastAttended).slice(0, 10) : null;
      let key: string | null;
      if (!last) key = "never";
      else if (last <= cutoffs["5_years"]) key = "5_years";
      else if (last <= cutoffs["2_years"]) key = "2_years";
      else if (last <= cutoffs["1_year"]) key = "1_year";
      else if (last <= cutoffs["6_months"]) key = "6_months";
      else key = null; // attended within the last 6 months

      if (!key) return;
      grouped[key].push({
        id: row.id,
        name: `${row.lastName}, ${row.firstName}`,
        household: row.householdName,
        phone: row.phoneHome || row.phoneCell1 || null,
        participation: row.participation,
        lastAttended: last,
      });
    });

    const groups = GROUPS.map((g) => ({ key: g.key, label: g.label, members: grouped[g.key] }));

    if (responseFormat === "json") {
      return NextResponse.json({
        asOf,
        participation,
        attendanceRecordedSince,
        membersChecked: rows.length,
        groups,
      });
    }

    const header = ["Group", "Name", "Household", "Phone", "Status", "Last Attended"];
    const lines = [header.join(",")];
    groups.forEach((group) => {
      group.members.forEach((member) => {
        lines.push(
          [
            group.label,
            member.name,
            member.household,
            member.phone,
            member.participation,
            member.lastAttended ? format(parseLocalDate(member.lastAttended), "MMM d, yyyy") : "Never recorded",
          ]
            .map(escapeCsvValue)
            .join(","),
        );
      });
    });

    const filename = `members-not-attending-${asOf}.csv`;
    return new NextResponse(lines.join("\n"), {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}
