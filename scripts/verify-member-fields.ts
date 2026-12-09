/**
 * Checks that every member field saves, changes and clears correctly, using the same field
 * handling as the create and edit API routes (lib/member-fields.ts), against the real database.
 * Everything runs in one transaction that is always rolled back: nothing is left behind.
 *
 *   npx tsx scripts/verify-member-fields.ts
 */
import "dotenv/config";
import { eq } from "drizzle-orm";

import { db } from "../db";
import { churches, household, members } from "../db/schema";
import { decryptMember } from "../lib/encryption";
import { parseMemberFields } from "../lib/member-fields";

class Rollback extends Error {}

const filled = {
  firstName: "Verify",
  lastName: "Fields",
  middleName: "Middle",
  suffix: "Jr.",
  preferredName: "Pref",
  maidenName: "Maiden",
  title: "Dr.",
  sex: "female",
  dateOfBirth: "1980-02-29",
  email1: `verify-fields-${Date.now()}@example.com`,
  email2: "Second@Example.com",
  phoneHome: "507-555-0100",
  phoneCell1: "507-555-0101",
  phoneCell2: "507-555-0102",
  baptismDate: "1980-04-06",
  confirmationDate: "1994-05-22",
  weddingAnniversaryDate: "2005-06-18",
  receivedBy: "transfer",
  dateReceived: "2010-01-03",
  removedBy: "death",
  dateRemoved: "2025-12-31",
  deceasedDate: "2025-12-30",
  membershipCode: "COMM",
  participation: "homebound",
  sequence: "spouse",
  envelopeNumber: 4321,
};

// Every field changed to a different value
const changed = {
  firstName: "Verify2",
  lastName: "Fields2",
  middleName: "Mid2",
  suffix: "Sr.",
  preferredName: "Pref2",
  maidenName: "Maiden2",
  title: "Mrs.",
  sex: "male",
  dateOfBirth: "1975-12-01",
  email1: `verify-fields-2-${Date.now()}@example.com`,
  email2: "two@example.com",
  phoneHome: "1",
  phoneCell1: "2",
  phoneCell2: "3",
  baptismDate: "1975-12-25",
  confirmationDate: "1990-04-01",
  weddingAnniversaryDate: "2000-01-01",
  receivedBy: "adult_confirmation",
  dateReceived: "2011-02-02",
  removedBy: "transfer",
  dateRemoved: "2024-03-03",
  deceasedDate: "2024-03-01",
  membershipCode: "VOTING",
  participation: "military",
  sequence: "head_of_house",
  envelopeNumber: 0,
};

// What the edit form sends when every optional field is emptied
const cleared = Object.fromEntries(
  Object.keys(filled).map((key) => [key, key === "firstName" || key === "lastName" ? changed[key as "firstName"] : null]),
) as Record<string, unknown>;
cleared.participation = "active";

const expectedAfterSave = (input: Record<string, unknown>) => {
  const out: Record<string, unknown> = { ...input };
  if (typeof out.email1 === "string") out.email1 = out.email1.toLowerCase();
  if (typeof out.email2 === "string") out.email2 = out.email2.toLowerCase();
  return out;
};

let failures = 0;
function compare(step: string, row: Record<string, unknown>, expected: Record<string, unknown>) {
  for (const [key, value] of Object.entries(expected)) {
    const actual = row[key] ?? null;
    if (actual !== (value ?? null)) {
      failures++;
      console.log(`  FAIL ${step}: ${key} saved as ${JSON.stringify(actual)}, expected ${JSON.stringify(value)}`);
    }
  }
  console.log(`${failures === 0 ? "ok  " : "    "} ${step}: ${Object.keys(expected).length} fields checked`);
}

