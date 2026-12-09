import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { attendance, churches, members, services } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/auth-helpers";
import { createErrorResponse } from "@/lib/error-handler";
import { checkCsrfToken } from "@/lib/csrf";
import { matchName, serviceTypeForDate, type MatchableMember } from "@/lib/attendance-history-import";
import { notGuestMember } from "@/lib/guests";

/**
 * Super-admin tool: import a church's past attendance from their own yearly spreadsheet.
 * The spreadsheet is read in the browser (see components/admin/attendance-history-import.tsx);
 * this route receives only what it needs.
 *
 * POST { mode: "preview", names: string[], serviceDates: string[] }
 *   Matches each "Last, First" name to the church's members, and reports which service
 *   dates already exist.
 *
 * POST { mode: "commit", people: [{ memberId, dates: string[] }] }
 *   Creates any missing services (Sundays as divine services) and an "attended" record for
 *   each member and date. Existing records are left as they are, so re-running is safe.
 */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DATES = 5000;
const MAX_RECORDS = 200000;
const CHUNK = 1000;

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map((part) => parseInt(part, 10));
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const csrfError = await checkCsrfToken(request);
    if (csrfError) return csrfError;

    await requireSuperAdmin(request);
    const { id: churchId } = await params;

    const church = await db.query.churches.findFirst({ where: eq(churches.id, churchId) });
    if (!church) {
      return NextResponse.json({ error: "Church not found" }, { status: 404 });
    }

    const body = await request.json();

    // Members of this church (guests excluded: they aren't in the historical lists)
    const churchMembers = await db
      .select({
        id: members.id,
        firstName: members.firstName,
        lastName: members.lastName,
        middleName: members.middleName,
        preferredName: members.preferredName,
        suffix: members.suffix,
        participation: members.participation,
      })
      .from(members)
      .where(and(eq(members.churchId, churchId), notGuestMember))
      .orderBy(members.lastName, members.firstName);

    if (body?.mode === "preview") {
      const names: unknown[] = Array.isArray(body.names) ? body.names : [];
      const serviceDates: string[] = (Array.isArray(body.serviceDates) ? body.serviceDates : [])
        .filter(isValidDate)
        .slice(0, MAX_DATES);

      const matchable: MatchableMember[] = churchMembers;
      const matches = names
        .filter((name): name is string => typeof name === "string" && name.trim().length > 0)
        .slice(0, 5000)
        .map((name) => ({ name, ...matchName(name, matchable) }));

      const existingServices =
        serviceDates.length > 0
          ? (
              await Promise.all(
                chunks(serviceDates, CHUNK).map((dates) =>
                  db
                    .selectDistinct({ serviceDate: services.serviceDate })
                    .from(services)
                    .where(and(eq(services.churchId, churchId), inArray(services.serviceDate, dates))),
                ),
              )
            ).flat()
          : [];

      return NextResponse.json({
        church: { id: church.id, name: church.name, subdomain: church.subdomain },
        members: churchMembers.map((m) => ({
          id: m.id,
          label: `${m.lastName}, ${m.firstName}${m.suffix ? ` ${m.suffix}` : ""}${m.participation !== "active" ? ` (${m.participation})` : ""}`,
        })),
        matches,
        existingServiceDates: existingServices.length,
      });
    }

    if (body?.mode !== "commit") {
      return NextResponse.json({ error: "Unknown mode" }, { status: 400 });
    }

    // Validate the people to import
    const memberIds = new Set(churchMembers.map((m) => m.id));
    const people: Array<{ memberId: string; dates: string[] }> = [];
    const allDates = new Set<string>();
    let recordCount = 0;
    for (const person of Array.isArray(body.people) ? body.people : []) {
      if (!person || typeof person.memberId !== "string" || !memberIds.has(person.memberId)) {
        return NextResponse.json({ error: "A selected member doesn't belong to this church" }, { status: 400 });
      }
      const dates: string[] = (Array.isArray(person.dates) ? person.dates : []).filter(isValidDate);
      dates.forEach((date) => allDates.add(date));
      recordCount += dates.length;
      people.push({ memberId: person.memberId, dates });
    }
    if (allDates.size > MAX_DATES || recordCount > MAX_RECORDS) {
      return NextResponse.json({ error: "Too much data in one import" }, { status: 400 });
    }
    if (recordCount === 0) {
      return NextResponse.json({ error: "Nothing to import" }, { status: 400 });
    }

    const result = await db.transaction(async (tx) => {
      const dates = Array.from(allDates).sort();

      // Existing services on these dates; when a date has several, use the divine service
      const serviceForDate = new Map<string, string>();
      const loadServices = async () => {
        for (const batch of chunks(dates, CHUNK)) {
          const rows = await tx
            .select({ id: services.id, serviceDate: services.serviceDate, serviceType: services.serviceType })
            .from(services)
            .where(and(eq(services.churchId, churchId), inArray(services.serviceDate, batch)));
          for (const row of rows) {
            if (!serviceForDate.has(row.serviceDate) || row.serviceType === "divine_service") {
              serviceForDate.set(row.serviceDate, row.id);
            }
          }
        }
      };
      await loadServices();

      const missingDates = dates.filter((date) => !serviceForDate.has(date));
      let servicesCreated = 0;
      for (const batch of chunks(missingDates, CHUNK)) {
        const created = await tx
          .insert(services)
          .values(batch.map((serviceDate) => ({ churchId, serviceDate, serviceType: serviceTypeForDate(serviceDate) })))
          .onConflictDoNothing()
          .returning({ id: services.id });
        servicesCreated += created.length;
      }
      if (missingDates.length > 0) await loadServices();

      const rows = people.flatMap((person) =>
        person.dates.map((date) => ({
          memberId: person.memberId,
          serviceId: serviceForDate.get(date)!,
          attended: true,
          tookCommunion: false,
        })),
      );

      let recordsCreated = 0;
      for (const batch of chunks(rows, CHUNK)) {
        const created = await tx
          .insert(attendance)
          .values(batch)
          .onConflictDoNothing()
          .returning({ id: attendance.id });
        recordsCreated += created.length;
      }

      return {
        servicesCreated,
        recordsCreated,
        recordsAlreadyPresent: rows.length - recordsCreated,
        membersImported: people.length,
      };
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return createErrorResponse(error);
  }
}
