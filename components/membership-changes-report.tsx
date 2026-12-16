"use client";

import { useRef, useState } from "react";
import { format, subMonths } from "date-fns";
import { DownloadIcon, EyeIcon, FileTextIcon, Loader2, PrinterIcon } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDate } from "@/components/dashboard/format";
import { printElement } from "@/lib/print-html";

interface MembershipChangesData {
  startDate: string;
  endDate: string;
  groups: Array<{
    key: string;
    label: string;
    type: "gain" | "loss";
    changes: Array<{
      id: string;
      name: string;
      household: string | null;
      date: string;
      detail: string;
    }>;
  }>;
}

const TITLE = "Membership Changes";
const cell = "border px-2 py-1 text-left text-xs md:text-sm";

/** Start and end dates for a preset, as YYYY-MM-DD in the user's timezone. */
function getPresetRange(preset: string): { startDate: string; endDate: string } {
  const today = new Date();
  const year = today.getFullYear();
  const endDate = format(today, "yyyy-MM-dd");
  switch (preset) {
    case "last-year":
      return { startDate: `${year - 1}-01-01`, endDate: `${year - 1}-12-31` };
    case "3-months":
      return { startDate: format(subMonths(today, 3), "yyyy-MM-dd"), endDate };
    case "6-months":
      return { startDate: format(subMonths(today, 6), "yyyy-MM-dd"), endDate };
    default:
      return { startDate: `${year}-01-01`, endDate };
  }
}

function ReportView({
  data,
  onClose,
}: {
  data: MembershipChangesData | null;
  onClose: () => void;
}) {
  const printRef = useRef<HTMLDivElement>(null);
  const count = (type: "gain" | "loss") =>
    data?.groups
      .filter((group) => group.type === type)
      .reduce((sum, group) => sum + group.changes.length, 0) ?? 0;
  const gains = count("gain");
  const losses = count("loss");
  const net = gains - losses;
  const range = data ? `${formatDate(data.startDate)} – ${formatDate(data.endDate)}` : "";

  return (
    <Dialog open={data !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-[95vw] sm:max-w-[95vw] lg:max-w-4xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{TITLE}</DialogTitle>
          <DialogDescription>{range}</DialogDescription>
        </DialogHeader>

        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            className="cursor-pointer"
            onClick={() => printElement(printRef.current, TITLE)}
          >
            <PrinterIcon />
            Print
          </Button>
        </div>

        <div className="overflow-auto flex-1 min-h-0">
          {data && (
            <div ref={printRef} className="space-y-4">
              <p className="print-subtitle text-sm text-muted-foreground">
                {range}. {gains} gained, {losses} lost, net change{" "}
                {net > 0 ? `+${net}` : net}. Changes without a recorded date aren&apos;t
                included.
              </p>

              {data.groups.map((group) => (
                <section key={group.key}>
                  <h3 className="font-semibold text-sm md:text-base mb-1">
                    {group.label} ({group.changes.length})
                  </h3>
                  {group.changes.length === 0 ? (
                    <p className="text-sm text-muted-foreground mb-2">None</p>
                  ) : (
                    <table className="w-full border-collapse">
                      <thead>
                        <tr className="bg-muted">
                          <th className={cell}>Date</th>
                          <th className={cell}>Name</th>
                          <th className={cell}>Household</th>
                          <th className={cell}>
                            {group.type === "gain" ? "Received By" : "Reason"}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.changes.map((change) => (
                          <tr key={change.id}>
                            <td className={`${cell} whitespace-nowrap`}>
                              {formatDate(change.date)}
                            </td>
                            <td className={cell}>{change.name}</td>
                            <td className={cell}>{change.household ?? "—"}</td>
                            <td className={cell}>{change.detail}</td>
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

/** Reports page card: members received, transferred, removed or deceased in a date range. */
export function MembershipChangesReport({ canViewReports }: { canViewReports: boolean }) {
  const [preset, setPreset] = useState("year-to-date");
  const [custom, setCustom] = useState({ startDate: "", endDate: "" });
  const [loading, setLoading] = useState<"view" | "csv" | null>(null);
  const [data, setData] = useState<MembershipChangesData | null>(null);

  const handlePresetChange = (value: string) => {
    // Start a custom range from the dates that were just selected
    if (value === "custom") setCustom(getPresetRange(preset));
    setPreset(value);
  };

  const run = async (mode: "view" | "csv") => {
    const { startDate, endDate } = preset === "custom" ? custom : getPresetRange(preset);
    if (!startDate || !endDate) {
      toast.error("Please select a start and end date");
      return;
    }
    if (startDate > endDate) {
      toast.error("Start date must be before or equal to end date");
      return;
    }

    setLoading(mode);
    try {
      const params = new URLSearchParams({
        startDate,
        endDate,
        format: mode === "csv" ? "csv" : "json",
      });
      const response = await fetch(`/api/reports/membership-changes?${params}`);
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || "Failed to generate report");
      }
      if (mode === "view") {
        setData(await response.json());
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `membership-changes-${startDate}-to-${endDate}.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Error generating membership changes report:", error);
      toast.error(error instanceof Error ? error.message : "Failed to generate report");
    } finally {
      setLoading(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-lg md:text-xl">
          <FileTextIcon className="h-4 w-4 md:h-5 md:w-5" />
          {TITLE}
        </CardTitle>
        <CardDescription className="text-xs md:text-sm">
          New members, transfers in and out, removals and deaths during a time period
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="membership-changes-range">Date Range</Label>
          <Select value={preset} onValueChange={handlePresetChange}>
            <SelectTrigger id="membership-changes-range">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="year-to-date">Year-to-Date</SelectItem>
              <SelectItem value="last-year">Last Full Year</SelectItem>
              <SelectItem value="3-months">Last 3 Months</SelectItem>
              <SelectItem value="6-months">Last 6 Months</SelectItem>
              <SelectItem value="custom">Custom Date Range</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {preset === "custom" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="membership-changes-start">Start Date</Label>
              <Input
                id="membership-changes-start"
                type="date"
                value={custom.startDate}
                onChange={(e) =>
                  setCustom((prev) => ({ ...prev, startDate: e.target.value }))
                }
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="membership-changes-end">End Date</Label>
              <Input
                id="membership-changes-end"
                type="date"
                value={custom.endDate}
                onChange={(e) =>
                  setCustom((prev) => ({ ...prev, endDate: e.target.value }))
                }
              />
            </div>
          </div>
        )}

        {canViewReports && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              className="cursor-pointer"
              disabled={loading !== null}
              onClick={() => run("view")}
            >
              {loading === "view" ? <Loader2 className="animate-spin" /> : <EyeIcon />}
              View / Print
            </Button>
            <Button
              type="button"
              className="cursor-pointer"
              disabled={loading !== null}
              onClick={() => run("csv")}
            >
              {loading === "csv" ? <Loader2 className="animate-spin" /> : <DownloadIcon />}
              Download CSV
            </Button>
          </div>
        )}
      </CardContent>

      <ReportView data={data} onClose={() => setData(null)} />
    </Card>
  );
}
