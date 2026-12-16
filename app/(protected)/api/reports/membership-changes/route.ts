import { NextResponse } from "next/server";
import { and, between, eq, or } from "drizzle-orm";

import { db } from "@/db";
import { members, household } from "@/db/schema";
import { requirePermission } from "@/lib/api-helpers";
import { createErrorResponse } from "@/lib/error-handler";
import { buildCSV } from "@/lib/csv";
import { onlyRealMembers } from "@/lib/guests";

const GROUPS = [
  { key: "received", label: "New Members", type: "gain" },
  { key: "transfer_in", label: "Transferred In", type: "gain" },
  { key: "transfer_out", label: "Transferred Out", type: "loss" },
  { key: "removed", label: "Removed", type: "loss" },
  { key: "deceased", label: "Deceased", type: "loss" },
] as const;
type GroupKey = (typeof GROUPS)[number]["key"];

interface Change {
  id: string;
  name: string;
  household: string | null;
  date: string;
  detail: string;
}

/** "junior_confirmation" -> "Junior Confirmation" */
const formatReason = (value: string | null) =>
  value
    ? value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
    : "Not recorded";

/**
 * Members received, transferred, removed or deceased within a date range.
 *
 * Query params:
 * - startDate, endDate: YYYY-MM-DD, both inclusive
 * - format: "json" (default) or "csv"
 */
export async function GET(request: Request) {
  try {
    const { churchId } = await requirePermission("reports_view", request);

    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get("startDate") ?? "";
    const endDate = searchParams.get("endDate") ?? "";
    const isDate = (value: string) =>
      /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
    if (!isDate(startDate) || !isDate(endDate)) {
      return NextResponse.json({ error: "Please select a date range" }, { status: 400 });
    }
    if (startDate > endDate) {
      return NextResponse.json(
        { error: "Start date must be before or equal to end date" },
        { status: 400 },
      );
    }

    const rows = await db
      .select({
        id: members.id,
        firstName: members.firstName,
        lastName: members.lastName,
        householdName: household.name,
        receivedBy: members.receivedBy,
        dateReceived: members.dateReceived,
        removedBy: members.removedBy,
        dateRemoved: members.dateRemoved,
        deceasedDate: members.deceasedDate,
      })
      .from(members)
      .leftJoin(household, eq(members.householdId, household.id))
      .where(
        and(
          eq(members.churchId, churchId),
          onlyRealMembers,
          or(
            between(members.dateReceived, startDate, endDate),
            between(members.dateRemoved, startDate, endDate),
            between(members.deceasedDate, startDate, endDate),
          ),
        ),
      );

    const grouped: Record<GroupKey, Change[]> = {
      received: [],
      transfer_in: [],
      transfer_out: [],
      removed: [],
      deceased: [],
    };
    const inRange = (date: string | null): date is string =>
      date !== null && date >= startDate && date <= endDate;

    for (const row of rows) {
      const add = (key: GroupKey, date: string, detail: string) =>
        grouped[key].push({
          id: row.id,
          name: `${row.lastName}, ${row.firstName}`,
          household: row.householdName,
          date,
          detail,
        });

      if (inRange(row.dateReceived)) {
        add(
          row.receivedBy === "transfer" ? "transfer_in" : "received",
          row.dateReceived,
          formatReason(row.receivedBy),
        );
      }

      // A death is often recorded as both a deceased date and a removal. List it once, by
      // the deceased date when there is one.
      const removedByDeath =
        row.removedBy === "death" || (row.removedBy === null && row.deceasedDate !== null);
      const dateOfDeath = row.deceasedDate ?? (removedByDeath ? row.dateRemoved : null);
      if (inRange(dateOfDeath)) {
        add("deceased", dateOfDeath, "Death");
      }
      if (!removedByDeath && inRange(row.dateRemoved)) {
        add(
          row.removedBy === "transfer" ? "transfer_out" : "removed",
          row.dateRemoved,
          formatReason(row.removedBy),
        );
      }
    }

    const groups = GROUPS.map((group) => ({
      ...group,
      changes: grouped[group.key].sort(
        (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name),
      ),
    }));

    if (searchParams.get("format") !== "csv") {
      return NextResponse.json({ startDate, endDate, groups });
    }

    const csv = buildCSV(
      ["Change", "Date", "Name", "Household", "Reason"],
      groups.flatMap((group) =>
        group.changes.map((change) => ({
          Change: group.label,
          Date: change.date,
          Name: change.name,
          Household: change.household ?? "",
          Reason: change.detail,
        })),
      ),
    );
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": `attachment; filename="membership-changes-${startDate}-to-${endDate}.csv"`,
      },
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}
