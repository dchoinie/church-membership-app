"use client";

import { Fragment, useRef } from "react";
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

export interface DetailedGivingReport {
  detail: "detailed";
  includeNames: boolean;
  categories: string[];
  groups: Array<{
    serviceId: string | null;
    displayName: string;
    rows: Array<{
      dateGiven: string;
      envelopeNumber: number | null;
      name: string | null;
      categoryTotals: Record<string, string>;
      total: string;
    }>;
    subtotals: Record<string, string>;
    total: string;
  }>;
  totals: Record<string, string>;
}

export interface TotalsGivingReport {
  services: Array<{
    serviceId: string | null;
    displayName: string;
    categoryTotals: Record<string, string>;
    total: string;
  }>;
  totals: Record<string, string>;
}

export type GivingReportData = DetailedGivingReport | TotalsGivingReport;

function isDetailed(data: GivingReportData): data is DetailedGivingReport {
  return (data as DetailedGivingReport).detail === "detailed";
}

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const formatCurrency = (amount: string | undefined) => currency.format(parseFloat(amount || "0"));

// Dates come as YYYY-MM-DD: parse as a local date so they don't shift a day
const formatDate = (dateString: string) => {
  const [year, month, day] = dateString.split("-").map((part) => parseInt(part, 10));
  if (!year || !month || !day) return dateString;
  return format(new Date(year, month - 1, day), "MMM d, yyyy");
};

const cell = "border px-2 py-1 text-xs md:text-sm";
const numCell = `${cell} num text-right tabular-nums whitespace-nowrap`;

interface GivingReportViewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data: GivingReportData | null;
  subtitle: string;
}

export function GivingReportView({ open, onOpenChange, data, subtitle }: GivingReportViewProps) {
  const printRef = useRef<HTMLDivElement>(null);

  const title = data && isDetailed(data) ? "Giving Report (Detailed)" : "Giving Report (Totals)";

  // Categories come from the detailed report, or from the totals' keys for the totals report
  const categories = !data
    ? []
    : isDetailed(data)
      ? data.categories
      : Object.keys(data.totals).filter((key) => key !== "total");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[95vw] sm:max-w-[95vw] lg:max-w-6xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{subtitle}</DialogDescription>
        </DialogHeader>

        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            className="cursor-pointer"
            onClick={() => printElement(printRef.current, title)}
            disabled={!data}
          >
            <PrinterIcon className="mr-2 h-4 w-4" />
            Print
          </Button>
        </div>

        <div className="overflow-auto flex-1 min-h-0">
          <div ref={printRef}>
            <p className="print-subtitle text-sm text-muted-foreground mb-3 hidden print:block">{subtitle}</p>
            {!data ? null : isDetailed(data) ? (
              data.groups.length === 0 ? (
                <p className="text-center text-muted-foreground py-8">No giving recorded in this date range.</p>
              ) : (
                <table className="w-full border-collapse">
                  <thead>
                    <tr className="bg-muted">
                      <th className={cell}>Date</th>
                      <th className={cell}>Env #</th>
                      {data.includeNames && <th className={cell}>Name</th>}
                      {categories.map((category) => (
                        <th key={category} className={numCell}>
                          {category}
                        </th>
                      ))}
                      <th className={numCell}>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.groups.map((group) => (
                      <Fragment key={group.serviceId ?? "other"}>
                        <tr className="group-header bg-muted/40">
                          <td className={`${cell} font-semibold`} colSpan={categories.length + (data.includeNames ? 4 : 3)}>
                            {group.displayName}
                          </td>
                        </tr>
                        {group.rows.map((row, index) => (
                          <tr key={index}>
                            <td className={`${cell} whitespace-nowrap`}>{formatDate(row.dateGiven)}</td>
                            <td className={cell}>{row.envelopeNumber ?? "—"}</td>
                            {data.includeNames && <td className={cell}>{row.name}</td>}
                            {categories.map((category) => (
                              <td key={category} className={numCell}>
                                {row.categoryTotals[category] && parseFloat(row.categoryTotals[category]) !== 0
                                  ? formatCurrency(row.categoryTotals[category])
                                  : "—"}
                              </td>
                            ))}
                            <td className={`${numCell} font-medium`}>{formatCurrency(row.total)}</td>
                          </tr>
                        ))}
                        <tr className="subtotal bg-muted/60 font-semibold">
                          <td className={cell} colSpan={data.includeNames ? 3 : 2}>
                            Subtotal ({group.rows.length} {group.rows.length === 1 ? "gift" : "gifts"})
                          </td>
                          {categories.map((category) => (
                            <td key={category} className={numCell}>
                              {formatCurrency(group.subtotals[category])}
                            </td>
                          ))}
                          <td className={numCell}>{formatCurrency(group.total)}</td>
                        </tr>
                      </Fragment>
                    ))}
                    <tr className="grand-total bg-muted font-bold">
                      <td className={cell} colSpan={data.includeNames ? 3 : 2}>
                        Totals
                      </td>
                      {categories.map((category) => (
                        <td key={category} className={numCell}>
                          {formatCurrency(data.totals[category])}
                        </td>
                      ))}
                      <td className={numCell}>{formatCurrency(data.totals.total)}</td>
                    </tr>
                  </tbody>
                </table>
              )
            ) : data.services.length === 0 ? (
              <p className="text-center text-muted-foreground py-8">No services or giving in this date range.</p>
            ) : (
              <table className="w-full border-collapse">
                <thead>
                  <tr className="bg-muted">
                    <th className={cell}>Service</th>
                    {categories.map((category) => (
                      <th key={category} className={numCell}>
                        {category}
                      </th>
                    ))}
                    <th className={numCell}>Total</th>
                  </tr>
                </thead>
                <tbody>
                  {data.services.map((service, index) => (
                    <tr key={service.serviceId ?? `other-${index}`}>
                      <td className={cell}>{service.displayName}</td>
                      {categories.map((category) => (
                        <td key={category} className={numCell}>
                          {formatCurrency(service.categoryTotals[category])}
                        </td>
                      ))}
                      <td className={`${numCell} font-medium`}>{formatCurrency(service.total)}</td>
                    </tr>
                  ))}
                  <tr className="grand-total bg-muted font-bold">
                    <td className={cell}>Totals</td>
                    {categories.map((category) => (
                      <td key={category} className={numCell}>
                        {formatCurrency(data.totals[category])}
                      </td>
                    ))}
                    <td className={numCell}>{formatCurrency(data.totals.total)}</td>
                  </tr>
                </tbody>
              </table>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
