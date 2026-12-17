"use client";

import { useState, useEffect } from "react";
import useSWR from "swr";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { PageHeader } from "@/components/page-header";
import { DownloadIcon, EyeIcon, FileTextIcon, Loader2 } from "lucide-react";
import { usePermissions } from "@/lib/hooks/use-permissions";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { 
  FileText, 
  Send, 
  Download, 
  CheckCircle2,
  AlertTriangle,
  Eye,
  Settings,
  Trash2
} from "lucide-react";
import { toast } from "sonner";
import { apiFetch } from "@/lib/api-client";
import { GivingReportView, type GivingReportData } from "@/components/giving-report-view";
import { EnvelopeDirectoryView } from "@/components/envelope-directory";
import {
  MemberInactivityReportView,
  type MemberInactivityReport,
} from "@/components/member-inactivity-report-view";
import { MembershipChangesReport } from "@/components/membership-changes-report";

interface Household {
  id: string;
  name: string | null;
  type: string | null;
  envelopeNumber: number | null;
  memberCount: number;
}

interface GivingReportFormData {
  dateRange: string;
  startDate: string;
  endDate: string;
  // "totals": one row per service. "detailed": one row per gift, for checking against the counters' sheets.
  reportType: "totals" | "detailed";
  includeNames: boolean;
}

interface MembershipReportFormData {
  participationStatuses: string[];
}

interface CongressionalStatisticsFormData {
  dateRange: string;
  startDate: string;
  endDate: string;
}

interface AttendanceReportFormData {
  dateRange: string;
  startDate: string;
  endDate: string;
}

const PARTICIPATION_STATUSES = [
  { value: "active", label: "Active" },
  { value: "deceased", label: "Deceased" },
  { value: "homebound", label: "Homebound" },
  { value: "military", label: "Military" },
  { value: "inactive", label: "Inactive" },
  { value: "school", label: "School" },
];

const ALL_STATUS_VALUES = PARTICIPATION_STATUSES.map(s => s.value);

interface Statement {
  id: string;
  householdId: string;
  householdName: string;
  year: number;
  totalAmount: number;
  statementNumber?: string | null;
  generatedAt: string;
  sentAt?: string | null;
  emailStatus?: string | null;
  emailError?: string | null;
  sentTo?: string | null;
}

