import { NextResponse } from "next/server";
import { eq, and, ne, isNotNull, asc } from "drizzle-orm";
import { onlyRealMembers } from "@/lib/guests";

import { db } from "@/db";
import { members } from "@/db/schema";
import { requirePermission } from "@/lib/api-helpers";
import { createErrorResponse } from "@/lib/error-handler";

// Helper function to escape CSV values
function escapeCsvValue(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  const stringValue = String(value);
  if (stringValue.includes(",") || stringValue.includes('"') || stringValue.includes("\n")) {
    return `"${stringValue.replace(/"/g, '""')}"`;
  }
  return stringValue;
}

/**
 * Envelope number directory: every member with their envelope number, for looking up
 * a giver when the number is missing or they didn't use their envelope.
 * Names and envelope numbers only, no giving amounts.
 *
 * Query params:
 * - sort: "name" (default, alphabetical by last name) or "envelope"
 * - includeMissing: "true" to also list members who have no envelope number
 * - includeDeceased: "true" to also list deceased members (giving entry needs them for gifts
 *   recorded after the fact)
 * - format: "json" (default) or "csv"
 */
export async function GET(request: Request) {
  try {
    const { churchId } = await requirePermission("envelope_lookup", request);

    const { searchParams } = new URL(request.url);
    const sort = searchParams.get("sort") === "envelope" ? "envelope" : "name";
    const includeMissing = searchParams.get("includeMissing") === "true";
    const includeDeceased = searchParams.get("includeDeceased") === "true";
    const responseFormat = searchParams.get("format") === "csv" ? "csv" : "json";

    const conditions = [eq(members.churchId, churchId), onlyRealMembers];
    if (!includeDeceased) {
      // Deceased members can no longer give, so they only clutter the lookup
      conditions.push(ne(members.participation, "deceased"));
    }
    if (!includeMissing) {
      conditions.push(isNotNull(members.envelopeNumber));
    }

    const rows = await db
      .select({
        id: members.id,
        firstName: members.firstName,
        lastName: members.lastName,
        preferredName: members.preferredName,
        envelopeNumber: members.envelopeNumber,
      })
      .from(members)
      .where(and(...conditions))
      .orderBy(asc(members.lastName), asc(members.firstName));

    // Envelope 0 is reserved for guests in giving entry, so it isn't a real member number
    const directory = rows.filter((row) => row.envelopeNumber !== 0);

    if (sort === "envelope") {
      directory.sort((a, b) => {
        const envA = a.envelopeNumber ?? Number.MAX_SAFE_INTEGER;
        const envB = b.envelopeNumber ?? Number.MAX_SAFE_INTEGER;
        if (envA !== envB) return envA - envB;
        return (
          a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName)
        );
      });
    } else {
      directory.sort(
        (a, b) =>
          a.lastName.localeCompare(b.lastName, undefined, { sensitivity: "base" }) ||
          a.firstName.localeCompare(b.firstName, undefined, { sensitivity: "base" }),
      );
    }

    if (responseFormat === "json") {
      return NextResponse.json({ members: directory });
    }

    const header = ["Last Name", "First Name", "Preferred Name", "Envelope #"];
    const csvLines = [
      header.map(escapeCsvValue).join(","),
      ...directory.map((member) =>
        [
          member.lastName,
          member.firstName,
          member.preferredName,
          member.envelopeNumber !== null ? String(member.envelopeNumber) : "",
        ]
          .map(escapeCsvValue)
          .join(","),
      ),
    ];
    const filename = `envelope-directory-${new Date().toISOString().split("T")[0]}.csv`;

    return new NextResponse(csvLines.join("\n"), {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}
