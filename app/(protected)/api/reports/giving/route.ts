import { NextResponse } from "next/server";
import { eq, and, gte, lte, asc, inArray } from "drizzle-orm";
import { format } from "date-fns";

import { db } from "@/db";
import { giving, members, services, givingItems, givingCategories } from "@/db/schema";
import { requirePermission } from "@/lib/api-helpers";
import { canViewGivingDetails } from "@/lib/permissions";
import { createErrorResponse } from "@/lib/error-handler";

// Helper function to escape CSV values
function escapeCsvValue(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  const stringValue = String(value);
  // If value contains comma, quote, or newline, wrap in quotes and escape quotes
  if (stringValue.includes(",") || stringValue.includes('"') || stringValue.includes("\n")) {
    return `"${stringValue.replace(/"/g, '""')}"`;
  }
  return stringValue;
}

// Helper function to generate CSV content
function generateCsv(rows: Array<Record<string, string | null>>, headers?: string[]): string {
  if (rows.length === 0) {
    // If headers provided, return just headers
    if (headers && headers.length > 0) {
      return headers.map(escapeCsvValue).join(",");
    }
    return "";
  }
  
  const csvHeaders = headers || Object.keys(rows[0]);
  const headerRow = csvHeaders.map(escapeCsvValue).join(",");
  const dataRows = rows.map((row) =>
    csvHeaders.map((header) => escapeCsvValue(row[header])).join(",")
  );
  
  return [headerRow, ...dataRows].join("\n");
}