export default function ReportsPage() {
  const router = useRouter();
  const { canViewReports, canViewGivingDetails } = usePermissions();

  const reportsHouseholdsFetcher = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error("Failed to fetch");
    const data = await res.json();
    return data.households ?? [];
  };
  const { data: households = [], isLoading: loadingHouseholds } = useSWR<Household[]>(
    "/api/reports/households",
    reportsHouseholdsFetcher
  );
  const [generatingGivingReport, setGeneratingGivingReport] = useState(false);
  const [viewingGivingReport, setViewingGivingReport] = useState(false);
  const [givingReportView, setGivingReportView] = useState<{ data: GivingReportData; subtitle: string } | null>(null);
  const [envelopeDirectorySort, setEnvelopeDirectorySort] = useState<"name" | "envelope">("name");
  const [envelopeDirectoryIncludeMissing, setEnvelopeDirectoryIncludeMissing] = useState(false);
  const [envelopeDirectoryOpen, setEnvelopeDirectoryOpen] = useState(false);
  const [downloadingEnvelopeDirectory, setDownloadingEnvelopeDirectory] = useState(false);
  const [inactivityStatuses, setInactivityStatuses] = useState<string[]>(["active"]);
  const [inactivityAsOf, setInactivityAsOf] = useState("");
  const [inactivityReport, setInactivityReport] = useState<MemberInactivityReport | null>(null);
  const [loadingInactivityReport, setLoadingInactivityReport] = useState<"view" | "csv" | null>(null);
  const [generatingMembershipReport, setGeneratingMembershipReport] = useState(false);
  const [generatingCongressionalReport, setGeneratingCongressionalReport] = useState(false);
  const [generatingAttendanceReport, setGeneratingAttendanceReport] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  
  // Giving statements state
  const [year, setYear] = useState(new Date().getFullYear());
  const [isGenerating, setIsGenerating] = useState(false);
  const [sendingStatementId, setSendingStatementId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "sent" | "unsent" | "undelivered">("all");
  const [showMissingTaxDialog, setShowMissingTaxDialog] = useState(false);
  const [missingTaxFields, setMissingTaxFields] = useState<string[]>([]);
  const [pendingGeneration, setPendingGeneration] = useState<{ preview: boolean; householdId?: string } | null>(null);
  const [deletingStatementId, setDeletingStatementId] = useState<string | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [statementToDelete, setStatementToDelete] = useState<{ id: string; householdName: string } | null>(null);
  const [selectedHouseholdForGeneration, setSelectedHouseholdForGeneration] = useState<string>("");
  // A previewed statement, shown in a dialog (a new tab opened after the PDF is made would be
  // blocked as a popup)
  const [statementPreview, setStatementPreview] = useState<{ url: string; householdName: string } | null>(null);

  const givingForm = useForm<GivingReportFormData>({
    defaultValues: {
      dateRange: "year-to-date",
      startDate: "",
      endDate: "",
      reportType: "totals",
      includeNames: false,
    },
  });

  const membershipForm = useForm<MembershipReportFormData>({
    defaultValues: {
      participationStatuses: ALL_STATUS_VALUES, // Default to "all" (all statuses selected)
    },
  });

  const attendanceForm = useForm<AttendanceReportFormData>({
    defaultValues: {
      dateRange: "year-to-date",
      startDate: "",
      endDate: "",
    },
  });

  // Calculate default date range for congressional statistics (last full year)
  const getLastFullYear = () => {
    const today = new Date();
    const currentYear = today.getFullYear();
    const currentMonth = today.getMonth(); // 0-indexed (0 = January)
    
    // If it's January, use previous year. Otherwise use current year minus 1.
    const reportYear = currentMonth === 0 ? currentYear - 1 : currentYear - 1;
    return {
      startDate: `${reportYear}-01-01`,
      endDate: `${reportYear}-12-31`,
    };
  };

  const congressionalForm = useForm<CongressionalStatisticsFormData>({
    defaultValues: {
      dateRange: "last-full-year",
      startDate: getLastFullYear().startDate,
      endDate: getLastFullYear().endDate,
    },
  });

  const selectedDateRange = givingForm.watch("dateRange");
  const selectedGivingReportType = givingForm.watch("reportType");
  const selectedCongressionalDateRange = congressionalForm.watch("dateRange");
  const selectedAttendanceDateRange = attendanceForm.watch("dateRange");

  // Generate list of years (current year and past 10 years)
  const currentYear = new Date().getFullYear();
  const years = Array.from({ length: 11 }, (_, i) => currentYear - i);

  const statementsFetcher = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error("Failed to load statements");
    const data = await res.json();
    return data.statements ?? [];
  };
  const { data: statements = [], isLoading: isLoadingStatements, mutate: mutateStatements } = useSWR<Statement[]>(
    `/api/giving-statements?year=${year}`,
    statementsFetcher
  );

  const generateStatements = async (previewOnly: boolean = false, skipValidation: boolean = false, householdId?: string) => {
    setIsGenerating(true);
    try {
      const body: Record<string, unknown> = { year, preview: previewOnly, skipValidation };
      if (householdId) {
        body.householdId = householdId;
      }
      const response = await apiFetch("/api/giving-statements/generate", {
        method: "POST",
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.details || error.error || "Failed to generate statements");
      }

      // Check content type to determine if it's JSON or PDF blob
      const contentType = response.headers.get("content-type");
      
      if (contentType?.includes("application/pdf")) {
        // Preview of one household's statement
        const blob = await response.blob();
        const householdName =
          households.find((h) => h.id === householdId)?.name || "Household";
        setStatementPreview({ url: URL.createObjectURL(blob), householdName });
        setIsGenerating(false);
        return;
      }

      // Parse as JSON for other responses
      const data = await response.json();

      // Check if confirmation is required for missing tax info
      if (data.requiresConfirmation && !skipValidation) {
        setMissingTaxFields(data.missing || []);
        setPendingGeneration({ preview: previewOnly, householdId });
        setShowMissingTaxDialog(true);
        setIsGenerating(false);
        return;
      }

      if (previewOnly) {
        // A PDF comes back only when there's a statement to show; otherwise say why there isn't
        const skipped: number = data.errors?.length ?? 0;
        if (householdId) {
          const householdName =
            households.find((h) => h.id === householdId)?.name || "this household";
          const reason: string = data.errors?.[0]?.error ?? "";
          toast.warning(
            reason.startsWith("No giving")
              ? `No giving found for ${householdName} in ${year}, so there's no statement to preview.`
              : `Couldn't preview the statement for ${householdName}${reason ? `: ${reason}` : "."}`
          );
        } else if (data.generated > 0) {
          toast.success(
            `${data.generated} statement(s) ready to generate for ${year}` +
              (skipped > 0 ? `. ${skipped} household(s) have no giving that year and will be skipped.` : ".")
          );
        } else {
          toast.warning(`No households have giving in ${year}, so there are no statements to generate.`);
        }
      } else {
        if (data.generated > 0) {
          toast.success(`Generated ${data.generated} statement(s)`);
        }
        if (data.errors && data.errors.length > 0) {
          toast.warning(data.generated === 0 
            ? "No statement generated. The household may have no giving records for this year."
            : `${data.errors.length} statement(s) had errors`);
        }
        mutateStatements();
      }
    } catch (error) {
      console.error("Error generating statements:", error);
      toast.error(error instanceof Error ? error.message : "Failed to generate statements");
    } finally {
      setIsGenerating(false);
    }
  };

  const handleContinueWithoutTaxInfo = () => {
    setShowMissingTaxDialog(false);
    if (pendingGeneration) {
      generateStatements(pendingGeneration.preview, true, pendingGeneration.householdId);
      setPendingGeneration(null);
    }
  };

  const handleGoToSettings = () => {
    setShowMissingTaxDialog(false);
    setPendingGeneration(null);
    router.push("/settings");
  };

  const sendStatement = async (statement: Statement) => {
    setSendingStatementId(statement.id);
    try {
      const response = await apiFetch("/api/giving-statements/send", {
        method: "POST",
        body: JSON.stringify({ statementId: statement.id }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "Failed to send statement");
      }

      toast.success(`Statement for ${statement.householdName} sent to ${data.email}`);
    } catch (error) {
      console.error("Error sending statement:", error);
      toast.error(error instanceof Error ? error.message : "Failed to send statement");
    } finally {
      setSendingStatementId(null);
      mutateStatements();
    }
  };

  const downloadStatement = async (statementId: string, householdName: string, statementNumber?: string | null) => {
    try {
      const response = await fetch(`/api/giving-statements/${statementId}/download`);
      if (!response.ok) {
        throw new Error("Failed to download statement");
      }

      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `giving-statement-${year}-${statementNumber || householdName}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Error downloading statement:", error);
      toast.error("Failed to download statement");
    }
  };

  const handleDeleteClick = (statementId: string, householdName: string) => {
    setStatementToDelete({ id: statementId, householdName });
    setShowDeleteDialog(true);
  };

  const handleDeleteConfirm = async () => {
    if (!statementToDelete) return;

    setDeletingStatementId(statementToDelete.id);
    try {
      const response = await apiFetch(`/api/giving-statements/${statementToDelete.id}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to delete statement");
      }

      toast.success("Statement deleted successfully");
      setShowDeleteDialog(false);
      setStatementToDelete(null);
      mutateStatements();
    } catch (error) {
      console.error("Error deleting statement:", error);
      toast.error(error instanceof Error ? error.message : "Failed to delete statement");
    } finally {
      setDeletingStatementId(null);
    }
  };

  const filteredStatements = statements.filter((s) => {
    const undelivered = s.emailStatus === "bounced" || s.emailStatus === "failed";
    if (filter === "sent") return s.sentAt && !undelivered;
    if (filter === "unsent") return !s.sentAt;
    if (filter === "undelivered") return undelivered;
    return true;
  });

  // Calculate date ranges based on selection
  useEffect(() => {
    const today = new Date();
    const currentYear = today.getFullYear();
    let startDate = "";
    let endDate = today.toISOString().split("T")[0];

    switch (selectedDateRange) {
      case "year-to-date":
        startDate = `${currentYear}-01-01`;
        break;
      case "full-year":
        startDate = `${currentYear}-01-01`;
        endDate = `${currentYear}-12-31`;
        break;
      case "3-months": {
        const threeMonthsAgo = new Date(today);
        threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
        startDate = threeMonthsAgo.toISOString().split("T")[0];
        break;
      }
      case "6-months": {
        const sixMonthsAgo = new Date(today);
        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
        startDate = sixMonthsAgo.toISOString().split("T")[0];
        break;
      }
      case "custom":
        // Don't auto-fill for custom
        return;
      default:
        startDate = `${currentYear}-01-01`;
    }

    if (selectedDateRange !== "custom") {
      givingForm.setValue("startDate", startDate);
      givingForm.setValue("endDate", endDate);
    }
  }, [selectedDateRange, givingForm]);

  // Calculate date ranges for congressional statistics report
  useEffect(() => {
    let startDate = "";
    let endDate = "";

    switch (selectedCongressionalDateRange) {
      case "last-full-year": {
        const lastFullYear = getLastFullYear();
        startDate = lastFullYear.startDate;
        endDate = lastFullYear.endDate;
        break;
      }
      case "custom":
        // Don't auto-fill for custom
        return;
      default: {
        const lastFullYear = getLastFullYear();
        startDate = lastFullYear.startDate;
        endDate = lastFullYear.endDate;
      }
    }

    if (selectedCongressionalDateRange !== "custom") {
      congressionalForm.setValue("startDate", startDate);
      congressionalForm.setValue("endDate", endDate);
    }
  }, [selectedCongressionalDateRange, congressionalForm]);

  // Calculate date ranges for attendance report
  useEffect(() => {
    const today = new Date();
    const currentYear = today.getFullYear();
    let startDate = "";
    let endDate = today.toISOString().split("T")[0];

    switch (selectedAttendanceDateRange) {
      case "year-to-date":
        startDate = `${currentYear}-01-01`;
        break;
      case "full-year":
        startDate = `${currentYear}-01-01`;
        endDate = `${currentYear}-12-31`;
        break;
      case "3-months": {
        const threeMonthsAgo = new Date(today);
        threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);
        startDate = threeMonthsAgo.toISOString().split("T")[0];
        break;
      }
      case "6-months": {
        const sixMonthsAgo = new Date(today);
        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
        startDate = sixMonthsAgo.toISOString().split("T")[0];
        break;
      }
      case "custom":
        // Don't auto-fill for custom
        return;
      default:
        startDate = `${currentYear}-01-01`;
    }

    if (selectedAttendanceDateRange !== "custom") {
      attendanceForm.setValue("startDate", startDate);
      attendanceForm.setValue("endDate", endDate);
    }
  }, [selectedAttendanceDateRange, attendanceForm]);

  // Helper function to download CSV
  const downloadCsv = async (url: string, filename: string) => {
    try {
      const response = await fetch(url);
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || "Failed to generate report");
      }

      const blob = await response.blob();
      const downloadUrl = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = downloadUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(downloadUrl);
    } catch (error) {
      throw error;
    }
  };

  // Build the giving report query from the form, validating the date range
  const buildGivingReportParams = (data: GivingReportFormData, responseFormat: "csv" | "json") => {
    const startDate = data.startDate || givingForm.getValues("startDate");
    const endDate = data.endDate || givingForm.getValues("endDate");

    if (!startDate || !endDate) {
      throw new Error("Please select a date range");
    }

    if (new Date(startDate) > new Date(endDate)) {
      throw new Error("Start date must be before or equal to end date");
    }

    const params = new URLSearchParams({
      startDate,
      endDate,
      format: responseFormat,
      detail: data.reportType,
    });
    if (data.reportType === "detailed" && data.includeNames && canViewGivingDetails) {
      params.set("includeNames", "true");
    }
    return { params, startDate, endDate };
  };

  const onViewGivingReport = async () => {
    setError(null);
    setSuccess(null);
    setViewingGivingReport(true);

    try {
      const data = givingForm.getValues();
      const { params, startDate, endDate } = buildGivingReportParams(data, "json");
      const response = await fetch(`/api/reports/giving?${params.toString()}`);
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || "Failed to generate report");
      }
      const reportData = (await response.json()) as GivingReportData;
      const formatLocal = (date: string) => {
        const [y, m, d] = date.split("-").map((part) => parseInt(part, 10));
        return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
      };
      setGivingReportView({
        data: reportData,
        subtitle: `${formatLocal(startDate)} – ${formatLocal(endDate)}`,
      });
    } catch (error) {
      console.error("Error viewing giving report:", error);
      setError(error instanceof Error ? error.message : "Failed to generate giving report");
    } finally {
      setViewingGivingReport(false);
    }
  };

  const runInactivityReport = async (mode: "view" | "csv") => {
    setError(null);
    setSuccess(null);
    setLoadingInactivityReport(mode);

    try {
      if (inactivityStatuses.length === 0) {
        throw new Error("Please select at least one participation status");
      }
      const params = new URLSearchParams({
        participation: inactivityStatuses.join(","),
        format: mode === "csv" ? "csv" : "json",
      });
      if (inactivityAsOf) params.set("asOf", inactivityAsOf);
      const url = `/api/reports/member-inactivity?${params.toString()}`;

      if (mode === "csv") {
        await downloadCsv(url, `members-not-attending-${inactivityAsOf || new Date().toISOString().split("T")[0]}.csv`);
        setSuccess("Members not attending report downloaded successfully!");
      } else {
        const response = await fetch(url);
        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.error || "Failed to generate report");
        }
        setInactivityReport((await response.json()) as MemberInactivityReport);
      }
    } catch (error) {
      console.error("Error generating members not attending report:", error);
      setError(error instanceof Error ? error.message : "Failed to generate report");
    } finally {
      setLoadingInactivityReport(null);
    }
  };

  const onDownloadEnvelopeDirectory = async () => {
    setError(null);
    setSuccess(null);
    setDownloadingEnvelopeDirectory(true);

    try {
      const params = new URLSearchParams({
        format: "csv",
        sort: envelopeDirectorySort,
        includeMissing: envelopeDirectoryIncludeMissing ? "true" : "false",
      });
      await downloadCsv(
        `/api/reports/envelope-directory?${params.toString()}`,
        `envelope-directory-${new Date().toISOString().split("T")[0]}.csv`,
      );
      setSuccess("Envelope directory downloaded successfully!");
    } catch (error) {
      console.error("Error downloading envelope directory:", error);
      setError(error instanceof Error ? error.message : "Failed to download envelope directory");
    } finally {
      setDownloadingEnvelopeDirectory(false);
    }
  };

  const onGivingReportSubmit = async (data: GivingReportFormData) => {
    setError(null);
    setSuccess(null);
    setGeneratingGivingReport(true);

    try {
      const { params } = buildGivingReportParams(data, "csv");

      const url = `/api/reports/giving?${params.toString()}`;
      const filename = data.reportType === "detailed"
        ? `giving-report-detailed-${new Date().toISOString().split("T")[0]}.csv`
        : `giving-report-by-service-${new Date().toISOString().split("T")[0]}.csv`;

      await downloadCsv(url, filename);
      setSuccess("Giving report generated successfully!");
    } catch (error) {
      console.error("Error generating giving report:", error);
      setError(error instanceof Error ? error.message : "Failed to generate giving report");
    } finally {
      setGeneratingGivingReport(false);
    }
  };

  const onMembershipReportSubmit = async (data: MembershipReportFormData) => {
    setError(null);
    setSuccess(null);
    setGeneratingMembershipReport(true);

    try {
      // Validate that at least one status is selected
      if (!data.participationStatuses || data.participationStatuses.length === 0) {
        throw new Error("Please select at least one participation status");
      }

      const params = new URLSearchParams({
        type: "member",
        format: "csv",
      });

      // If all statuses are selected, don't send participation param (API defaults to all)
      // Otherwise, send the selected statuses
      if (data.participationStatuses.length < ALL_STATUS_VALUES.length) {
        params.append("participation", data.participationStatuses.join(","));
      }

      const url = `/api/reports/membership?${params.toString()}`;
      const filename = `membership-report-${new Date().toISOString().split("T")[0]}.csv`;

      await downloadCsv(url, filename);
      setSuccess("Membership report generated successfully!");
    } catch (error) {
      console.error("Error generating membership report:", error);
      setError(error instanceof Error ? error.message : "Failed to generate membership report");
    } finally {
      setGeneratingMembershipReport(false);
    }
  };

  const onAttendanceReportSubmit = async (data: AttendanceReportFormData) => {
    setError(null);
    setSuccess(null);
    setGeneratingAttendanceReport(true);

    try {
      const startDate = data.startDate || attendanceForm.getValues("startDate");
      const endDate = data.endDate || attendanceForm.getValues("endDate");

      if (!startDate || !endDate) {
        throw new Error("Please select a date range");
      }

      if (new Date(startDate) > new Date(endDate)) {
        throw new Error("Start date must be before or equal to end date");
      }

      const params = new URLSearchParams({
        startDate,
        endDate,
        format: "csv",
      });

      const url = `/api/reports/attendance-report?${params.toString()}`;
      const filename = `attendance-report-${new Date().toISOString().split("T")[0]}.csv`;

      await downloadCsv(url, filename);
      setSuccess("Attendance report generated successfully!");
    } catch (error) {
      console.error("Error generating attendance report:", error);
      setError(error instanceof Error ? error.message : "Failed to generate attendance report");
    } finally {
      setGeneratingAttendanceReport(false);
    }
  };

  const onCongressionalStatisticsSubmit = async (data: CongressionalStatisticsFormData) => {
    setError(null);
    setSuccess(null);
    setGeneratingCongressionalReport(true);

    try {
      const startDate = data.startDate || congressionalForm.getValues("startDate");
      const endDate = data.endDate || congressionalForm.getValues("endDate");

      if (!startDate || !endDate) {
        throw new Error("Please select a date range");
      }

      if (new Date(startDate) > new Date(endDate)) {
        throw new Error("Start date must be before or equal to end date");
      }

      const params = new URLSearchParams({
        startDate,
        endDate,
      });

      const url = `/api/reports/congressional-statistics?${params.toString()}`;
      const filename = `congressional-statistics-report-${startDate}-to-${endDate}.csv`;

      await downloadCsv(url, filename);
      setSuccess("Congressional Statistics report generated successfully!");
    } catch (error) {
      console.error("Error generating congressional statistics report:", error);
      setError(error instanceof Error ? error.message : "Failed to generate congressional statistics report");
    } finally {
      setGeneratingCongressionalReport(false);
    }
  };

  return (
    <div className="space-y-4 md:space-y-6">
      <PageHeader
        icon={FileTextIcon}
        title="Reports"
        description="Generate giving and membership reports, and individual tax statements."
      />

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {success && (
        <Alert>
          <AlertDescription>{success}</AlertDescription>
        </Alert>
      )}

      <Tabs defaultValue="general" className="w-full">
        <TabsList>
          <TabsTrigger value="general">General Church Reports</TabsTrigger>
          <TabsTrigger value="tax-statements">Individual Tax Statements</TabsTrigger>
        </TabsList>

        <TabsContent value="general" className="mt-6">
          {/* Reports Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
        {/* Giving Reports Section */}
        <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg md:text-xl">
            <FileTextIcon className="h-4 w-4 md:h-5 md:w-5" />
            Giving Reports
          </CardTitle>
          <CardDescription className="text-xs md:text-sm">
            Giving by category for the selected time period: totals per service, or every gift by envelope number to check against the counters&apos; sheets
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...givingForm}>
            <form onSubmit={givingForm.handleSubmit(onGivingReportSubmit)} className="space-y-4">
              <FormField
                control={givingForm.control}
                name="dateRange"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Date Range</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Select date range" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="year-to-date">Year-to-Date</SelectItem>
                        <SelectItem value="full-year">Full Year (Current Year)</SelectItem>
                        <SelectItem value="3-months">Last 3 Months</SelectItem>
                        <SelectItem value="6-months">Last 6 Months</SelectItem>
                        <SelectItem value="custom">Custom Date Range</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {selectedDateRange === "custom" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <FormField
                    control={givingForm.control}
                    name="startDate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Start Date</FormLabel>
                        <FormControl>
                          <Input type="date" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={givingForm.control}
                    name="endDate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>End Date</FormLabel>
                        <FormControl>
                          <Input type="date" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              )}

              <FormField
                control={givingForm.control}
                name="reportType"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Report Type</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Select report type" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="totals">Totals only (one line per service)</SelectItem>
                        <SelectItem value="detailed">Detailed (every gift by envelope #)</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {selectedGivingReportType === "detailed" && canViewGivingDetails && (
                <FormField
                  control={givingForm.control}
                  name="includeNames"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-center gap-2 space-y-0">
                      <FormControl>
                        <Checkbox
                          checked={field.value}
                          onCheckedChange={(checked) => field.onChange(checked === true)}
                        />
                      </FormControl>
                      <FormLabel className="font-normal cursor-pointer">
                        Include donor names (helps spot a wrong envelope number)
                      </FormLabel>
                    </FormItem>
                  )}
                />
              )}

              {canViewReports && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={viewingGivingReport || generatingGivingReport}
                    className="cursor-pointer"
                    onClick={onViewGivingReport}
                  >
                    {viewingGivingReport ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Loading...
                      </>
                    ) : (
                      <>
                        <EyeIcon className="mr-2 h-4 w-4" />
                        View on Screen
                      </>
                    )}
                  </Button>
                  <Button type="submit" disabled={generatingGivingReport || viewingGivingReport} className="cursor-pointer">
                    {generatingGivingReport ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Generating...
                      </>
                    ) : (
                      <>
                        <DownloadIcon className="mr-2 h-4 w-4" />
                        Download CSV
                      </>
                    )}
                  </Button>
                </div>
              )}
            </form>
          </Form>
        </CardContent>
      </Card>

        {/* Envelope Directory Section */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg md:text-xl">
              <FileTextIcon className="h-4 w-4 md:h-5 md:w-5" />
              Envelope Directory
            </CardTitle>
            <CardDescription className="text-xs md:text-sm">
              All members alphabetically with their envelope numbers, for looking up a giver when the number is missing or they didn&apos;t use their envelope
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Sort By</Label>
              <Select
                value={envelopeDirectorySort}
                onValueChange={(value) => setEnvelopeDirectorySort(value as "name" | "envelope")}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="name">Last name (A–Z)</SelectItem>
                  <SelectItem value="envelope">Envelope number</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="envelope-include-missing"
                checked={envelopeDirectoryIncludeMissing}
                onCheckedChange={(checked) => setEnvelopeDirectoryIncludeMissing(checked === true)}
              />
              <Label htmlFor="envelope-include-missing" className="font-normal cursor-pointer">
                Include members without an envelope number
              </Label>
            </div>
            {canViewReports && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="cursor-pointer"
                  onClick={() => setEnvelopeDirectoryOpen(true)}
                >
                  <EyeIcon className="mr-2 h-4 w-4" />
                  View / Print
                </Button>
                <Button
                  type="button"
                  className="cursor-pointer"
                  disabled={downloadingEnvelopeDirectory}
                  onClick={onDownloadEnvelopeDirectory}
                >
                  {downloadingEnvelopeDirectory ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Generating...
                    </>
                  ) : (
                    <>
                      <DownloadIcon className="mr-2 h-4 w-4" />
                      Download CSV
                    </>
                  )}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Membership Reports Section */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg md:text-xl">
              <FileTextIcon className="h-4 w-4 md:h-5 md:w-5" />
              Membership Reports
            </CardTitle>
            <CardDescription>
              Generate reports of all members grouped by household, filtered by participation status
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...membershipForm}>
              <form onSubmit={membershipForm.handleSubmit(onMembershipReportSubmit)} className="space-y-4">
                <FormField
                  name="participationStatuses"
                  render={() => {
                    const selectedStatuses = membershipForm.watch("participationStatuses") || [];
                    const allSelected = selectedStatuses.length === ALL_STATUS_VALUES.length;
                    
                    return (
                      <FormItem>
                        <div className="mb-4">
                          <FormLabel>Participation Status</FormLabel>
                        </div>
                        {/* "All" option */}
                        <FormField
                          control={membershipForm.control}
                          name="participationStatuses"
                          render={({ field }) => {
                            return (
                              <FormItem className="flex flex-row items-start space-x-3 space-y-0 mb-2 pb-2 border-b">
                                <FormControl>
                                  <Checkbox
                                    checked={allSelected}
                                    onCheckedChange={(checked) => {
                                      field.onChange(checked ? [...ALL_STATUS_VALUES] : []);
                                    }}
                                  />
                                </FormControl>
                              <FormLabel className="font-semibold">
                                All
                              </FormLabel>
                              </FormItem>
                            );
                          }}
                        />
                        {/* Individual status options */}
                        {PARTICIPATION_STATUSES.map((status) => (
                          <FormField
                            key={status.value}
                            control={membershipForm.control}
                            name="participationStatuses"
                            render={({ field }) => {
                              return (
                                <FormItem
                                  key={status.value}
                                  className="flex flex-row items-start space-x-3 space-y-0"
                                >
                                  <FormControl>
                                    <Checkbox
                                      checked={field.value?.includes(status.value)}
                                      onCheckedChange={(checked) => {
                                        if (checked) {
                                          const newValue = [...(field.value || []), status.value];
                                          field.onChange(newValue);
                                        } else {
                                          field.onChange(
                                            field.value?.filter(
                                              (value) => value !== status.value
                                            ) || []
                                          );
                                        }
                                      }}
                                    />
                                  </FormControl>
                                  <FormLabel className="font-normal">
                                    {status.label}
                                  </FormLabel>
                                </FormItem>
                              );
                            }}
                          />
                        ))}
                        <FormMessage />
                      </FormItem>
                    );
                  }}
                />

                <Button type="submit" disabled={generatingMembershipReport} className="cursor-pointer">
                  {generatingMembershipReport ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Generating...
                    </>
                  ) : (
                    <>
                      <DownloadIcon className="mr-2 h-4 w-4" />
                      Generate Membership Report
                    </>
                  )}
                </Button>
              </form>
            </Form>
          </CardContent>
        </Card>

        <MembershipChangesReport canViewReports={canViewReports} />

        {/* Attendance Report Section */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg md:text-xl">
              <FileTextIcon className="h-4 w-4 md:h-5 md:w-5" />
              Attendance Reports
            </CardTitle>
            <CardDescription className="text-xs md:text-sm">
              Generate reports of service attendance including members, guests, and communion counts
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...attendanceForm}>
              <form onSubmit={attendanceForm.handleSubmit(onAttendanceReportSubmit)} className="space-y-4">
                <FormField
                  control={attendanceForm.control}
                  name="dateRange"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Date Range</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select date range" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="year-to-date">Year-to-Date</SelectItem>
                          <SelectItem value="full-year">Full Year (Current Year)</SelectItem>
                          <SelectItem value="3-months">Last 3 Months</SelectItem>
                          <SelectItem value="6-months">Last 6 Months</SelectItem>
                          <SelectItem value="custom">Custom Date Range</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                {selectedAttendanceDateRange === "custom" && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <FormField
                      control={attendanceForm.control}
                      name="startDate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Start Date</FormLabel>
                          <FormControl>
                            <Input type="date" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={attendanceForm.control}
                      name="endDate"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>End Date</FormLabel>
                          <FormControl>
                            <Input type="date" {...field} />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                )}

                {canViewReports && (
                  <Button type="submit" disabled={generatingAttendanceReport} className="cursor-pointer">
                    {generatingAttendanceReport ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Generating...
                      </>
                    ) : (
                      <>
                        <DownloadIcon className="mr-2 h-4 w-4" />
                        Generate Attendance Report
                      </>
                    )}
                  </Button>
                )}
              </form>
            </Form>
          </CardContent>
        </Card>

        {/* Members Not Attending Section */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-lg md:text-xl">
              <FileTextIcon className="h-4 w-4 md:h-5 md:w-5" />
              Members Not Attending
            </CardTitle>
            <CardDescription className="text-xs md:text-sm">
              Members who haven&apos;t attended in 6 months, 1 year, 2 years or 5 years, for the elders
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Include Members Who Are</Label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PARTICIPATION_STATUSES.filter((status) => status.value !== "deceased").map((status) => (
                  <div key={status.value} className="flex items-center gap-2">
                    <Checkbox
                      id={`inactivity-${status.value}`}
                      checked={inactivityStatuses.includes(status.value)}
                      onCheckedChange={(checked) =>
                        setInactivityStatuses((prev) =>
                          checked === true
                            ? [...prev, status.value]
                            : prev.filter((value) => value !== status.value),
                        )
                      }
                    />
                    <Label htmlFor={`inactivity-${status.value}`} className="font-normal cursor-pointer">
                      {status.label}
                    </Label>
                  </div>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="inactivity-as-of">As Of (optional)</Label>
              <Input
                id="inactivity-as-of"
                type="date"
                value={inactivityAsOf}
                onChange={(e) => setInactivityAsOf(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">Leave blank for today, or pick the end of the quarter.</p>
            </div>
            {canViewReports && (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="cursor-pointer"
                  disabled={loadingInactivityReport !== null}
                  onClick={() => runInactivityReport("view")}
                >
                  {loadingInactivityReport === "view" ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <EyeIcon className="mr-2 h-4 w-4" />
                  )}
                  View / Print
                </Button>
                <Button
                  type="button"
                  className="cursor-pointer"
                  disabled={loadingInactivityReport !== null}
                  onClick={() => runInactivityReport("csv")}
                >
                  {loadingInactivityReport === "csv" ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <DownloadIcon className="mr-2 h-4 w-4" />
                  )}
                  Download CSV
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Congressional Statistics Report Section */}
        <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <FileTextIcon className="h-5 w-5" />
            Congressional Statistics Report
          </CardTitle>
          <CardDescription>
            Generate a comprehensive statistics report including membership, baptisms, confirmations, losses, and attendance metrics
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...congressionalForm}>
            <form onSubmit={congressionalForm.handleSubmit(onCongressionalStatisticsSubmit)} className="space-y-4">
              <FormField
                control={congressionalForm.control}
                name="dateRange"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Date Range</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder="Select date range" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="last-full-year">Last Full Year</SelectItem>
                        <SelectItem value="custom">Custom Date Range</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {selectedCongressionalDateRange === "custom" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <FormField
                    control={congressionalForm.control}
                    name="startDate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Start Date</FormLabel>
                        <FormControl>
                          <Input type="date" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={congressionalForm.control}
                    name="endDate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>End Date</FormLabel>
                        <FormControl>
                          <Input type="date" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              )}

              {canViewReports && (
                <Button type="submit" disabled={generatingCongressionalReport} className="cursor-pointer">
                  {generatingCongressionalReport ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Generating...
                    </>
                  ) : (
                    <>
                      <DownloadIcon className="mr-2 h-4 w-4" />
                      Generate Congressional Statistics Report
                    </>
                  )}
                </Button>
              )}
            </form>
          </Form>
        </CardContent>
      </Card>
          </div>
        </TabsContent>

        <TabsContent value="tax-statements" className="mt-6">
          <div className="space-y-6">
            {/* Generation Card */}
            <Card>
              <CardHeader>
                <CardTitle>Generate Statements</CardTitle>
                <CardDescription>
                  Create giving statements for all households with contributions
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex items-end gap-4">
                  <div className="space-y-2 flex-1 max-w-xs">
                    <Label htmlFor="year">Tax Year</Label>
                    <Select
                      value={year.toString()}
                      onValueChange={(value) => setYear(parseInt(value))}
                    >
                      <SelectTrigger id="year">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {years.map((y) => (
                          <SelectItem key={y} value={y.toString()}>
                            {y}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      onClick={() => generateStatements(true)}
                      variant="outline"
                      disabled={isGenerating}
                    >
                      {isGenerating ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <Eye className="mr-2 h-4 w-4" />
                      )}
                      Preview
                    </Button>
                    <Button
                      onClick={() => generateStatements(false)}
                      disabled={isGenerating}
                    >
                      {isGenerating ? (
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      ) : (
                        <FileText className="mr-2 h-4 w-4" />
                      )}
                      Generate All
                    </Button>
                  </div>
                </div>

                <div className="relative my-6">
                  <div className="absolute inset-0 flex items-center">
                    <span className="w-full border-t" />
                  </div>
                  <div className="relative flex justify-center text-xs uppercase">
                    <span className="bg-card px-2 text-muted-foreground">Or</span>
                  </div>
                </div>

                <div className="space-y-4">
                  <Label>Generate for Individual Household</Label>
                  <div className="flex flex-wrap items-end gap-4">
                    <div className="space-y-2 flex-1 min-w-[200px] max-w-xs">
                      <Select
                        value={selectedHouseholdForGeneration}
                        onValueChange={setSelectedHouseholdForGeneration}
                        disabled={loadingHouseholds}
                      >
                        <SelectTrigger>
                          <SelectValue placeholder={loadingHouseholds ? "Loading households..." : "Select a household..."} />
                        </SelectTrigger>
                        <SelectContent>
                          {households.map((h) => (
                            <SelectItem key={h.id} value={h.id}>
                              {h.name || "Unnamed Household"}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        onClick={() => selectedHouseholdForGeneration && generateStatements(true, false, selectedHouseholdForGeneration)}
                        variant="outline"
                        disabled={isGenerating || !selectedHouseholdForGeneration || loadingHouseholds}
                      >
                        {isGenerating ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <Eye className="mr-2 h-4 w-4" />
                        )}
                        Preview
                      </Button>
                      <Button
                        onClick={() => selectedHouseholdForGeneration && generateStatements(false, false, selectedHouseholdForGeneration)}
                        disabled={isGenerating || !selectedHouseholdForGeneration || loadingHouseholds}
                      >
                        {isGenerating ? (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        ) : (
                          <FileText className="mr-2 h-4 w-4" />
                        )}
                        Generate
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 p-3 bg-amber-50 border border-amber-200 rounded-md text-sm text-amber-900">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <p>
                    Make sure your church&apos;s tax information is complete in Settings before generating statements.
                  </p>
                </div>
              </CardContent>
            </Card>

            {/* Statements List Card */}
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle>Generated Statements</CardTitle>
                    <CardDescription>
                      {year} giving statements ({filteredStatements.length} total)
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Select
                      value={filter}
                      onValueChange={(value) => setFilter(value as typeof filter)}
                    >
                      <SelectTrigger className="w-[150px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Statements</SelectItem>
                        <SelectItem value="sent">Sent</SelectItem>
                        <SelectItem value="unsent">Not Sent</SelectItem>
                        <SelectItem value="undelivered">Not Delivered</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {isLoadingStatements ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
                  </div>
                ) : filteredStatements.length === 0 ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <FileText className="h-12 w-12 mx-auto mb-3 opacity-50" />
                    <p>No statements generated yet</p>
                    <p className="text-sm mt-1">
                      Click &quot;Generate All&quot; above to create statements for {year}
                    </p>
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Household</TableHead>
                        <TableHead>Statement #</TableHead>
                        <TableHead className="text-right">Total Amount</TableHead>
                        <TableHead>Generated</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredStatements.map((statement) => (
                        <TableRow key={statement.id}>
                          <TableCell className="font-medium">
                            {statement.householdName}
                          </TableCell>
                          <TableCell className="font-mono text-sm text-muted-foreground">
                            {statement.statementNumber || "—"}
                          </TableCell>
                          <TableCell className="text-right font-medium">
                            {new Intl.NumberFormat("en-US", {
                              style: "currency",
                              currency: "USD",
                            }).format(statement.totalAmount)}
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground">
                            {new Date(statement.generatedAt).toLocaleDateString()}
                          </TableCell>
                          <TableCell>
                            {statement.emailStatus === "bounced" || statement.emailStatus === "failed" ? (
                              <div className="space-y-1">
                                <Badge variant="destructive">
                                  {statement.emailStatus === "bounced" ? "Bounced" : "Failed"}
                                </Badge>
                                <p className="max-w-[260px] whitespace-normal text-xs text-muted-foreground">
                                  {statement.emailStatus === "bounced" && statement.sentTo
                                    ? `${statement.sentTo}: `
                                    : ""}
                                  {statement.emailError}
                                </p>
                              </div>
                            ) : statement.sentAt ? (
                              <Badge variant="default" className="bg-green-500">
                                <CheckCircle2 className="h-3 w-3 mr-1" />
                                Sent
                              </Badge>
                            ) : (
                              <Badge variant="outline">Not Sent</Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="flex items-center justify-end gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => sendStatement(statement)}
                                disabled={sendingStatementId !== null}
                              >
                                {sendingStatementId === statement.id ? (
                                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                                ) : (
                                  <Send className="mr-2 h-4 w-4" />
                                )}
                                {statement.sentAt ? "Send Again" : "Send"}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  downloadStatement(
                                    statement.id,
                                    statement.householdName,
                                    statement.statementNumber
                                  )
                                }
                              >
                                <Download className="h-4 w-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  handleDeleteClick(statement.id, statement.householdName)
                                }
                                disabled={deletingStatementId === statement.id}
                                className="text-destructive hover:text-destructive hover:bg-destructive/10"
                              >
                                {deletingStatementId === statement.id ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </Button>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>

      <GivingReportView
        open={givingReportView !== null}
        onOpenChange={(open) => {
          if (!open) setGivingReportView(null);
        }}
        data={givingReportView?.data ?? null}
        subtitle={givingReportView?.subtitle ?? ""}
      />

      <MemberInactivityReportView
        open={inactivityReport !== null}
        onOpenChange={(open) => {
          if (!open) setInactivityReport(null);
        }}
        data={inactivityReport}
      />

      <EnvelopeDirectoryView
        open={envelopeDirectoryOpen}
        onOpenChange={setEnvelopeDirectoryOpen}
        sort={envelopeDirectorySort}
        includeMissing={envelopeDirectoryIncludeMissing}
      />

      {/* Delete Confirmation Dialog */}
      <Dialog open={showDeleteDialog} onOpenChange={setShowDeleteDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Statement</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete the giving statement for {statementToDelete?.householdName}? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowDeleteDialog(false);
                setStatementToDelete(null);
              }}
              disabled={deletingStatementId !== null}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteConfirm}
              disabled={deletingStatementId !== null}
            >
              {deletingStatementId ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Deleting...
                </>
              ) : (
                "Delete"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Statement preview */}
      <Dialog
        open={statementPreview !== null}
        onOpenChange={(open) => {
          if (!open && statementPreview) {
            URL.revokeObjectURL(statementPreview.url);
            setStatementPreview(null);
          }
        }}
      >
        <DialogContent className="flex h-[90vh] flex-col gap-4 sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Statement preview: {statementPreview?.householdName}</DialogTitle>
            <DialogDescription>
              {year} giving statement. This preview isn&apos;t saved or sent.
            </DialogDescription>
          </DialogHeader>
          {statementPreview && (
            <iframe
              src={statementPreview.url}
              title={`Giving statement preview for ${statementPreview.householdName}`}
              className="min-h-0 w-full flex-1 rounded-md border bg-muted"
            />
          )}
          <DialogFooter className="flex-col gap-2 sm:flex-row">
            {/* Phones often show only the first page in the frame; these open the whole PDF */}
            <Button variant="outline" asChild className="w-full sm:w-auto">
              <a href={statementPreview?.url} target="_blank" rel="noopener noreferrer">
                <Eye className="mr-2 h-4 w-4" />
                Open in new tab
              </a>
            </Button>
            <Button asChild className="w-full sm:w-auto">
              <a
                href={statementPreview?.url}
                download={`giving-statement-${year}-preview-${statementPreview?.householdName ?? "household"}.pdf`}
              >
                <Download className="mr-2 h-4 w-4" />
                Download
              </a>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Missing Tax Info Dialog */}
      <Dialog 
        open={showMissingTaxDialog} 
        onOpenChange={(open) => {
          setShowMissingTaxDialog(open);
          if (!open) {
            // Clear pending generation if dialog is closed without choosing an option
            setPendingGeneration(null);
            setMissingTaxFields([]);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              Missing Tax Information
            </DialogTitle>
            <DialogDescription>
              Some recommended tax information is missing from your church settings.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              The following fields are recommended for IRS-compliant giving statements:
            </p>
            <ul className="list-disc list-inside space-y-1 text-sm">
              {missingTaxFields.map((field) => (
                <li key={field} className="text-muted-foreground">
                  {field}
                </li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">
              You can continue to generate statements without this information, or update your settings first.
            </p>
          </div>
          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button
              variant="outline"
              onClick={handleGoToSettings}
              className="w-full sm:w-auto"
            >
              <Settings className="mr-2 h-4 w-4" />
              Go to Settings
            </Button>
            <Button
              onClick={handleContinueWithoutTaxInfo}
              className="w-full sm:w-auto"
            >
              Continue Without Info
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

