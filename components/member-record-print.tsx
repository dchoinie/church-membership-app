"use client";

import { useRef } from "react";
import { format } from "date-fns";
import { PrinterIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useHousehold } from "@/lib/hooks/use-household";
import type { Member } from "@/lib/hooks/use-member";
import { printElement } from "@/lib/print-html";

// Dates come as YYYY-MM-DD: parse as a local date so they don't shift a day
const formatDate = (value: string | null | undefined) => {
  if (!value) return "";
  const [year, month, day] = value.slice(0, 10).split("-").map((part) => parseInt(part, 10));
  if (!year || !month || !day) return value;
  return format(new Date(year, month - 1, day), "MMM d, yyyy");
};

// "head_of_house" -> "Head Of House"
const humanize = (value: string | null | undefined) =>
  value ? value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "";

const ROLE_ORDER: Record<string, number> = { head_of_house: 0, spouse: 1, child: 2 };

// Lays out the record as label/value pairs in two columns on paper
const PRINT_CSS = `
  .record-section { margin-bottom: 14px; break-inside: avoid; }
  .record-section h2 { font-size: 13px; border-bottom: 1px solid #000; margin: 0 0 6px; padding-bottom: 2px; }
  .record-grid { display: grid; grid-template-columns: 1fr 1fr; column-gap: 24px; row-gap: 3px; }
  .record-field { display: flex; gap: 6px; font-size: 11px; }
  .record-label { min-width: 120px; color: #444; }
  .record-value { font-weight: 600; }
  .record-value.empty { font-weight: 400; color: #999; }
  .record-footer { font-size: 10px; color: #666; margin-top: 16px; }
`;

function Field({ label, value }: { label: string; value: string | number | null | undefined }) {
  const empty = value === null || value === undefined || value === "";
  return (
    <div className="record-field">
      <span className="record-label">{label}:</span>
      {/* An underline for blanks gives room to write a correction */}
      <span className={empty ? "record-value empty" : "record-value"}>{empty ? "____________" : value}</span>
    </div>
  );
}

/**
 * "Print Record" button for a member's page: prints a one-page record of everything held
 * about the member and their household, so it can be checked against the church's old records.
 */
export function MemberRecordPrint({ member }: { member: Member }) {
  const printRef = useRef<HTMLDivElement>(null);
  const { household, members: householdMembers } = useHousehold(member.householdId ?? null);

  const fullName = [member.title, member.firstName, member.middleName, member.lastName, member.suffix]
    .filter(Boolean)
    .join(" ");

  const address = household
    ? [
        household.address1,
        household.address2,
        [household.city, household.state].filter(Boolean).join(", ") + (household.zip ? ` ${household.zip}` : ""),
      ]
        .map((line) => line?.trim())
        .filter(Boolean)
        .join(", ")
    : "";

  const others = householdMembers
    .filter((m) => m.id !== member.id)
    .sort(
      (a, b) =>
        (ROLE_ORDER[a.sequence ?? ""] ?? 3) - (ROLE_ORDER[b.sequence ?? ""] ?? 3) ||
        (a.dateOfBirth ?? "9999").localeCompare(b.dateOfBirth ?? "9999"),
    );

  return (
    <>
      <Button
        variant="outline"
        className="cursor-pointer"
        onClick={() => printElement(printRef.current, `Member Record: ${member.lastName}, ${member.firstName}`, PRINT_CSS)}
      >
        <PrinterIcon className="mr-2 h-4 w-4" />
        Print Record
      </Button>

      {/* Printed content only; not shown on the page */}
      <div ref={printRef} className="hidden">
        <div className="record-section">
          <h2>Personal</h2>
          <div className="record-grid">
            <Field label="Full Name" value={fullName} />
            <Field label="Preferred Name" value={member.preferredName} />
            <Field label="Maiden Name" value={member.maidenName} />
            <Field label="Sex" value={humanize(member.sex)} />
            <Field label="Date of Birth" value={formatDate(member.dateOfBirth)} />
            <Field label="Participation" value={humanize(member.participation)} />
          </div>
        </div>

        <div className="record-section">
          <h2>Contact</h2>
          <div className="record-grid">
            <Field label="Email" value={member.email1} />
            <Field label="Email 2" value={member.email2} />
            <Field label="Home Phone" value={member.phoneHome} />
            <Field label="Cell Phone" value={member.phoneCell1} />
            <Field label="Cell Phone 2" value={member.phoneCell2} />
          </div>
        </div>

        <div className="record-section">
          <h2>Household</h2>
          <div className="record-grid">
            <Field label="Household" value={household?.name} />
            <Field label="Role in Household" value={humanize(member.sequence)} />
            <Field label="Address" value={address} />
            <Field label="Envelope Number" value={member.envelopeNumber} />
          </div>
          {others.length > 0 && (
            <table style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  <th>Other Household Members</th>
                  <th>Role</th>
                  <th>Date of Birth</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {others.map((m) => (
                  <tr key={m.id}>
                    <td>
                      {m.firstName} {m.lastName}
                    </td>
                    <td>{humanize(m.sequence)}</td>
                    <td>{formatDate(m.dateOfBirth)}</td>
                    <td>{humanize(m.participation)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="record-section">
          <h2>Church Record</h2>
          <div className="record-grid">
            <Field label="Baptism Date" value={formatDate(member.baptismDate)} />
            <Field label="Confirmation Date" value={formatDate(member.confirmationDate)} />
            <Field label="Wedding Anniversary" value={formatDate(member.weddingAnniversaryDate)} />
            <Field label="Received By" value={humanize(member.receivedBy)} />
            <Field label="Date Received" value={formatDate(member.dateReceived)} />
            <Field label="Membership Code" value={member.membershipCode} />
            <Field label="Removed By" value={humanize(member.removedBy)} />
            <Field label="Date Removed" value={formatDate(member.dateRemoved)} />
            <Field label="Deceased Date" value={formatDate(member.deceasedDate)} />
          </div>
        </div>

        <p className="record-footer">Printed {format(new Date(), "MMM d, yyyy")}</p>
      </div>
    </>
  );
}
