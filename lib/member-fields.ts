import { encrypt } from "@/lib/encryption";
import { sanitizeEmail, sanitizeText } from "@/lib/sanitize";

/**
 * Reads the editable member fields from a create or update request, the same way for both.
 *
 * - A blank value is saved as empty (null), never as "", so clearing a field works and blank
 *   emails don't collide with each other (email1 is unique across the database).
 * - A value that isn't valid (a bad date, an unknown option, an envelope number that isn't a
 *   whole number) is reported by field name instead of failing the save with a generic error.
 * - With partial, a field missing from the request is left out, so it keeps its saved value.
 */

const TEXT_FIELDS = [
  "middleName",
  "suffix",
  "preferredName",
  "maidenName",
  "title",
  "phoneHome",
  "phoneCell1",
  "phoneCell2",
  "membershipCode",
] as const;

const EMAIL_FIELDS = ["email1", "email2"] as const;

const DATE_FIELDS = [
  "baptismDate",
  "confirmationDate",
  "weddingAnniversaryDate",
  "dateReceived",
  "dateRemoved",
  "deceasedDate",
] as const;

const OPTIONS = {
  sex: ["male", "female", "other"],
  receivedBy: [
    "adult_confirmation",
    "affirmation_of_faith",
    "baptism",
    "junior_confirmation",
    "transfer",
    "with_parents",
    "other_denomination",
    "unknown",
  ],
  removedBy: [
    "death",
    "excommunication",
    "inactivity",
    "moved_no_transfer",
    "released",
    "removed_by_request",
    "transfer",
    "other",
  ],
  sequence: ["head_of_house", "spouse", "child"],
} as const;

const PARTICIPATION = ["active", "deceased", "homebound", "military", "inactive", "school"] as const;

const LABELS: Record<string, string> = {
  sex: "Sex",
  receivedBy: "Received By",
  removedBy: "Removed By",
  sequence: "Role in Household",
  participation: "Participation Status",
  dateOfBirth: "Date of Birth",
  baptismDate: "Baptism Date",
  confirmationDate: "Confirmation Date",
  weddingAnniversaryDate: "Wedding Anniversary",
  dateReceived: "Date Received",
  dateRemoved: "Date Removed",
  deceasedDate: "Deceased Date",
  envelopeNumber: "Envelope Number",
};

const MAX_ENVELOPE = 2147483647;

export type MemberFields = {
  firstName?: string;
  lastName?: string;
  middleName?: string | null;
  suffix?: string | null;
  preferredName?: string | null;
  maidenName?: string | null;
  title?: string | null;
  phoneHome?: string | null;
  phoneCell1?: string | null;
  phoneCell2?: string | null;
  membershipCode?: string | null;
  email1?: string | null;
  email2?: string | null;
  baptismDate?: string | null;
  confirmationDate?: string | null;
  weddingAnniversaryDate?: string | null;
  dateReceived?: string | null;
  dateRemoved?: string | null;
  deceasedDate?: string | null;
  dateOfBirth?: string | null;
  sex?: (typeof OPTIONS.sex)[number] | null;
  receivedBy?: (typeof OPTIONS.receivedBy)[number] | null;
  removedBy?: (typeof OPTIONS.removedBy)[number] | null;
  sequence?: (typeof OPTIONS.sequence)[number] | null;
  participation?: (typeof PARTICIPATION)[number];
  envelopeNumber?: number | null;
};

function isBlank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === "string" && value.trim() === "");
}

/** A real calendar date as YYYY-MM-DD */
export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map((part) => parseInt(part, 10));
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function parseMemberFields(
  body: Record<string, unknown>,
  { partial }: { partial: boolean },
): { fields: MemberFields; error: string | null } {
  const fields: MemberFields = {};
  const has = (key: string) => (partial ? body[key] !== undefined : true);
  const fail = (message: string) => ({ fields, error: message });

  for (const key of ["firstName", "lastName"] as const) {
    if (has(key)) {
      const value = typeof body[key] === "string" ? sanitizeText(body[key] as string).trim() : "";
      if (!value) return fail("First name and last name are required");
      fields[key] = value;
    }
  }

  for (const key of TEXT_FIELDS) {
    if (!has(key)) continue;
    const value = body[key];
    fields[key] = isBlank(value) ? null : sanitizeText(String(value)).trim() || null;
  }

  for (const key of EMAIL_FIELDS) {
    if (!has(key)) continue;
    const value = body[key];
    fields[key] = isBlank(value) ? null : sanitizeEmail(String(value)) || null;
  }

  for (const key of [...DATE_FIELDS, "dateOfBirth"] as const) {
    if (!has(key)) continue;
    const value = body[key];
    if (isBlank(value)) {
      fields[key] = null;
      continue;
    }
    const text = String(value).trim().slice(0, 10);
    if (!isValidIsoDate(text)) return fail(`${LABELS[key]} isn't a valid date`);
    // Date of birth is stored encrypted
    fields[key] = key === "dateOfBirth" ? encrypt(text) : text;
  }

  for (const key of Object.keys(OPTIONS) as Array<keyof typeof OPTIONS>) {
    if (!has(key)) continue;
    const value = body[key];
    if (isBlank(value)) {
      fields[key] = null;
      continue;
    }
    const normalized = String(value).trim().toLowerCase();
    if (!(OPTIONS[key] as readonly string[]).includes(normalized)) {
      return fail(`${LABELS[key]} has an unknown value: ${String(value).slice(0, 40)}`);
    }
    (fields as Record<string, unknown>)[key] = normalized;
  }

  if (has("participation")) {
    const value = body.participation;
    if (isBlank(value)) {
      if (!partial) fields.participation = "active";
    } else {
      const normalized = String(value).trim().toLowerCase();
      if (!(PARTICIPATION as readonly string[]).includes(normalized)) {
        return fail(`${LABELS.participation} has an unknown value: ${String(value).slice(0, 40)}`);
      }
      fields.participation = normalized as MemberFields["participation"];
    }
  }

  if (has("envelopeNumber")) {
    const value = body.envelopeNumber;
    if (isBlank(value)) {
      fields.envelopeNumber = null;
    } else {
      const number = typeof value === "number" ? value : Number(String(value).trim());
      if (!Number.isInteger(number) || number < 0 || number > MAX_ENVELOPE) {
        return fail(`${LABELS.envelopeNumber} must be a whole number`);
      }
      fields.envelopeNumber = number;
    }
  }

  return { fields, error: null };
}
