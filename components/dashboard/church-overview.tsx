"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Mail, MapPin, Phone, Settings } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useChurch, type Church } from "@/lib/hooks/use-church";
import { usePermissions } from "@/lib/hooks/use-permissions";
import { ChurchMark } from "@/components/church-mark";
import { formatCurrency } from "./format";
import type { DashboardStats } from "./types";

function formatAddress(church: Church): string {
  const stateZip = [church.state, church.zip].filter(Boolean).join(" ");
  return [church.address, church.city, stateZip].filter(Boolean).join(", ");
}

/** Small monthly bars; the current month is emphasized. */
function MonthlyBars({
  label,
  data,
}: {
  label: string;
  data: Array<{ month: string; display: string; value: number }>;
}) {
  const max = Math.max(...data.map((d) => d.value));
  if (!(max > 0)) return null;

  return (
    <div
      role="img"
      aria-label={`${label}: ${data.map((d) => `${d.month} ${d.display}`).join(", ")}`}
      className="flex h-10 shrink-0 items-end gap-0.5"
    >
      {data.map((d, i) => (
        <div
          key={`${d.month}-${i}`}
          title={`${d.month}: ${d.display}`}
          className="group/bar flex h-full w-2.5 items-end"
        >
          <div
            className={`w-full rounded-t-[3px] transition-colors group-hover/bar:bg-primary ${
              i === data.length - 1 ? "bg-primary" : "bg-primary/25"
            }`}
            style={{ height: `${(d.value / max) * 100}%` }}
          />
        </div>
      ))}
    </div>
  );
}

function Stat({
  label,
  value,
  detail,
  aside,
}: {
  label: string;
  value: string;
  detail: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 bg-card p-5 md:px-6">
      <div className="min-w-0">
        <p className="text-sm font-medium text-muted-foreground">{label}</p>
        <p className="mt-1.5 text-2xl font-semibold tracking-tight">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground">{detail}</p>
      </div>
      {aside}
    </div>
  );
}

export function ChurchOverview({
  stats,
  statsError,
  shouldFetch,
}: {
  stats: DashboardStats | null;
  statsError: boolean;
  shouldFetch: boolean;
}) {
  const { church, isLoading, error } = useChurch(shouldFetch);
  const { canManageUsers } = usePermissions();
  const address = church ? formatAddress(church) : "";
  const metrics = stats?.metrics;

  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0">
      <div className="border-b px-5 py-6 md:px-6">
        {isLoading ? (
          <div className="flex items-center gap-4">
            <Skeleton className="size-14 rounded-xl" />
            <div className="space-y-2">
              <Skeleton className="h-6 w-56" />
              <Skeleton className="h-4 w-40" />
            </div>
          </div>
        ) : church ? (
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <ChurchMark
                church={church}
                className="size-14 rounded-xl"
              />
              <div className="min-w-0">
                <h2 className="text-xl md:text-2xl">{church.name}</h2>
                {church.denomination && (
                  <p className="mt-1 text-sm text-muted-foreground">
                    {church.denomination}
                  </p>
                )}
              </div>
            </div>
            {canManageUsers && (
              <Link
                href="/settings"
                className="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium text-primary transition-colors hover:bg-muted"
              >
                <Settings className="size-4" />
                Church settings
              </Link>
            )}
            {(address || church.phone || church.email) && (
              <div className="flex w-full flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
                {address && (
                  <span className="inline-flex items-center gap-2">
                    <MapPin className="size-4 shrink-0 text-gold-dark" />
                    {address}
                  </span>
                )}
                {church.phone && (
                  <a
                    href={`tel:${church.phone}`}
                    className="inline-flex items-center gap-2 hover:text-foreground"
                  >
                    <Phone className="size-4 shrink-0 text-gold-dark" />
                    {church.phone}
                  </a>
                )}
                {church.email && (
                  <a
                    href={`mailto:${church.email}`}
                    className="inline-flex min-w-0 items-center gap-2 hover:text-foreground"
                  >
                    <Mail className="size-4 shrink-0 text-gold-dark" />
                    <span className="truncate">{church.email}</span>
                  </a>
                )}
              </div>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {error
              ? "Failed to load church details. Please refresh the page."
              : "No church data available."}
          </p>
        )}
      </div>

      {statsError && !stats ? (
        <p className="p-6 text-sm text-destructive">
          Failed to load statistics. Please refresh the page.
        </p>
      ) : (
        // The 1px gaps over a border-colored background draw the dividers
        <div className="grid grid-cols-1 gap-px bg-border sm:grid-cols-2 xl:grid-cols-4">
          {!stats || !metrics ? (
            [1, 2, 3, 4].map((i) => (
              <div key={i} className="space-y-2.5 bg-card p-5 md:px-6">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-7 w-20" />
                <Skeleton className="h-3 w-32" />
              </div>
            ))
          ) : (
            <>
              <Stat
                label="Total members"
                value={metrics.totalMembers.toLocaleString()}
                detail={`${metrics.activeMembers.toLocaleString()} active, ${metrics.inactiveMembers.toLocaleString()} inactive`}
              />
              <Stat
                label="Average attendance"
                value={Math.round(metrics.averageAttendance).toLocaleString()}
                detail="Past 6 months"
                aside={
                  <MonthlyBars
                    label="Average attendance by month"
                    data={stats.trends.monthlyAttendance.map((m) => ({
                      month: m.month,
                      value: m.average,
                      display: String(Math.round(m.average)),
                    }))}
                  />
                }
              />
              <Stat
                label="Giving this month"
                value={formatCurrency(metrics.thisMonthGiving)}
                detail="Month to date"
                aside={
                  <MonthlyBars
                    label="Giving by month"
                    data={stats.trends.monthlyGiving.map((m) => ({
                      month: m.month,
                      value: m.amount,
                      display: formatCurrency(m.amount),
                    }))}
                  />
                }
              />
              <Stat
                label="Giving this year"
                value={formatCurrency(metrics.thisYearGiving)}
                detail="Year to date"
              />
            </>
          )}
        </div>
      )}
    </Card>
  );
}
