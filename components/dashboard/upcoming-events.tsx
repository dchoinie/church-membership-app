"use client";

import Link from "next/link";
import {
  BookOpen,
  CalendarHeart,
  Droplets,
  Heart,
  type LucideIcon,
} from "lucide-react";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, formatDaysAway, parseLocalDate } from "./format";
import type { UpcomingEvent } from "./types";

const EVENT_STYLES: Record<
  string,
  { icon: LucideIcon; name: string; color: string }
> = {
  baptism_anniversary: {
    icon: Droplets,
    name: "baptism anniversary",
    color: "text-sky-700",
  },
  confirmation_anniversary: {
    icon: BookOpen,
    name: "confirmation anniversary",
    color: "text-violet-700",
  },
  wedding_anniversary: {
    icon: Heart,
    name: "wedding anniversary",
    color: "text-rose-700",
  },
};

const ordinalRules = new Intl.PluralRules("en-US", { type: "ordinal" });
const ORDINAL_SUFFIXES: Record<string, string> = {
  one: "st",
  two: "nd",
  few: "rd",
};

function ordinal(n: number): string {
  return `${n}${ORDINAL_SUFFIXES[ordinalRules.select(n)] ?? "th"}`;
}

interface DisplayEvent extends UpcomingEvent {
  names: string[];
}

/** Spouses each carry the wedding date, so show one entry per couple. */
function combineCouples(events: UpcomingEvent[]): DisplayEvent[] {
  const result: DisplayEvent[] = [];
  const couples = new Map<string, DisplayEvent>();
  for (const event of events) {
    const entry: DisplayEvent = {
      ...event,
      names: [event.memberName || event.householdName || "Unknown"],
    };
    if (event.type === "wedding_anniversary" && event.householdId) {
      const key = `${event.householdId}|${event.date}|${event.years}`;
      const existing = couples.get(key);
      if (existing) {
        existing.names.push(...entry.names);
        existing.memberId = undefined; // link to the household instead
        continue;
      }
      couples.set(key, entry);
    }
    result.push(entry);
  }
  return result;
}

function EventRow({ event }: { event: DisplayEvent }) {
  const style = EVENT_STYLES[event.type];
  const Icon = style?.icon ?? CalendarHeart;
  const date = parseLocalDate(event.date);
  const description =
    style && event.years
      ? `${ordinal(event.years)} ${style.name}`
      : event.label;
  const href = event.memberId
    ? `/membership/${event.memberId}`
    : event.householdId
      ? `/membership/household/${event.householdId}`
      : undefined;

  const content = (
    <>
      <div
        title={formatDate(event.date)}
        className="w-11 shrink-0 overflow-hidden rounded-lg border bg-card text-center"
      >
        <div className="bg-primary py-0.5 text-[11px] font-semibold text-primary-foreground">
          {date.toLocaleDateString("en-US", { month: "short" })}
        </div>
        <div className="py-1 text-base font-semibold leading-tight">
          {date.getDate()}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{event.names.join(" & ")}</p>
        <p className="mt-0.5 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Icon className={`mt-px size-3.5 shrink-0 ${style?.color ?? ""}`} />
          {description}
        </p>
      </div>
      <span className="shrink-0 text-xs text-muted-foreground">
        {formatDaysAway(event.date)}
      </span>
    </>
  );

  const className = "flex items-center gap-3 px-6 py-3";
  return href ? (
    <Link
      href={href}
      className={`${className} transition-colors hover:bg-muted`}
    >
      {content}
    </Link>
  ) : (
    <div className={className}>{content}</div>
  );
}

export function UpcomingEvents({
  events,
  error,
}: {
  events: UpcomingEvent[] | undefined;
  error: boolean;
}) {
  return (
    <Card className="min-w-0 gap-0 overflow-hidden py-0">
      <CardHeader className="border-b py-5 [.border-b]:pb-5">
        <CardTitle>Upcoming member events</CardTitle>
        <CardDescription>Anniversaries in the next 90 days</CardDescription>
      </CardHeader>
      {/* On wide screens the list scrolls within whatever height its neighbor sets */}
      <div className="relative max-h-[26rem] flex-1 overflow-y-auto xl:max-h-none xl:min-h-80 xl:overflow-visible">
        <div className="xl:absolute xl:inset-0 xl:overflow-y-auto">
          {events ? (
            events.length > 0 ? (
              <ul className="divide-y">
                {combineCouples(events).map((event, i) => (
                  <li key={`${event.type}-${event.date}-${i}`}>
                    <EventRow event={event} />
                  </li>
                ))}
              </ul>
            ) : (
              <div className="flex flex-col items-center gap-3 px-6 py-12 text-center text-sm text-muted-foreground">
                <CalendarHeart className="size-8 opacity-50" />
                No anniversaries in the next 90 days
              </div>
            )
          ) : error ? (
            <p className="px-6 py-10 text-center text-sm text-destructive">
              Failed to load events. Please refresh the page.
            </p>
          ) : (
            <div className="space-y-4 px-6 py-4">
              {[1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} className="h-11 w-full" />
              ))}
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
