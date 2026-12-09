"use client";

import { useRef } from "react";
import { format } from "date-fns";
import { PrinterIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { printElement } from "@/lib/print-html";

export interface MemberInactivityReport {
  asOf: string;
  participation: string[];
  attendanceRecordedSince: string | null;
  membersChecked: number;
  groups: Array<{
    key: string;
    label: string;
    members: Array<{
      id: string;
      name: string;
      household: string | null;
      phone: string | null;
      participation: string;
      lastAttended: string | null;
    }>;
  }>;
}

// Dates come as YYYY-MM-DD: parse as a local date so they don't shift a day
const formatDate = (value: string) => {
  const [year, month, day] = value.slice(0, 10).split("-").map((part) => parseInt(part, 10));
  if (!year || !month || !day) return value;
  return format(new Date(year, month - 1, day), "MMM d, yyyy");
};

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

const cell = "border px-2 py-1 text-xs md:text-sm";

export function MemberInactivityReportView({
  open,
  onOpenChange,
  data,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: MemberInactivityReport | null;
}) {
  const printRef = useRef<HTMLDivElement>(null);
  const title = "Members Not Attending";
  const totalListed = data?.groups.reduce((sum, group) => sum + group.members.length, 0) ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[95vw] sm:max-w-[95vw] lg:max-w-5xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {data
              ? `As of ${formatDate(data.asOf)} · ${data.participation.map(capitalize).join(", ")} members · ${totalListed} of ${data.membersChecked} listed`
              : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            className="cursor-pointer"
            disabled={!data}
            onClick={() => printElement(printRef.current, title)}
          >
            <PrinterIcon className="mr-2 h-4 w-4" />
            Print
          </Button>
        </div>

        <div className="overflow-auto flex-1 min-h-0">
          {data && (
            <div ref={printRef} className="space-y-4">
              <p className="print-subtitle text-sm text-muted-foreground">
                As of {formatDate(data.asOf)}. {data.participation.map(capitalize).join(", ")} members.{" "}
                {data.attendanceRecordedSince
                  ? `Attendance has been recorded in the app since ${formatDate(data.attendanceRecordedSince)}; absences before then aren't known.`
                  : "No attendance has been recorded in the app yet."}
              </p>

              {data.groups.map((group) => (
                <section key={group.key}>
                  <h3 className="font-semibold text-sm md:text-base mb-1">
                    {group.label} ({group.members.length})
                  </h3>
                  {group.members.length === 0 ? (
                    <p className="text-sm text-muted-foreground mb-2">None</p>
                  ) : (
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="bg-muted">
                          <th className={cell}>Name</th>
                          <th className={cell}>Household</th>
                          <th className={cell}>Phone</th>
                          <th className={cell}>Status</th>
                          <th className={cell}>Last Attended</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.members.map((member) => (
                          <tr key={member.id}>
                            <td className={cell}>{member.name}</td>
                            <td className={cell}>{member.household ?? "—"}</td>
                            <td className={`${cell} whitespace-nowrap`}>{member.phone ?? "—"}</td>
                            <td className={cell}>{capitalize(member.participation)}</td>
                            <td className={`${cell} whitespace-nowrap`}>
                              {member.lastAttended ? formatDate(member.lastAttended) : "Never recorded"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </section>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
