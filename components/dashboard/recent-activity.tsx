"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Cross,
  UserMinus,
  UserPlus,
  type LucideIcon,
} from "lucide-react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatCurrency, formatDate, formatServiceType } from "./format";
import type {
  RecentGivingByService,
  RecentService,
  RecentStatusChange,
} from "./types";

const CHANGE_STYLES: Record<
  RecentStatusChange["changeType"],
  { label: string; icon: LucideIcon; className: string }
> = {
  received: {
    label: "Received",
    icon: UserPlus,
    className: "bg-emerald-50 text-emerald-700",
  },
  transfer_in: {
    label: "Transferred in",
    icon: UserPlus,
    className: "bg-emerald-50 text-emerald-700",
  },
  transfer_out: {
    label: "Transferred out",
    icon: UserMinus,
    className: "bg-amber-50 text-amber-800",
  },
  removed: {
    label: "Removed",
    icon: UserMinus,
    className: "bg-amber-50 text-amber-800",
  },
  deceased: {
    label: "Deceased",
    icon: Cross,
    className: "bg-slate-100 text-slate-600",
  },
};

function SectionHeading({
  title,
  links,
}: {
  title: string;
  links: Array<{ href: string; label: string }>;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-6 pb-3 pt-5">
      <h3 className="text-base">{title}</h3>
      <div className="flex gap-4">
        {links.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="group inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
          >
            {link.label}
            <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" />
          </Link>
        ))}
      </div>
    </div>
  );
}

function Message({ error, children }: { error?: boolean; children: ReactNode }) {
  return (
    <p
      className={`px-6 pb-8 pt-4 text-center text-sm ${error ? "text-destructive" : "text-muted-foreground"}`}
    >
      {children}
    </p>
  );
}

function LoadingRows() {
  return (
    <div className="space-y-3 px-6 pb-6">
      {[1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

function GivingCell({
  giving,
  isLoading,
  error,
}: {
  giving: RecentGivingByService | undefined;
  isLoading: boolean;
  error: boolean;
}) {
  if (!giving) {
    if (isLoading) return <Skeleton className="ml-auto h-4 w-14" />;
    return (
      <span className="text-muted-foreground">
        {error ? "Unavailable" : "–"}
      </span>
    );
  }

  const [top, ...rest] = [...giving.categoryTotals].sort(
    (a, b) => b.amount - a.amount,
  );
  return (
    <div
      title={giving.categoryTotals
        .map((c) => `${c.categoryName}: ${formatCurrency(c.amount)}`)
        .join("\n")}
    >
      <span className="font-medium tabular-nums">
        {formatCurrency(giving.totalAmount)}
      </span>
      {top && (
        <p className="hidden text-xs text-muted-foreground sm:block">
          {top.categoryName} {formatCurrency(top.amount)}
          {rest.length > 0 && `, +${rest.length} more`}
        </p>
      )}
    </div>
  );
}

function ServicesTable({
  services,
  giving,
  givingError,
}: {
  services: RecentService[];
  giving: RecentGivingByService[] | undefined;
  givingError: boolean;
}) {
  const givingById = new Map(giving?.map((g) => [g.serviceId, g]));
  const maxAttendance = Math.max(...services.map((s) => s.attendeesCount), 1);

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-4 pr-1 sm:pl-6 sm:pr-3">Service</TableHead>
          <TableHead className="px-1 sm:px-3">Attendance</TableHead>
          <TableHead className="px-1 text-right sm:px-3">Communion</TableHead>
          <TableHead className="pl-1 pr-4 text-right sm:pl-3 sm:pr-6">Giving</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {services.map((service) => (
          <TableRow key={service.serviceId}>
            <TableCell className="pl-4 pr-1 sm:pl-6 sm:pr-3">
              <Link
                href={`/attendance/service/${service.serviceId}`}
                className="font-medium hover:underline"
              >
                {formatServiceType(service.serviceType)}
              </Link>
              <p className="text-xs text-muted-foreground">
                {formatDate(service.serviceDate)}
              </p>
            </TableCell>
            <TableCell className="px-1 sm:px-3">
              <div className="flex items-center gap-3">
                <span className="w-8 text-right font-medium tabular-nums">
                  {service.attendeesCount}
                </span>
                <div
                  aria-hidden
                  className="hidden h-1.5 w-20 rounded-full bg-muted sm:block"
                >
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{
                      width: `${(service.attendeesCount / maxAttendance) * 100}%`,
                    }}
                  />
                </div>
              </div>
            </TableCell>
            <TableCell className="px-1 text-right tabular-nums sm:px-3">
              {service.communionCount}
            </TableCell>
            <TableCell className="pl-1 pr-4 text-right sm:pl-3 sm:pr-6">
              <GivingCell
                giving={givingById.get(service.serviceId)}
                isLoading={!giving && !givingError}
                error={givingError}
              />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function ChangeRow({ change }: { change: RecentStatusChange }) {
  const { label, icon: Icon, className } = CHANGE_STYLES[change.changeType];
  return (
    <Link
      href={`/membership/${change.id}`}
      className="flex items-center gap-3 px-6 py-2.5 transition-colors hover:bg-muted"
    >
      <span
        className={`flex size-8 shrink-0 items-center justify-center rounded-full ${className}`}
      >
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">
          {change.firstName} {change.lastName}
        </span>
        <span className="block text-xs text-muted-foreground">{label}</span>
      </span>
      <span className="shrink-0 text-xs text-muted-foreground">
        {formatDate(change.date)}
      </span>
    </Link>
  );
}

export function RecentActivity({
  services,
  servicesError,
  giving,
  givingError,
  changes,
  changesError,
}: {
  services: RecentService[] | undefined;
  servicesError: boolean;
  giving: RecentGivingByService[] | undefined;
  givingError: boolean;
  changes: RecentStatusChange[] | undefined;
  changesError: boolean;
}) {
  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0">
      <CardHeader className="border-b py-5 [.border-b]:pb-5">
        <CardTitle>Recent activity</CardTitle>
        <CardDescription>
          Your latest services and membership changes
        </CardDescription>
      </CardHeader>

      <section>
        <SectionHeading
          title="Services"
          links={[
            { href: "/attendance", label: "Attendance" },
            { href: "/giving", label: "Giving" },
          ]}
        />
        {services ? (
          services.length > 0 ? (
            <ServicesTable
              services={services}
              giving={giving}
              givingError={givingError}
            />
          ) : (
            <Message>No services recorded yet</Message>
          )
        ) : servicesError ? (
          <Message error>
            Failed to load services. Please refresh the page.
          </Message>
        ) : (
          <LoadingRows />
        )}
      </section>

      <section className="border-t">
        <SectionHeading
          title="Membership changes"
          links={[{ href: "/membership", label: "Members" }]}
        />
        {changes ? (
          changes.length > 0 ? (
            <ul className="pb-3">
              {changes.map((change) => (
                <li key={`${change.id}-${change.changeType}-${change.date}`}>
                  <ChangeRow change={change} />
                </li>
              ))}
            </ul>
          ) : (
            <Message>No membership changes in the past 90 days</Message>
          )
        ) : changesError ? (
          <Message error>
            Failed to load membership changes. Please refresh the page.
          </Message>
        ) : (
          <LoadingRows />
        )}
      </section>
    </Card>
  );
}
