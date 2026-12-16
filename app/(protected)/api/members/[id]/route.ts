import { NextResponse } from "next/server";
import { eq, and, ne } from "drizzle-orm";

import { db } from "@/db";
import { members, household } from "@/db/schema";
import { getAuthContext, requirePermission } from "@/lib/api-helpers";
import { createErrorResponse } from "@/lib/error-handler";
import { checkCsrfToken } from "@/lib/csrf";
import { decryptMember } from "@/lib/encryption";
import { parseMemberFields } from "@/lib/member-fields";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { churchId } = await getAuthContext(request);
    const { id } = await params;

    // Get member and verify it belongs to church
    const [member] = await db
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
        weddingAnniversaryDate: members.weddingAnniversaryDate,
        receivedBy: members.receivedBy,
        dateReceived: members.dateReceived,
        removedBy: members.removedBy,
        dateRemoved: members.dateRemoved,
        deceasedDate: members.deceasedDate,
        membershipCode: members.membershipCode,
        envelopeNumber: members.envelopeNumber,
        participation: members.participation,
        sequence: members.sequence,
        createdAt: members.createdAt,
        updatedAt: members.updatedAt,
      })
      .from(members)
      .where(and(eq(members.id, id), eq(members.churchId, churchId)))
      .limit(1);

    if (!member) {
      return NextResponse.json({ error: "Member not found" }, { status: 404 });
    }

    // Find head of household using sequence column
    let headOfHousehold: { id: string; firstName: string; lastName: string; isCurrentMember: boolean } | null = null;

    if (member.householdId) {
      // Find member with sequence = "head_of_house" in the same household
      const [headMember] = await db
        .select({
          id: members.id,
          firstName: members.firstName,
          lastName: members.lastName,
        })
        .from(members)
        .where(
          and(
            eq(members.householdId, member.householdId),
            eq(members.sequence, "head_of_house"),
            eq(members.churchId, churchId)
          )
        )
        .limit(1);

      if (headMember) {
        headOfHousehold = {
          ...headMember,
          isCurrentMember: headMember.id === member.id,
        };
      }
    }

    return NextResponse.json({ 
      member: decryptMember({
        ...member,
        headOfHousehold,
      }),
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

    // Read and check the fields; anything not sent keeps its saved value
    const { fields, error: fieldError } = parseMemberFields(body, { partial: true });
    if (fieldError) {
      return NextResponse.json({ error: fieldError }, { status: 400 });
    }

    // Check if member exists and belongs to church
    const [existingMember] = await db
      .select()
      .from(members)
      .where(and(eq(members.id, id), eq(members.churchId, churchId)))
      .limit(1);

    if (!existingMember) {
      return NextResponse.json({ error: "Member not found" }, { status: 404 });
    }

    // Email must be unique within the church (it's a database rule)
    if (fields.email1 && fields.email1 !== existingMember.email1) {
      const [emailConflict] = await db
        .select({ id: members.id })
        .from(members)
        .where(
          and(
            eq(members.churchId, churchId),
            eq(members.email1, fields.email1),
            ne(members.id, id),
          ),
        )
        .limit(1);

      if (emailConflict) {
        return NextResponse.json(
          { error: "That email is already used by another member record" },
          { status: 400 },
        );
      }
    }

    // Enforce household requirement - all members must belong to a household
    const newHouseholdId = body.householdId !== undefined ? body.householdId : existingMember.householdId;
    if (!newHouseholdId) {
      return NextResponse.json(
        { error: "Household is required. All members must belong to a household." },
        { status: 400 },
      );
    }

    // Validate that household exists and belongs to church if householdId is being changed
    if (body.householdId !== undefined && body.householdId !== existingMember.householdId) {
      const [targetHousehold] = await db
        .select()
        .from(household)
        .where(and(eq(household.id, body.householdId), eq(household.churchId, churchId)))
        .limit(1);

      if (!targetHousehold) {
        return NextResponse.json(
          { error: "Selected household does not exist" },
          { status: 400 },
        );
      }
    }

    const [updatedMember] = await db
      .update(members)
      .set({ ...fields, householdId: newHouseholdId })
      .where(eq(members.id, id))
      .returning();

    return NextResponse.json({ member: decryptMember(updatedMember) });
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

    // Check if member exists and belongs to church
    const [existingMember] = await db
      .select()
      .from(members)
      .where(and(eq(members.id, id), eq(members.churchId, churchId)))
      .limit(1);

    if (!existingMember) {
      return NextResponse.json({ error: "Member not found" }, { status: 404 });
    }

    // Delete member (cascade handled by DB)
    await db.delete(members).where(eq(members.id, id));

    return NextResponse.json({ success: true });
  } catch (error) {
    return createErrorResponse(error);
  }
}