export async function GET(request: Request) {
  try {
    // Reports are limited to admins and report viewers
    const { churchId, user, subscriptionPlan } = await requirePermission("reports_view", request);

    // Parse query parameters
    const { searchParams } = new URL(request.url);
    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const responseFormat = searchParams.get("format") || "csv";
    // "totals" (default): one row per service. "detailed": one row per gift, for checking against the counters' sheets.
    const detail = searchParams.get("detail") === "detailed" ? "detailed" : "totals";
    // Donor names are optional and only for users allowed to see who gave what
    const includeNames =
      searchParams.get("includeNames") === "true" &&
      (user.isSuperAdmin || canViewGivingDetails(user.role, subscriptionPlan));

    // Validate date parameters
    if (!startDate || !endDate) {
      return NextResponse.json(
        { error: "Start date and end date are required" },
        { status: 400 },
      );
    }

    // Validate date range
    if (new Date(startDate) > new Date(endDate)) {
      return NextResponse.json(
        { error: "Start date must be before or equal to end date" },
        { status: 400 },
      );
    }

    // Get all services in the date range
    const allServices = await db
      .select({
        id: services.id,
        serviceDate: services.serviceDate,
        serviceType: services.serviceType,
        serviceTime: services.serviceTime,
      })
      .from(services)
      .where(
        and(
          eq(services.churchId, churchId),
          gte(services.serviceDate, startDate),
          lte(services.serviceDate, endDate),
        )
      )
      .orderBy(asc(services.serviceDate), asc(services.serviceTime));

    // Get active categories for this church
    const categories = await db
      .select()
      .from(givingCategories)
      .where(and(
        eq(givingCategories.churchId, churchId),
        eq(givingCategories.isActive, true),
      ))
      .orderBy(asc(givingCategories.displayOrder), asc(givingCategories.name));

    // Get all giving records with serviceId join for the date range
    // Include both records with serviceId and those without (serviceId is null)
    const givingRecordsRaw = await db
      .select({
        id: giving.id,
        serviceId: giving.serviceId,
        dateGiven: giving.dateGiven,
        envelopeNumber: members.envelopeNumber,
        firstName: members.firstName,
        lastName: members.lastName,
      })
      .from(giving)
      .innerJoin(members, eq(giving.memberId, members.id))
      .where(
        and(
          eq(members.churchId, churchId),
          gte(giving.dateGiven, startDate),
          lte(giving.dateGiven, endDate),
        )
      );

    // Get all giving items for these records
    const givingIds = givingRecordsRaw.map(g => g.id);
    const allItems = givingIds.length > 0 ? await db
      .select({
        givingId: givingItems.givingId,
        categoryId: givingItems.categoryId,
        categoryName: givingCategories.name,
        amount: givingItems.amount,
      })
      .from(givingItems)
      .innerJoin(givingCategories, eq(givingItems.categoryId, givingCategories.id))
      .where(inArray(givingItems.givingId, givingIds))
      : [];

    // Group items by giving ID
    const itemsByGivingId: Record<string, Array<{ categoryId: string; categoryName: string; amount: string }>> = {};
    allItems.forEach(item => {
      if (!itemsByGivingId[item.givingId]) {
        itemsByGivingId[item.givingId] = [];
      }
      itemsByGivingId[item.givingId].push({
        categoryId: item.categoryId,
        categoryName: item.categoryName,
        amount: item.amount,
      });
    });

    // Create a map of giving records by serviceId
    // Records with null serviceId will be grouped separately as "Other"
    const givingByServiceId: Record<string, Array<{ id: string; items: Array<{ categoryId: string; categoryName: string; amount: string }> }>> = {};
    // Gifts tied to a service outside this date range also count as "Other", so no gift in range is dropped
    const servicesInRange = new Set(allServices.map(service => service.id));
    givingRecordsRaw.forEach(record => {
      const serviceKey = record.serviceId && servicesInRange.has(record.serviceId) ? record.serviceId : "OTHER";
      if (!givingByServiceId[serviceKey]) {
        givingByServiceId[serviceKey] = [];
      }
      givingByServiceId[serviceKey].push({
        id: record.id,
        items: itemsByGivingId[record.id] || [],
      });
    });

    // Helper function to format service type
    const formatServiceType = (serviceType: string): string => {
      const typeMap: Record<string, string> = {
        divine_service: "Divine Service",
        midweek_lent: "Midweek Lent",
        midweek_advent: "Midweek Advent",
        festival: "Festival",
      };
      return typeMap[serviceType] || serviceType;
    };

    // Helper function to format time
    const formatTime = (timeString: string | null | undefined): string => {
      if (!timeString) return "";
      try {
        const [hours, minutes] = timeString.split(":");
        const hour = parseInt(hours, 10);
        const minute = parseInt(minutes, 10);
        const today = new Date();
        const serviceDateTime = new Date(today.getFullYear(), today.getMonth(), today.getDate(), hour, minute);
        return format(serviceDateTime, "h:mm a");
      } catch {
        return timeString;
      }
    };

    // Helper function to parse date string without timezone conversion
    const parseLocalDate = (dateString: string): Date => {
      const parts = dateString.split("-");
      if (parts.length === 3) {
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        return new Date(year, month, day);
      }
      return new Date(dateString);
    };

    // Helper function to format service date and time
    const formatServiceDisplay = (service: typeof allServices[0]): string => {
      const dateStr = format(parseLocalDate(service.serviceDate), "MMM d, yyyy");
      const timeStr = service.serviceTime ? ` ${formatTime(service.serviceTime)}` : "";
      return `${dateStr}${timeStr} - ${formatServiceType(service.serviceType)}`;
    };

    if (detail === "detailed") {
      type DetailRow = {
        dateGiven: string;
        envelopeNumber: number | null;
        name: string | null;
        categoryTotals: Record<string, number>;
        total: number;
      };
      type DetailGroup = {
        serviceId: string | null;
        displayName: string;
        rows: DetailRow[];
        subtotals: Record<string, number>;
        total: number;
      };

      const emptyTotals = () =>
        Object.fromEntries(categories.map((cat) => [cat.id, 0])) as Record<string, number>;

      const toRow = (record: typeof givingRecordsRaw[0]): DetailRow => {
        const categoryTotals = emptyTotals();
        let total = 0;
        (itemsByGivingId[record.id] || []).forEach((item) => {
          const amount = parseFloat(item.amount || "0");
          categoryTotals[item.categoryId] = (categoryTotals[item.categoryId] || 0) + amount;
          total += amount;
        });
        return {
          dateGiven: record.dateGiven,
          envelopeNumber: record.envelopeNumber,
          name: includeNames ? `${record.lastName}, ${record.firstName}` : null,
          categoryTotals,
          total,
        };
      };

      // Same order the counters work in: by envelope number, gifts without one last
      const sortRows = (rows: DetailRow[]) =>
        rows.sort((a, b) => {
          if (a.dateGiven !== b.dateGiven) return a.dateGiven.localeCompare(b.dateGiven);
          const envA = a.envelopeNumber ?? Number.MAX_SAFE_INTEGER;
          const envB = b.envelopeNumber ?? Number.MAX_SAFE_INTEGER;
          if (envA !== envB) return envA - envB;
          return (a.name || "").localeCompare(b.name || "");
        });

      const buildGroup = (
        serviceId: string | null,
        displayName: string,
        records: typeof givingRecordsRaw,
      ): DetailGroup => {
        const rows = sortRows(records.map(toRow));
        const subtotals = emptyTotals();
        let total = 0;
        rows.forEach((row) => {
          Object.entries(row.categoryTotals).forEach(([categoryId, amount]) => {
            subtotals[categoryId] = (subtotals[categoryId] || 0) + amount;
          });
          total += row.total;
        });
        return { serviceId, displayName, rows, subtotals, total };
      };

      const recordsByService: Record<string, typeof givingRecordsRaw> = {};
      givingRecordsRaw.forEach((record) => {
        const key = record.serviceId || "OTHER";
        (recordsByService[key] ||= []).push(record);
      });

      const groups: DetailGroup[] = allServices
        .filter((service) => recordsByService[service.id]?.length)
        .map((service) => buildGroup(service.id, formatServiceDisplay(service), recordsByService[service.id]));

      // Gifts not tied to a service in this range (no service, or a service outside the dates)
      const serviceIdsInRange = new Set(allServices.map((service) => service.id));
      const otherRecords = givingRecordsRaw.filter(
        (record) => !record.serviceId || !serviceIdsInRange.has(record.serviceId),
      );
      if (otherRecords.length > 0) {
        groups.push(buildGroup(null, "Other (not at a service)", otherRecords));
      }

      const grandTotals = emptyTotals();
      let grandTotal = 0;
      groups.forEach((group) => {
        Object.entries(group.subtotals).forEach(([categoryId, amount]) => {
          grandTotals[categoryId] = (grandTotals[categoryId] || 0) + amount;
        });
        grandTotal += group.total;
      });

      const byCategoryName = (totalsById: Record<string, number>) =>
        Object.fromEntries(categories.map((cat) => [cat.name, (totalsById[cat.id] || 0).toFixed(2)]));

      if (responseFormat === "json") {
        return NextResponse.json({
          detail: "detailed",
          includeNames,
          categories: categories.map((cat) => cat.name),
          groups: groups.map((group) => ({
            serviceId: group.serviceId,
            displayName: group.displayName,
            rows: group.rows.map((row) => ({
              dateGiven: row.dateGiven,
              envelopeNumber: row.envelopeNumber,
              name: row.name,
              categoryTotals: byCategoryName(row.categoryTotals),
              total: row.total.toFixed(2),
            })),
            subtotals: byCategoryName(group.subtotals),
            total: group.total.toFixed(2),
          })),
          totals: { ...byCategoryName(grandTotals), total: grandTotal.toFixed(2) },
        });
      }

      const detailHeaders = [
        "Date",
        "Service",
        "Env #",
        ...(includeNames ? ["Name"] : []),
        ...categories.map((cat) => cat.name),
        "Total",
      ];
      const labelColumn = includeNames ? "Name" : "Env #";
      const detailRows: Array<Record<string, string>> = [];
      groups.forEach((group) => {
        group.rows.forEach((row) => {
          detailRows.push({
            Date: format(parseLocalDate(row.dateGiven), "MMM d, yyyy"),
            Service: group.displayName,
            "Env #": row.envelopeNumber !== null ? String(row.envelopeNumber) : "",
            ...(includeNames ? { Name: row.name || "" } : {}),
            ...byCategoryName(row.categoryTotals),
            Total: row.total.toFixed(2),
          });
        });
        detailRows.push({
          Service: group.displayName,
          [labelColumn]: "SUBTOTAL",
          ...byCategoryName(group.subtotals),
          Total: group.total.toFixed(2),
        });
      });
      detailRows.push({
        [labelColumn]: "GRAND TOTAL",
        ...byCategoryName(grandTotals),
        Total: grandTotal.toFixed(2),
      });

      const detailCsv = generateCsv(detailRows, detailHeaders);
      const detailFilename = `giving-report-detailed-${new Date().toISOString().split("T")[0]}.csv`;
      return new NextResponse(detailCsv, {
        headers: {
          "Content-Type": "text/csv",
          "Content-Disposition": `attachment; filename="${detailFilename}"`,
        },
      });
    }

    // Calculate totals for each service by category
    const serviceBreakdown: Array<{
      serviceId: string | null;
      serviceDate: string;
      serviceType: string;
      serviceTime: string | null;
      displayName: string;
      categoryTotals: Record<string, number>;
      total: number;
    }> = allServices.map(service => {
      const givingForService = givingByServiceId[service.id] || [];

      // Initialize category totals for this service
      const serviceCategoryTotals: Record<string, number> = {};
      categories.forEach(cat => {
        serviceCategoryTotals[cat.id] = 0;
      });
      let serviceTotal = 0;

      // Aggregate giving for this service
      givingForService.forEach(givingRecord => {
        givingRecord.items.forEach(item => {
          const amount = parseFloat(item.amount || "0");
          if (!serviceCategoryTotals[item.categoryId]) {
            serviceCategoryTotals[item.categoryId] = 0;
          }
          serviceCategoryTotals[item.categoryId] += amount;
          serviceTotal += amount;
        });
      });

      return {
        serviceId: service.id,
        serviceDate: service.serviceDate,
        serviceType: service.serviceType,
        serviceTime: service.serviceTime,
        displayName: formatServiceDisplay(service),
        categoryTotals: serviceCategoryTotals,
        total: serviceTotal,
      };
    });

    // Handle "Other" donations (serviceId is null)
    const otherGiving = givingByServiceId["OTHER"] || [];
    const otherCategoryTotals: Record<string, number> = {};
    categories.forEach(cat => {
      otherCategoryTotals[cat.id] = 0;
    });
    let otherTotal = 0;

    otherGiving.forEach(givingRecord => {
      givingRecord.items.forEach(item => {
        const amount = parseFloat(item.amount || "0");
        if (!otherCategoryTotals[item.categoryId]) {
          otherCategoryTotals[item.categoryId] = 0;
        }
        otherCategoryTotals[item.categoryId] += amount;
        otherTotal += amount;
      });
    });

    // Add "Other" to service breakdown if there are any
    if (otherTotal > 0) {
      serviceBreakdown.push({
        serviceId: null,
        serviceDate: "",
        serviceType: "",
        serviceTime: null,
        displayName: "Other (not at a service)",
        categoryTotals: otherCategoryTotals,
        total: otherTotal,
      });
    }

    // Calculate grand totals for each category and overall
    const grandCategoryTotals: Record<string, number> = {};
    categories.forEach(cat => {
      grandCategoryTotals[cat.id] = 0;
    });
    let grandTotal = 0;

    serviceBreakdown.forEach(service => {
      Object.entries(service.categoryTotals).forEach(([categoryId, amount]) => {
        grandCategoryTotals[categoryId] = (grandCategoryTotals[categoryId] || 0) + amount;
      });
      grandTotal += service.total;
    });

    // Build totals object with category names
    const totals: Record<string, string> = {};
    categories.forEach(cat => {
      totals[cat.name] = (grandCategoryTotals[cat.id] || 0).toFixed(2);
    });
    totals.total = grandTotal.toFixed(2);

    if (responseFormat === "json") {
      return NextResponse.json({ 
        services: serviceBreakdown.map(service => ({
          serviceId: service.serviceId,
          serviceDate: service.serviceDate || null,
          serviceType: service.serviceType || null,
          serviceTime: service.serviceTime || null,
          displayName: service.displayName,
          categoryTotals: Object.fromEntries(
            categories.map(cat => [cat.name, (service.categoryTotals[cat.id] || 0).toFixed(2)])
          ),
          total: service.total.toFixed(2),
        })),
        totals,
      });
    }

    // Generate CSV with service breakdown
    const csvRows = serviceBreakdown.map(service => {
      const row: Record<string, string> = {
        "Service Date": service.serviceDate ? format(parseLocalDate(service.serviceDate), "MMM d, yyyy") : "",
        "Service Type": service.serviceType ? formatServiceType(service.serviceType) : "Other",
        "Service Time": service.serviceTime ? formatTime(service.serviceTime) : "",
      };

      // Add category columns dynamically
      categories.forEach(cat => {
        row[cat.name] = (service.categoryTotals[cat.id] || 0).toFixed(2);
      });

      row["Total"] = service.total.toFixed(2);

      return row;
    });

    // Add grand total row at the bottom
    const totalRow: Record<string, string> = {
      "Service Date": "",
      "Service Type": "",
      "Service Time": "GRAND TOTAL",
    };
    categories.forEach(cat => {
      totalRow[cat.name] = totals[cat.name] || "0.00";
    });
    totalRow["Total"] = totals.total;
    csvRows.push(totalRow);

    // Build CSV headers dynamically
    const csvHeaders = [
      "Service Date",
      "Service Type",
      "Service Time",
      ...categories.map(cat => cat.name),
      "Total"
    ];

    const csvContent = generateCsv(csvRows, csvHeaders);
    const filename = `giving-report-by-service-${new Date().toISOString().split("T")[0]}.csv`;

    return new NextResponse(csvContent, {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    return createErrorResponse(error);
  }
}

