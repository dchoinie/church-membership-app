import { NextResponse } from "next/server";
import { eq, and } from "drizzle-orm";

import { db } from "@/db";
import { givingStatements, household, members } from "@/db/schema";
import { getAuthContext, requirePermission } from "@/lib/api-helpers";
import { createErrorResponse } from "@/lib/error-handler";
import { checkCsrfToken } from "@/lib/csrf";
import { sanitizeText } from "@/lib/sanitize";
import { decryptMember } from "@/lib/encryption";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { churchId } = await getAuthContext(request);
    const { id } = await params;

    // Get household and verify it belongs to church
    const [h] = await db
      .select()
      .from(household)
      .where(and(eq(household.id, id), eq(household.churchId, churchId)))
      .limit(1);

    if (!h) {
      return NextResponse.json({ error: "Household not found" }, { status: 404 });
    }

    // Get all members in this household (filtered by churchId)
    const householdMembers = await db
      .select({
        id: members.id,
        firstName: members.firstName,
        middleName: members.middleName,
        lastName: members.lastName,
        suffix: members.suffix,
        preferredName: members.preferredName,
        email1: members.email1,
        phoneHome: members.phoneHome,
        phoneCell1: members.phoneCell1,
        participation: members.participation,
        envelopeNumber: members.envelopeNumber,
        dateOfBirth: members.dateOfBirth,
        sex: members.sex,
        sequence: members.sequence,
        dateRemoved: members.dateRemoved,
      })
      .from(members)
      .where(and(eq(members.householdId, id), eq(members.churchId, churchId)));

    return NextResponse.json({
      household: h,
      members: householdMembers.map(decryptMember),
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    // Check CSRF token
    const csrfError = await checkCsrfToken(request);
    if (csrfError) return csrfError;

    // Require members_edit permission
    const { churchId } = await requirePermission("members_edit", request);
    const { id } = await params;
    const body = await request.json();

    // Check if household exists and belongs to church
    const [existingHousehold] = await db
      .select()
      .from(household)
      .where(and(eq(household.id, id), eq(household.churchId, churchId)))
      .limit(1);

    if (!existingHousehold) {
      return NextResponse.json({ error: "Household not found" }, { status: 404 });
    }

    // Sanitize input (a blank value clears the field: null, since undefined would be skipped)
    const sanitizedData = {
      name: body.name !== undefined ? (body.name ? sanitizeText(body.name) : null) : existingHousehold.name,
      personAssigned: body.personAssigned !== undefined ? (body.personAssigned ? sanitizeText(body.personAssigned) : null) : existingHousehold.personAssigned,
      ministryGroup: body.ministryGroup !== undefined ? (body.ministryGroup ? sanitizeText(body.ministryGroup) : null) : existingHousehold.ministryGroup,
      address1: body.address1 !== undefined ? (body.address1 ? sanitizeText(body.address1) : null) : existingHousehold.address1,
      address2: body.address2 !== undefined ? (body.address2 ? sanitizeText(body.address2) : null) : existingHousehold.address2,
      city: body.city !== undefined ? (body.city ? sanitizeText(body.city) : null) : existingHousehold.city,
      state: body.state !== undefined ? (body.state ? sanitizeText(body.state) : null) : existingHousehold.state,
      zip: body.zip !== undefined ? (body.zip ? sanitizeText(body.zip) : null) : existingHousehold.zip,
      country: body.country !== undefined ? (body.country ? sanitizeText(body.country) : null) : existingHousehold.country,
    };

    // Update household
    const [updatedHousehold] = await db
      .update(household)
      .set({
        name: sanitizedData.name,
        type: body.type !== undefined ? (body.type || null) : existingHousehold.type,
        isNonHousehold: body.isNonHousehold !== undefined ? body.isNonHousehold : existingHousehold.isNonHousehold,
        personAssigned: sanitizedData.personAssigned,
        ministryGroup: sanitizedData.ministryGroup,
        address1: sanitizedData.address1,
        address2: sanitizedData.address2,
        city: sanitizedData.city,
        state: sanitizedData.state,
        zip: sanitizedData.zip,
        country: sanitizedData.country,
        alternateAddressBegin: body.alternateAddressBegin !== undefined ? (body.alternateAddressBegin || null) : existingHousehold.alternateAddressBegin,
        alternateAddressEnd: body.alternateAddressEnd !== undefined ? (body.alternateAddressEnd || null) : existingHousehold.alternateAddressEnd,
        updatedAt: new Date(),
      })
      .where(eq(household.id, id))
      .returning();

    return NextResponse.json({ household: updatedHousehold });
  } catch (error) {
    return createErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    // Check CSRF token
    const csrfError = await checkCsrfToken(request);
    if (csrfError) return csrfError;

    // Require members_edit permission
    const { churchId } = await requirePermission("members_edit", request);
    const { id } = await params;

    // Check if household exists and belongs to church
    const [existingHousehold] = await db
      .select()
      .from(household)
      .where(and(eq(household.id, id), eq(household.churchId, churchId)))
      .limit(1);

    if (!existingHousehold) {
      return NextResponse.json({ error: "Household not found" }, { status: 404 });
    }

    // Check if household has members (filtered by churchId)
    const householdMembers = await db
      .select()
      .from(members)
      .where(and(eq(members.householdId, id), eq(members.churchId, churchId)))
      .limit(1);

    if (householdMembers.length > 0) {
      return NextResponse.json(
        { error: "Cannot delete household with members. Move them to another household first." },
        { status: 400 },
      );
    }

    // Deleting a household would also delete its giving statements
    const [statement] = await db
      .select({ id: givingStatements.id })
      .from(givingStatements)
      .where(eq(givingStatements.householdId, id))
      .limit(1);

    if (statement) {
      return NextResponse.json(
        { error: "This household has giving statements on file, so it can't be deleted." },
        { status: 400 },
      );
    }

    // Delete household (cascade handled by DB - members.householdId will be set to null)
    await db.delete(household).where(eq(household.id, id));

    return NextResponse.json({ success: true });
  } catch (error) {
    return createErrorResponse(error);
  }
}

