"use client";

import { useRef } from "react";
import { format } from "date-fns";
import { PrinterIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useChurch } from "@/lib/hooks/use-church";
import { useHousehold } from "@/lib/hooks/use-household";
import type { Member } from "@/lib/hooks/use-member";
import { isFormerMember, isGuest } from "@/lib/guests";
import { printElement } from "@/lib/print-html";

// Dates come as YYYY-MM-DD: parse as a local date so they don't shift a day; printed as 12/29/1953
const formatDate = (value: string | null | undefined) => {
  if (!value) return "";
  const [year, month, day] = value.slice(0, 10).split("-").map((part) => parseInt(part, 10));
  if (!year || !month || !day) return value;
  return format(new Date(year, month - 1, day), "M/d/yyyy");
};

// "head_of_house" -> "Head Of House"
const humanize = (value: string | null | undefined) =>
  value ? value.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "";

const SEQUENCE_LABELS: Record<string, string> = { head_of_house: "Head", spouse: "Spouse", child: "Child" };
const SEX_LABELS: Record<string, string> = { male: "M", female: "F", other: "Other" };
const ROLE_ORDER: Record<string, number> = { head_of_house: 0, spouse: 1, child: 2 };

// Laid out like a classic church "Person Record": right-aligned labels in two columns
const PRINT_CSS = `
  body { font-size: 12px; }
  h1 { display: none; }
  .pr-header { display: grid; grid-template-columns: 1fr auto 1fr; align-items: start; margin-bottom: 18px; }
  .pr-header .pr-center { text-align: center; }
  .pr-header .pr-title { font-weight: 700; font-size: 14px; }
  .pr-name-row { display: grid; grid-template-columns: 1fr 1fr; margin-bottom: 14px; }
  .pr-name { font-size: 15px; font-weight: 700; }
  .pr-columns { display: grid; grid-template-columns: 1fr 1fr; column-gap: 24px; }
  .pr-field { display: grid; grid-template-columns: 150px 1fr; column-gap: 6px; line-height: 1.7; }
  .pr-label { text-align: right; }
  .pr-value { border-bottom: 1px dotted #bbb; min-height: 1.4em; }
  .pr-value.filled { border-bottom-color: transparent; }
  .pr-rule { border: 0; border-top: 1px solid #000; margin: 14px 0; }
  .pr-section-title { font-weight: 700; text-align: center; border-bottom: 1px solid #000; margin-bottom: 4px; }
  .pr-address { display: grid; grid-template-columns: 1fr 1fr; column-gap: 24px; }
  .pr-footer { font-size: 10px; color: #666; margin-top: 18px; }
`;

function Field({ label, value }: { label: string; value: string | number | null | undefined }) {
  const filled = value !== null && value !== undefined && value !== "";
  return (
    <div className="pr-field">
      <span className="pr-label">{label}:</span>
      {/* A dotted line under blanks leaves room to write a correction */}
      <span className={filled ? "pr-value filled" : "pr-value"}>{filled ? value : ""}</span>
    </div>
  );
}

/**
 * "Print Record" button for a member's page: a one-page Person Record of everything held
 * about the member and their household, laid out like the records churches are used to,
 * so it can be checked against their old system and corrected by hand.
 */
