import { NextResponse } from "next/server";
import { eq, desc, and } from "drizzle-orm";

import { db } from "@/db";
import { giving, members, givingItems, givingCategories } from "@/db/schema";
import { requirePermission } from "@/lib/api-helpers";
import { createErrorResponse } from "@/lib/error-handler";
import { decrypt } from "@/lib/encryption";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ memberId: string }> },
) {
  try {
    const { churchId } = await requirePermission("giving_details_view", request);
    const { memberId } = await params;

    // Get member info and verify it belongs to church
    const [member] = await db
      .select()
      .from(members)
      .where(and(eq(members.id, memberId), eq(members.churchId, churchId)))
      .limit(1);

    if (!member) {
      return NextResponse.json(
        { error: "Member not found" },
        { status: 404 },
      );
    }

    // Determine which member's giving records to fetch
    // Use the member's envelope number to find head of household if applicable
    let targetMemberId = memberId;

    if (member.envelopeNumber) {
      // Find all members with this envelope number (filtered by churchId)
      const householdMembers = await db
        .select({
          id: members.id,
          sex: members.sex,
          dateOfBirth: members.dateOfBirth,
        })
        .from(members)
        .where(and(eq(members.envelopeNumber, member.envelopeNumber), eq(members.churchId, churchId)));

      if (householdMembers.length > 0) {
        // Decrypt dateOfBirth for sorting (values may be encrypted in DB)
        const membersWithDecryptedDob = householdMembers.map((m) => ({
          ...m,
          dateOfBirth: m.dateOfBirth ? decrypt(m.dateOfBirth) : null,
        }));
        // Find head of household: oldest male member
        const males = membersWithDecryptedDob.filter(m => m.sex === "male");
        
        if (males.length > 0) {
          const sortedMales = males.sort((a, b) => {
            if (!a.dateOfBirth) return 1;
            if (!b.dateOfBirth) return -1;
            return new Date(a.dateOfBirth).getTime() - new Date(b.dateOfBirth).getTime();
          });
          targetMemberId = sortedMales[0].id;
        } else {
          // No males, use oldest member overall
          const sortedAll = membersWithDecryptedDob.sort((a, b) => {
            if (!a.dateOfBirth) return 1;
            if (!b.dateOfBirth) return -1;
            return new Date(a.dateOfBirth).getTime() - new Date(b.dateOfBirth).getTime();
          });
          targetMemberId = sortedAll[0].id;
        }
      }
    }

    // Get all giving records for the target member (head of household)
    const givingRecordsRaw = await db
      .select({
        id: giving.id,
        memberId: giving.memberId,
        serviceId: giving.serviceId,
        dateGiven: giving.dateGiven,
        notes: giving.notes,
        createdAt: giving.createdAt,
        updatedAt: giving.updatedAt,
        member: {
          id: members.id,
          firstName: members.firstName,
          lastName: members.lastName,
        },
      })
      .from(giving)
      .innerJoin(members, eq(giving.memberId, members.id))
      .where(and(eq(giving.memberId, targetMemberId), eq(members.churchId, churchId)))
      .orderBy(desc(giving.dateGiven), desc(giving.createdAt));

    // Fetch items for each giving record
    const givingRecords = await Promise.all(
      givingRecordsRaw.map(async (record) => {
        const items = await db
          .select({
            categoryId: givingItems.categoryId,
            categoryName: givingCategories.name,
            amount: givingItems.amount,
          })
          .from(givingItems)
          .innerJoin(givingCategories, eq(givingItems.categoryId, givingCategories.id))
          .where(eq(givingItems.givingId, record.id));

        return {
          ...record,
          items,
        };
      })
    );

    return NextResponse.json({ giving: givingRecords });
  } catch (error) {
    return createErrorResponse(error);
  }
}

