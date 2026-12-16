"use client";

import { useEffect, useState } from "react";
import useSWR from "swr";
import { useSearchParams, useRouter } from "next/navigation";
import Link from "next/link";
import { CalendarCheck, DollarSign, Home, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isSetupComplete } from "@/lib/setup-helpers";
import { authClient } from "@/lib/auth-client";
import { usePermissions } from "@/lib/hooks/use-permissions";
import { ChurchOverview } from "@/components/dashboard/church-overview";
import { UpcomingEvents } from "@/components/dashboard/upcoming-events";
import { RecentActivity } from "@/components/dashboard/recent-activity";
import { formatCurrency } from "@/components/dashboard/format";
import type {
  DashboardStats,
  RecentGivingByService,
  RecentService,
  RecentStatusChange,
  UpcomingEvent,
} from "@/components/dashboard/types";

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

interface Church {
  subscriptionStatus: "active" | "past_due" | "canceled" | "unpaid";
  pastDueSince?: string | null;
  stripeSubscriptionId: string | null;
}

interface AttendanceMonthlyTrend {
  month: string;
  attendance: number;
  communion: number;
  serviceCount: number;
}

interface GivingMonthlyTrend {
  month: string;
  totalAmount: number;
  recordCount: number;
}

type TrendsDateRange = "6months" | "ytd" | "3months" | "custom";