export function MemberRecordPrint({ member }: { member: Member }) {
  const printRef = useRef<HTMLDivElement>(null);
  const { church } = useChurch();
  const { household, members: householdMembers } = useHousehold(member.householdId ?? null);

  const membershipCode = member.membershipCode;
  const memberAnswer = isGuest({ membershipCode })
    ? "No (guest)"
    : isFormerMember({ membershipCode })
      ? "No (former member)"
      : "Yes";

  const nameLine = `${member.lastName}, ${[member.firstName, member.middleName].filter(Boolean).join(" ")}${member.suffix ? ` ${member.suffix}` : ""}`;

  // Spouse and children come from the household's roles
  const others = householdMembers.filter((m) => m.id !== member.id);
  const spouse =
    member.sequence === "head_of_house"
      ? others.find((m) => m.sequence === "spouse")
      : member.sequence === "spouse"
        ? others.find((m) => m.sequence === "head_of_house")
        : undefined;
  const isParent = member.sequence === "head_of_house" || member.sequence === "spouse";
  const childCount = isParent ? others.filter((m) => m.sequence === "child").length : null;

  const cityLine = household
    ? `${[household.city, household.state].filter(Boolean).join(", ")}${household.zip ? `  ${household.zip}` : ""}`.trim()
    : "";

  const sortedOthers = [...others].sort(
    (a, b) =>
      (ROLE_ORDER[a.sequence ?? ""] ?? 3) - (ROLE_ORDER[b.sequence ?? ""] ?? 3) ||
      (a.dateOfBirth ?? "9999").localeCompare(b.dateOfBirth ?? "9999"),
  );

  const now = new Date();

  return (
    <>
      <Button
        variant="outline"
        className="cursor-pointer"
        onClick={() => printElement(printRef.current, `Person Record: ${member.lastName}, ${member.firstName}`, PRINT_CSS)}
      >
        <PrinterIcon className="mr-2 h-4 w-4" />
        Print Record
      </Button>

      {/* Printed content only; not shown on the page */}
      <div ref={printRef} className="hidden">
        <div className="pr-header">
          <div>
            {format(now, "M/d/yyyy")}&nbsp;&nbsp;&nbsp;{format(now, "h:mma").toLowerCase()}
          </div>
          <div className="pr-center">
            <div className="pr-title">Person Record</div>
            <div>{church?.name?.toUpperCase()}</div>
          </div>
          <div />
        </div>

        <div className="pr-name-row">
          <div>
            <Field label="Name" value={nameLine} />
            <Field label="Household" value={household?.name} />
          </div>
          <div>
            <Field label="Member?" value={memberAnswer} />
          </div>
        </div>

        <div className="pr-columns">
          <div>
            <Field label="Title" value={member.title} />
            <Field label="Preferred Name" value={member.preferredName} />
            <Field label="Sex" value={member.sex ? (SEX_LABELS[member.sex] ?? humanize(member.sex)) : ""} />
            <Field label="Birth Date" value={formatDate(member.dateOfBirth)} />
            <Field label="Married Date" value={formatDate(member.weddingAnniversaryDate)} />
            <Field label="Maiden/Birth Name" value={member.maidenName} />
            <Field label="Spouse's Name" value={spouse ? `${spouse.firstName} ${spouse.lastName}` : ""} />
            <Field label="Sequence" value={member.sequence ? (SEQUENCE_LABELS[member.sequence] ?? humanize(member.sequence)) : ""} />
            <Field label="Children" value={childCount} />
          </div>
          <div>
            <Field label="Participation" value={humanize(member.participation)} />
            <Field label="Received by" value={humanize(member.receivedBy)} />
            <Field label="Date Received" value={formatDate(member.dateReceived)} />
            <Field label="Removed by" value={humanize(member.removedBy)} />
            <Field label="Date Removed" value={formatDate(member.dateRemoved)} />
            <Field label="Deceased Date" value={formatDate(member.deceasedDate)} />
            <Field label="Envelope #" value={member.envelopeNumber} />
            <Field label="Membership Code" value={membershipCode} />
            <Field label="Baptized?" value={member.baptismDate ? "Yes" : ""} />
            <Field label="Baptism Date" value={formatDate(member.baptismDate)} />
            <Field label="Confirmed?" value={member.confirmationDate ? "Yes" : ""} />
            <Field label="Confirmed Date" value={formatDate(member.confirmationDate)} />
          </div>
        </div>

        <hr className="pr-rule" />

        <div className="pr-address">
          <div>
            <div className="pr-section-title">Primary Address</div>
            <div>{household?.address1 || " "}</div>
            {household?.address2 && <div>{household.address2}</div>}
            <div>{cityLine || " "}</div>
            <Field label="Phone" value={member.phoneHome} />
          </div>
          <div>
            <div className="pr-section-title">Personal Contact</div>
            <Field label="Cell Phone" value={member.phoneCell1} />
            <Field label="Cell Phone 2" value={member.phoneCell2} />
            <Field label="Personal Email" value={member.email1} />
            <Field label="Email 2" value={member.email2} />
          </div>
        </div>

        <hr className="pr-rule" />

        <div className="pr-section-title">Household Members</div>
        {sortedOthers.length === 0 ? (
          <p>No other members in this household.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Sequence</th>
                <th>Birth Date</th>
                <th>Participation</th>
              </tr>
            </thead>
            <tbody>
              {sortedOthers.map((m) => (
                <tr key={m.id}>
                  <td>
                    {m.lastName}, {m.firstName}
                  </td>
                  <td>{m.sequence ? (SEQUENCE_LABELS[m.sequence] ?? humanize(m.sequence)) : ""}</td>
                  <td>{formatDate(m.dateOfBirth)}</td>
                  <td>{humanize(m.participation)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        <p className="pr-footer">Please write any corrections on this page.</p>
      </div>
    </>
  );
}
