import { NextResponse } from "next/server";
import { eq, asc, count, and } from "drizzle-orm";

import { db } from "@/db";
import { members, household } from "@/db/schema";
import { getAuthContext, requirePermission } from "@/lib/api-helpers";
import { checkMemberLimit } from "@/lib/member-limits";
import { createErrorResponse } from "@/lib/error-handler";
import { checkCsrfToken } from "@/lib/csrf";
import { decryptMember } from "@/lib/encryption";
import { parseMemberFields } from "@/lib/member-fields";
import { GUEST_HOUSEHOLD_NAME, GUEST_MEMBERSHIP_CODE } from "@/lib/guests";
import { onlyRealMembers } from "@/lib/guests";

export async function GET(request: Request) {
  try {
    const { churchId } = await getAuthContext(request);

    // Parse query parameters
    const { searchParams } = new URL(request.url);
    const page = parseInt(searchParams.get("page") || "1", 10);
    const pageSize = parseInt(searchParams.get("pageSize") || "50", 10);

    // Validate pagination parameters
    const validPage = Math.max(1, page);
    const validPageSize = Math.max(1, Math.min(100, pageSize)); // Max 100 per page
    const offset = (validPage - 1) * validPageSize;

    // Get total count (filtered by churchId)
    const [totalResult] = await db
      .select({ count: count() })
      .from(members)
      .where(and(eq(members.churchId, churchId), onlyRealMembers));
    const total = totalResult.count;
    const totalPages = Math.ceil(total / validPageSize);

    // Get paginated members, sorted alphabetically by last name, then first name (filtered by churchId)
    const paginatedMembers = await db
      .select({
        id: members.id,
        householdId: members.householdId,
        firstName: members.firstName,
        middleName: members.middleName,
        lastName: members.lastName,
        suffix: members.suffix,
        preferredName: members.preferredName,
        maidenName: members.maidenName,
        title: members.title,
        sex: members.sex,
        dateOfBirth: members.dateOfBirth,
        email1: members.email1,
        email2: members.email2,
        phoneHome: members.phoneHome,
        phoneCell1: members.phoneCell1,
        phoneCell2: members.phoneCell2,
        baptismDate: members.baptismDate,
        confirmationDate: members.confirmationDate,
        receivedBy: members.receivedBy,
        dateReceived: members.dateReceived,
        removedBy: members.removedBy,
        dateRemoved: members.dateRemoved,
        deceasedDate: members.deceasedDate,
        membershipCode: members.membershipCode,
        envelopeNumber: members.envelopeNumber,
        participation: members.participation,
        createdAt: members.createdAt,
        updatedAt: members.updatedAt,
      })
      .from(members)
      .where(and(eq(members.churchId, churchId), onlyRealMembers))
      .orderBy(asc(members.lastName), asc(members.firstName), asc(members.id))
      .limit(validPageSize)
      .offset(offset);

    return NextResponse.json({
      members: paginatedMembers.map(decryptMember),
      pagination: {
        page: validPage,
        pageSize: validPageSize,
        total,
        totalPages,
      },
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    // Check CSRF token
    const csrfError = await checkCsrfToken(request);
    if (csrfError) return csrfError;

    // Require members_edit permission
    const { churchId } = await requirePermission("members_edit", request);

    const body = await request.json();

    const { fields, error: fieldError } = parseMemberFields(body, { partial: false });
    if (fieldError) {
      return NextResponse.json({ error: fieldError }, { status: 400 });
    }

    // Enforce household requirement - all members must belong to a household
    if (!body.householdId && !body.createNewHousehold) {
      return NextResponse.json(
        { error: "Household is required. Please select an existing household or create a new one." },
        { status: 400 },
      );
    }

    // Email must be unique within the church (it's a database rule)
    if (fields.email1) {
      const [emailConflict] = await db
        .select({ id: members.id })
        .from(members)
        .where(and(eq(members.churchId, churchId), eq(members.email1, fields.email1)))
        .limit(1);

      if (emailConflict) {
        return NextResponse.json(
          { error: "That email is already used by another member record" },
          { status: 400 },
        );
      }
    }

    const isGuestRecord = body.membershipCode === GUEST_MEMBERSHIP_CODE;

    // Guests don't count toward the plan's member limit. Check before creating any household,
    // so a rejected member doesn't leave an empty household behind.
    if (!isGuestRecord) {
      const limitCheck = await checkMemberLimit(churchId, 1);
      if (!limitCheck.allowed) {
        const planName = limitCheck.plan === "premium" ? "Premium" : "Basic";
        const limitText = limitCheck.limit === Infinity ? "unlimited" : limitCheck.limit.toString();
        return NextResponse.json(
          {
            error: `Member limit reached. Your ${planName} plan allows up to ${limitText} members. Upgrade to Premium for unlimited members.`,
          },
          { status: 403 },
        );
      }
    }

    let householdId = body.householdId || null;

    // All guests share one "Guests" household instead of getting a new household each
    if (isGuestRecord && body.createNewHousehold) {
      const [guestHousehold] = await db
        .select({ id: household.id })
        .from(household)
        .where(and(eq(household.churchId, churchId), eq(household.name, GUEST_HOUSEHOLD_NAME)))
        .orderBy(asc(household.createdAt))
        .limit(1);

      if (guestHousehold) {
        householdId = guestHousehold.id;
      } else {
        const [newGuestHousehold] = await db
          .insert(household)
          .values({ churchId, name: GUEST_HOUSEHOLD_NAME, type: "other" })
          .returning();
        householdId = newGuestHousehold.id;
      }
    } else if (body.createNewHousehold) {
      // If creating a new household, create it first
      const [newHousehold] = await db
        .insert(household)
        .values({
          churchId,
          name: body.householdName || null,
          type: body.householdType || "single", // Default to "single" for new households
        })
        .returning();
      
      householdId = newHousehold.id;
    }

    // Validate that householdId exists and belongs to church if provided
    if (householdId) {
      const [existingHousehold] = await db
        .select()
        .from(household)
        .where(and(eq(household.id, householdId), eq(household.churchId, churchId)))
        .limit(1);

      if (!existingHousehold) {
        return NextResponse.json(
          { error: "Selected household does not exist" },
          { status: 400 },
        );
      }
    }

    const [newMember] = await db
      .insert(members)
      .values({
        ...fields,
        firstName: fields.firstName!,
        lastName: fields.lastName!,
        churchId,
        householdId,
      })
      .returning();

    return NextResponse.json({ member: decryptMember(newMember) }, { status: 201 });
  } catch (error) {
    return createErrorResponse(error);
  }
}