export default function Dashboard() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { data: session } = authClient.useSession();
  const firstName = session?.user?.name?.trim().split(" ")[0];
  const { canEditAttendance, canEditGiving, canEditMembers } = usePermissions();
  const checkoutSuccess = searchParams.get("checkout");
  const [isVerifyingSubscription, setIsVerifyingSubscription] = useState(
    checkoutSuccess === "success",
  );
  const [verificationMessage, setVerificationMessage] = useState(
    "Processing your subscription...",
  );

  // Trends date range state
  const [trendsDateRange, setTrendsDateRange] =
    useState<TrendsDateRange>("6months");
  const [trendsCustomStart, setTrendsCustomStart] = useState("");
  const [trendsCustomEnd, setTrendsCustomEnd] = useState("");

  // Dashboard data via SWR (cached, revalidates on focus)
  const dashboardFetcher = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error("Failed to fetch");
    return res.json();
  };

  const shouldFetchDashboard = !isVerifyingSubscription;
  const { data: statsData, error: statsError } = useSWR<DashboardStats>(
    shouldFetchDashboard ? "/api/dashboard/stats" : null,
    dashboardFetcher,
  );
  const { data: changesData, error: changesError } = useSWR<{ changes?: RecentStatusChange[] }>(
    shouldFetchDashboard ? "/api/dashboard/recent-status-changes" : null,
    dashboardFetcher,
  );
  const { data: servicesData, error: servicesError } = useSWR<{ services?: RecentService[] }>(
    shouldFetchDashboard ? "/api/dashboard/recent-services" : null,
    dashboardFetcher,
  );
  const { data: givingByServiceData, error: givingByServiceError } = useSWR<{
    services?: RecentGivingByService[];
  }>(
    shouldFetchDashboard ? "/api/dashboard/recent-giving-by-service" : null,
    dashboardFetcher,
  );
  const { data: upcomingEventsData, error: upcomingEventsError } = useSWR<{
    events?: UpcomingEvent[];
  }>(
    shouldFetchDashboard ? "/api/dashboard/upcoming-member-events" : null,
    dashboardFetcher,
  );

  // Compute trends date range
  const getTrendsDateRange = (): { startDate: string; endDate: string } => {
    const today = new Date();
    const todayStr = today.toISOString().split("T")[0];
    const currentYear = today.getFullYear();
    const yearStart = `${currentYear}-01-01`;

    switch (trendsDateRange) {
      case "ytd":
        return { startDate: yearStart, endDate: todayStr };
      case "3months": {
        const threeMonthsAgo = new Date(today);
        threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
        return {
          startDate: threeMonthsAgo.toISOString().split("T")[0],
          endDate: todayStr,
        };
      }
      case "custom":
        return {
          startDate: trendsCustomStart || yearStart,
          endDate: trendsCustomEnd || todayStr,
        };
      case "6months":
      default: {
        const sixMonthsAgo = new Date(today);
        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
        return {
          startDate: sixMonthsAgo.toISOString().split("T")[0],
          endDate: todayStr,
        };
      }
    }
  };

  const { startDate: trendsStartDate, endDate: trendsEndDate } =
    getTrendsDateRange();

  const attendanceKey =
    trendsStartDate && trendsEndDate
      ? `/api/reports/attendance?startDate=${trendsStartDate}&endDate=${trendsEndDate}`
      : null;
  const givingKey =
    trendsStartDate && trendsEndDate
      ? `/api/reports/giving-analytics?startDate=${trendsStartDate}&endDate=${trendsEndDate}`
      : null;

  const { data: attendanceData } = useSWR<{
    monthlyTrend: AttendanceMonthlyTrend[];
  }>(shouldFetchDashboard ? attendanceKey : null, dashboardFetcher);
  const { data: givingData } = useSWR<{
    monthlyTrend: GivingMonthlyTrend[];
  }>(shouldFetchDashboard ? givingKey : null, dashboardFetcher);

  const attendanceTrend = attendanceData?.monthlyTrend ?? [];
  const givingTrend = givingData?.monthlyTrend ?? [];

  // Handle checkout success - poll for subscription update
  useEffect(() => {
    if (checkoutSuccess !== "success") {
      return;
    }

    let pollCount = 0;
    const maxPolls = 20;
    const pollInterval = 1000;

    const checkSubscription = async () => {
      try {
        const response = await fetch("/api/church");
        if (!response.ok) {
          throw new Error("Failed to fetch church data");
        }

        const data = await response.json();
        const churchResponse: Church = data.church;

        if (isSetupComplete(churchResponse)) {
          setVerificationMessage("Subscription activated successfully!");

          setTimeout(() => {
            router.replace("/dashboard");
            setIsVerifyingSubscription(false);
          }, 1500);
          return;
        }

        pollCount++;
        if (pollCount >= maxPolls) {
          setVerificationMessage(
            "Subscription is being processed. Please refresh the page in a moment.",
          );
          setIsVerifyingSubscription(false);
          setTimeout(() => {
            router.replace("/dashboard");
          }, 5000);
          return;
        }

        setTimeout(checkSubscription, pollInterval);
      } catch (error) {
        console.error("Error checking subscription:", error);
        setVerificationMessage(
          "Error verifying subscription. Please refresh the page.",
        );
        setIsVerifyingSubscription(false);
        setTimeout(() => {
          router.replace("/dashboard");
        }, 3000);
      }
    };

    const initialDelay = setTimeout(() => {
      checkSubscription();
    }, 500);

    return () => {
      clearTimeout(initialDelay);
    };
  }, [checkoutSuccess, router]);

  // Show verification screen while checking subscription
  if (isVerifyingSubscription) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Card className="w-full max-w-md">
          <CardContent className="p-8 text-center">
            <div className="flex flex-col items-center gap-4">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
              <div>
                <h2 className="text-xl font-semibold mb-2">
                  Completing Your Subscription
                </h2>
                <p className="text-muted-foreground">{verificationMessage}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Trends summary calculations
  const totalServices = attendanceTrend.reduce(
    (sum, m) => sum + m.serviceCount,
    0,
  );
  const totalAttended = attendanceTrend.reduce(
    (sum, m) => sum + m.attendance * m.serviceCount,
    0,
  );
  const totalCommunion = attendanceTrend.reduce(
    (sum, m) => sum + m.communion * m.serviceCount,
    0,
  );
  const avgAttendancePerService =
    totalServices > 0 ? totalAttended / totalServices : 0;
  const communionPct =
    totalAttended > 0 ? (totalCommunion / totalAttended) * 100 : 0;
  const totalGiving = givingTrend.reduce((sum, m) => sum + m.totalAmount, 0);
  const givingMonthCount = givingTrend.length;
  const avgGivingPerMonth =
    givingMonthCount > 0 ? totalGiving / givingMonthCount : 0;

  return (
    <div className="min-w-0 space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold">Dashboard</h1>
          <p className="text-muted-foreground mt-2 text-sm md:text-base">
            {getGreeting()}
            {firstName ? `, ${firstName}` : ""}. It&apos;s{" "}
            {new Date().toLocaleDateString("en-US", {
              weekday: "long",
              month: "long",
              day: "numeric",
            })}
            .
          </p>
        </div>
        {/* ?new=1 opens the create dialog on the destination page */}
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap">
          {canEditAttendance && (
            <Button asChild>
              <Link href="/attendance?new=1">
                <CalendarCheck />
                Record attendance
              </Link>
            </Button>
          )}
          {canEditGiving && (
            <Button asChild variant="outline">
              <Link href="/giving?new=1">
                <DollarSign />
                Enter giving
              </Link>
            </Button>
          )}
          {canEditMembers && (
            <Button asChild variant="outline">
              <Link href="/membership?new=1">
                <Home />
                Add household
              </Link>
            </Button>
          )}
        </div>
      </div>

      <ChurchOverview
        stats={statsData ?? null}
        statsError={!!statsError}
        shouldFetch={shouldFetchDashboard}
      />

      <div className="grid min-w-0 grid-cols-1 gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,3fr)]">
        <RecentActivity
          services={servicesData && (servicesData.services ?? [])}
          servicesError={!!servicesError}
          giving={givingByServiceData && (givingByServiceData.services ?? [])}
          givingError={!!givingByServiceError}
          changes={changesData && (changesData.changes ?? [])}
          changesError={!!changesError}
        />
        <UpcomingEvents
          events={upcomingEventsData && (upcomingEventsData.events ?? [])}
          error={!!upcomingEventsError}
        />
      </div>

      {/* Trends Section */}
      <Card className="min-w-0 overflow-hidden">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <CardTitle>Trends</CardTitle>
            <CardDescription className="mt-2">
              Summary for the selected period
            </CardDescription>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <Select
              value={trendsDateRange}
              onValueChange={(v) => setTrendsDateRange(v as TrendsDateRange)}
            >
              <SelectTrigger className="w-full sm:w-[180px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="6months">Past 6 months</SelectItem>
                <SelectItem value="ytd">Year-to-date</SelectItem>
                <SelectItem value="3months">Past 3 months</SelectItem>
                <SelectItem value="custom">Custom range</SelectItem>
              </SelectContent>
            </Select>
            {trendsDateRange === "custom" && (
              <div className="flex gap-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="trends-start" className="text-xs">
                    Start
                  </Label>
                  <Input
                    id="trends-start"
                    type="date"
                    value={trendsCustomStart}
                    onChange={(e) => setTrendsCustomStart(e.target.value)}
                    className="h-9"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="trends-end" className="text-xs">
                    End
                  </Label>
                  <Input
                    id="trends-end"
                    type="date"
                    value={trendsCustomEnd}
                    onChange={(e) => setTrendsCustomEnd(e.target.value)}
                    className="h-9"
                  />
                </div>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {attendanceKey && givingKey ? (
            attendanceData === undefined || givingData === undefined ? (
              <div className="flex justify-center py-8">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : attendanceTrend.length === 0 && givingTrend.length === 0 ? (
              <p className="text-center text-muted-foreground py-6">
                No trend data for this period
              </p>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="rounded-lg bg-muted p-4">
                    <p className="text-sm font-medium text-muted-foreground">
                      Attendance
                    </p>
                    <p className="text-2xl font-semibold tracking-tight mt-1">
                      {avgAttendancePerService.toFixed(1)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      avg per service
                      {totalServices > 0 && ` (${totalServices} services)`}
                    </p>
                  </div>
                  <div className="rounded-lg bg-muted p-4">
                    <p className="text-sm font-medium text-muted-foreground">
                      Giving
                    </p>
                    <p className="text-2xl font-semibold tracking-tight mt-1">
                      {formatCurrency(totalGiving)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      total
                      {givingMonthCount > 0 &&
                        ` (avg ${formatCurrency(avgGivingPerMonth)}/mo)`}
                    </p>
                  </div>
                  <div className="rounded-lg bg-muted p-4">
                    <p className="text-sm font-medium text-muted-foreground">
                      Communion
                    </p>
                    <p className="text-2xl font-semibold tracking-tight mt-1">
                      {communionPct.toFixed(1)}%
                    </p>
                    <p className="text-xs text-muted-foreground">
                      of attendees
                    </p>
                  </div>
                </div>
                <div className="pt-2">
                  <Link
                    href="/analytics"
                    className="text-sm text-primary hover:underline"
                  >
                    View full analytics
                  </Link>
                </div>
              </>
            )
          ) : (
            <p className="text-center text-muted-foreground py-6">
              Select a date range to view trends
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
