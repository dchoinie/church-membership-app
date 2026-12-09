import { NextResponse } from "next/server";
import { and, eq, inArray } from "drizzle-orm";

import { db } from "@/db";
import { attendance, churches, household, members, services } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/auth-helpers";
import { createErrorResponse } from "@/lib/error-handler";
import { checkCsrfToken } from "@/lib/csrf";
import {
  matchName,
  nameFieldsFromSheet,
  serviceTypeForDate,
  type MatchableMember,
} from "@/lib/attendance-history-import";
import {
  FORMER_HOUSEHOLD_NAME,
  FORMER_MEMBERSHIP_CODE,
  GUEST_HOUSEHOLD_NAME,
  GUEST_MEMBERSHIP_CODE,
  isFormerMember,
  isGuest,
} from "@/lib/guests";
import { sanitizeText } from "@/lib/sanitize";

/**
 * Super-admin tool: import a church's past attendance from their own yearly spreadsheet.
 * The spreadsheet is read in the browser (see components/admin/attendance-history-import.tsx);
 * this route receives only what it needs.
 *
 * POST { mode: "preview", names: string[], serviceDates: string[] }
 *   Matches each "Last, First" name to the church's members, and reports which service
 *   dates already exist.
 *
 * POST { mode: "commit", people: [{ memberId, dates } | { newPerson: { name, kind }, dates }] }
 *   Creates any missing services (Sundays as divine services) and an "attended" record for
 *   each member and date. Existing records are left as they are, so re-running is safe.
 *   A newPerson ("Last, First") is created as a former member or a guest: an inactive record
 *   in the shared "Former Members" or "Guests" household, kept out of member lists and counts
 *   (see lib/guests.ts). Former members and guests are matched like anyone else on a later
 *   run, so running the import again doesn't create them twice.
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

    // Everyone on record at this church, former members and guests included
    const churchMembers = await db
      .select({
        id: members.id,
        firstName: members.firstName,
        lastName: members.lastName,
        middleName: members.middleName,
        preferredName: members.preferredName,
        suffix: members.suffix,
        participation: members.participation,
        membershipCode: members.membershipCode,
      })
      .from(members)
      .where(eq(members.churchId, churchId))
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
          label: `${m.lastName}, ${m.firstName}${m.suffix ? ` ${m.suffix}` : ""}${
            isFormerMember(m)
              ? " (former member)"
              : isGuest(m)
                ? " (guest)"
                : m.participation !== "active"
                  ? ` (${m.participation})`
                  : ""
          }`,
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
    type NewPerson = { kind: "former" | "guest"; firstName: string; lastName: string; suffix: string | null };
    const people: Array<{ memberId: string | null; newPerson: NewPerson | null; dates: string[] }> = [];
    const allDates = new Set<string>();
    let recordCount = 0;
    for (const person of Array.isArray(body.people) ? body.people : []) {
      let newPerson: NewPerson | null = null;
      if (person?.newPerson && typeof person.newPerson.name === "string") {
        const kind = person.newPerson.kind;
        if (kind !== "former" && kind !== "guest") {
          return NextResponse.json({ error: "Unknown kind of person to create" }, { status: 400 });
        }
        const fields = nameFieldsFromSheet(person.newPerson.name);
        newPerson = fields && {
          kind,
          firstName: sanitizeText(fields.firstName),
          lastName: sanitizeText(fields.lastName),
          suffix: fields.suffix ? sanitizeText(fields.suffix) : null,
        };
        if (!newPerson || !newPerson.firstName || !newPerson.lastName) {
          return NextResponse.json(
            { error: `"${person.newPerson.name.slice(0, 100)}" needs a last and first name to be created` },
            { status: 400 },
          );
        }
      } else if (!person || typeof person.memberId !== "string" || !memberIds.has(person.memberId)) {
        return NextResponse.json({ error: "A selected member doesn't belong to this church" }, { status: 400 });
      }
      const dates: string[] = (Array.isArray(person.dates) ? person.dates : []).filter(isValidDate);
      dates.forEach((date) => allDates.add(date));
      recordCount += dates.length;
      people.push({ memberId: newPerson ? null : person.memberId, newPerson, dates });
    }
    if (allDates.size > MAX_DATES || recordCount > MAX_RECORDS) {
      return NextResponse.json({ error: "Too much data in one import" }, { status: 400 });
    }
    if (recordCount === 0) {
      return NextResponse.json({ error: "Nothing to import" }, { status: 400 });
    }

    const result = await db.transaction(async (tx) => {
      const dates = Array.from(allDates).sort();

      // Former members and guests: one shared household each, one record per distinct name
      // (an existing one with the same name is reused)
      const created = { former: 0, guest: 0 };
      const settings = {
        former: { code: FORMER_MEMBERSHIP_CODE, householdName: FORMER_HOUSEHOLD_NAME },
        guest: { code: GUEST_MEMBERSHIP_CODE, householdName: GUEST_HOUSEHOLD_NAME },
      } as const;
      const keyOf = (p: { firstName: string; lastName: string; suffix: string | null }) =>
        [p.lastName, p.firstName, p.suffix ?? ""].map((part) => part.toLowerCase()).join("|");

      for (const kind of ["former", "guest"] as const) {
        const toCreate = people.filter((person) => person.newPerson?.kind === kind);
        if (toCreate.length === 0) continue;
        const { code, householdName } = settings[kind];

        const [existingHousehold] = await tx
          .select({ id: household.id })
          .from(household)
          .where(and(eq(household.churchId, churchId), eq(household.name, householdName)))
          .orderBy(household.createdAt)
          .limit(1);
        const householdId =
          existingHousehold?.id ??
          (
            await tx
              .insert(household)
              .values({ churchId, name: householdName, type: "other" })
              .returning({ id: household.id })
          )[0].id;

        const existing = await tx
          .select({
            id: members.id,
            firstName: members.firstName,
            lastName: members.lastName,
            suffix: members.suffix,
          })
          .from(members)
          .where(and(eq(members.churchId, churchId), eq(members.membershipCode, code)));
        const idByName = new Map(existing.map((p) => [keyOf(p), p.id]));

        for (const person of toCreate) {
          const fields = person.newPerson!;
          const key = keyOf(fields);
          let id = idByName.get(key);
          if (!id) {
            [{ id }] = await tx
              .insert(members)
              .values({
                churchId,
                householdId,
                firstName: fields.firstName,
                lastName: fields.lastName,
                suffix: fields.suffix,
                membershipCode: code,
                participation: "inactive",
              })
              .returning({ id: members.id });
            idByName.set(key, id);
            created[kind]++;
          }
          person.memberId = id;
        }
      }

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

      // One record per member and service (two sheet rows can be the same person)
      const rowByKey = new Map<string, { memberId: string; serviceId: string; attended: boolean; tookCommunion: boolean }>();
      for (const person of people) {
        for (const date of person.dates) {
          const serviceId = serviceForDate.get(date)!;
          rowByKey.set(`${person.memberId}|${serviceId}`, {
            memberId: person.memberId!,
            serviceId,
            attended: true,
            tookCommunion: false,
          });
        }
      }
      const rows = Array.from(rowByKey.values());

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
        membersImported: new Set(people.map((person) => person.memberId)).size,
        formerMembersCreated: created.former,
        guestsCreated: created.guest,
      };
    });

    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    return createErrorResponse(error);
  }
}
