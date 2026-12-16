/**
 * Date-only strings ("YYYY-MM-DD") must be parsed as local dates, not UTC -
 * new Date("YYYY-MM-DD") parses as UTC midnight, which renders a day early in any
 * timezone behind UTC.
 */
export function parseLocalDate(value: string): Date {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date(value);
}

export function formatDate(value: string): string {
  return parseLocalDate(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(value);
}

const SERVICE_TYPES: Record<string, string> = {
  divine_service: "Divine Service",
  midweek_lent: "Midweek Lent",
  midweek_advent: "Midweek Advent",
  festival: "Festival",
};

export function formatServiceType(type: string): string {
  return SERVICE_TYPES[type] || type;
}

/** "Today", "Tomorrow", "In 12 days" */
export function formatDaysAway(value: string): string {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round(
    (parseLocalDate(value).getTime() - today.getTime()) / 86_400_000,
  );
  if (days <= 0) return "Today";
  if (days === 1) return "Tomorrow";
  return `In ${days} days`;
}