async function main() {
  const [church] = await db.select({ id: churches.id }).from(churches).limit(1);
  if (!church) throw new Error("No church to test with");

  try {
    await db.transaction(async (tx) => {
      const [testHousehold] = await tx
        .insert(household)
        .values({ churchId: church.id, name: "Verify Fields Test", type: "single" })
        .returning({ id: household.id });

      const read = async (id: string) => {
        const [row] = await tx.select().from(members).where(eq(members.id, id));
        return decryptMember(row) as unknown as Record<string, unknown>;
      };

      // 1. Create with every field filled (as POST /api/members)
      const created = parseMemberFields(filled, { partial: false });
      if (created.error) throw new Error(`create rejected: ${created.error}`);
      const [{ id }] = await tx
        .insert(members)
        .values({
          ...created.fields,
          firstName: created.fields.firstName!,
          lastName: created.fields.lastName!,
          churchId: church.id,
          householdId: testHousehold.id,
        })
        .returning({ id: members.id });
      compare("create, every field filled", await read(id), expectedAfterSave(filled));

      // 2. Edit every field (as PUT /api/members/[id])
      const edited = parseMemberFields(changed, { partial: true });
      if (edited.error) throw new Error(`edit rejected: ${edited.error}`);
      await tx.update(members).set(edited.fields).where(eq(members.id, id));
      compare("edit, every field changed", await read(id), expectedAfterSave(changed));

      // 3. A partial edit leaves the other fields alone
      const partial = parseMemberFields({ phoneHome: "999" }, { partial: true });
      await tx.update(members).set(partial.fields).where(eq(members.id, id));
      compare("edit, one field only", await read(id), { ...expectedAfterSave(changed), phoneHome: "999" });

      // 4. Clear every optional field (as the edit form sends blanks)
      const emptied = parseMemberFields(cleared, { partial: true });
      if (emptied.error) throw new Error(`clear rejected: ${emptied.error}`);
      await tx.update(members).set(emptied.fields).where(eq(members.id, id));
      compare("edit, every field cleared", await read(id), cleared);

      // 5. Blank strings (not null) also clear, and two blank emails don't collide
      const blanks = parseMemberFields({ email1: "", email2: "  ", middleName: "", envelopeNumber: "" }, { partial: true });
      await tx.update(members).set(blanks.fields).where(eq(members.id, id));
      compare("edit, blank strings", await read(id), { email1: null, email2: null, middleName: null, envelopeNumber: null });
      const [{ id: second }] = await tx
        .insert(members)
        .values({
          ...parseMemberFields({ firstName: "Second", lastName: "Blank", email1: "" }, { partial: false }).fields,
          firstName: "Second",
          lastName: "Blank",
          churchId: church.id,
          householdId: testHousehold.id,
        })
        .returning({ id: members.id });
      compare("second member with blank email", await read(second), { email1: null });

      throw new Rollback();
    });
  } catch (error) {
    if (!(error instanceof Rollback)) throw error;
  }

  // 6. Bad values are refused with a message naming the field
  const refusals: Array<[Record<string, unknown>, string]> = [
    [{ baptismDate: "2020-02-30" }, "Baptism Date"],
    [{ deceasedDate: "12/01/2020" }, "Deceased Date"],
    [{ sex: "unknown" }, "Sex"],
    [{ receivedBy: "mail" }, "Received By"],
    [{ removedBy: "gone" }, "Removed By"],
    [{ sequence: "cousin" }, "Role in Household"],
    [{ participation: "away" }, "Participation Status"],
    [{ envelopeNumber: "12a" }, "Envelope Number"],
    [{ envelopeNumber: -1 }, "Envelope Number"],
    [{ firstName: "" }, "First name"],
  ];
  for (const [input, label] of refusals) {
    const { error } = parseMemberFields(input, { partial: true });
    if (!error || !error.includes(label)) {
      failures++;
      console.log(`  FAIL refused ${JSON.stringify(input)}: got ${JSON.stringify(error)}`);
    }
  }
  console.log(`${failures === 0 ? "ok  " : "    "} bad values refused: ${refusals.length} checked`);

  console.log(failures === 0 ? "\nAll member fields save, change and clear correctly." : `\n${failures} problem(s) found.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
