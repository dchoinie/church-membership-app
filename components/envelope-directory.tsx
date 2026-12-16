"use client";

import { useMemo, useRef, useState } from "react";
import useSWR from "swr";
import { PrinterIcon, SearchIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { printElement } from "@/lib/print-html";

export interface EnvelopeDirectoryMember {
  id: string;
  firstName: string;
  lastName: string;
  preferredName: string | null;
  envelopeNumber: number | null;
}

async function directoryFetcher(url: string): Promise<EnvelopeDirectoryMember[]> {
  const res = await fetch(url);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || "Failed to load envelope directory");
  }
  const data = await res.json();
  return data.members ?? [];
}

// One shared array, so the result keeps its identity between renders while there is no data.
// A new [] each time would re-run any effect that depends on it.
const NO_MEMBERS: EnvelopeDirectoryMember[] = [];

export function useEnvelopeDirectory(
  enabled: boolean,
  options: { sort?: "name" | "envelope"; includeMissing?: boolean; includeDeceased?: boolean } = {},
) {
  const params = new URLSearchParams({
    format: "json",
    sort: options.sort ?? "name",
    includeMissing: options.includeMissing ? "true" : "false",
    includeDeceased: options.includeDeceased ? "true" : "false",
  });
  const { data, error, isLoading, mutate } = useSWR(
    enabled ? `/api/reports/envelope-directory?${params.toString()}` : null,
    directoryFetcher,
  );
  return { members: data ?? NO_MEMBERS, error: error as Error | undefined, isLoading, retry: () => mutate() };
}

const displayFirstName = (member: EnvelopeDirectoryMember) =>
  member.preferredName && member.preferredName !== member.firstName
    ? `${member.firstName} (${member.preferredName})`
    : member.firstName;

/**
 * Match a search against name or envelope number. A number matches envelope numbers
 * exactly; text matches the start of the first, last or preferred name.
 */
function matchesSearch(member: EnvelopeDirectoryMember, search: string) {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  if (/^\d+$/.test(query)) {
    return member.envelopeNumber !== null && String(member.envelopeNumber) === query;
  }
  const words = [member.firstName, member.lastName, member.preferredName ?? ""].map((w) => w.toLowerCase());
  const full = `${member.firstName} ${member.lastName}`.toLowerCase();
  return words.some((word) => word.startsWith(query)) || full.includes(query);
}

/**
 * Full-screen view of the envelope directory with search and printing, for the Reports page.
 */
export function EnvelopeDirectoryView({
  open,
  onOpenChange,
  sort,
  includeMissing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sort: "name" | "envelope";
  includeMissing: boolean;
}) {
  const printRef = useRef<HTMLDivElement>(null);
  const [search, setSearch] = useState("");
  const { members, error, isLoading } = useEnvelopeDirectory(open, { sort, includeMissing });

  const filtered = useMemo(() => members.filter((m) => matchesSearch(m, search)), [members, search]);
  const title = sort === "envelope" ? "Envelope Directory (by Envelope #)" : "Envelope Directory (Alphabetical)";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[95vw] sm:max-w-3xl max-h-[90vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {members.length} {members.length === 1 ? "member" : "members"}. Search by name or envelope number.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <SearchIcon className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Name or envelope #"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8"
            />
          </div>
          <Button
            variant="outline"
            className="cursor-pointer"
            disabled={members.length === 0}
            // Prints the whole list, even when the on-screen list is filtered
            onClick={() => printElement(printRef.current, title, PRINT_CSS)}
          >
            <PrinterIcon className="mr-2 h-4 w-4" />
            Print
          </Button>
        </div>

        <div className="overflow-auto flex-1 min-h-0">
          {isLoading ? (
            <p className="text-center text-muted-foreground py-8">Loading directory...</p>
          ) : error ? (
            <p className="text-center text-destructive py-8">{error.message}</p>
          ) : filtered.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">No matching members.</p>
          ) : (
            <DirectoryTable members={filtered} />
          )}
          {/* Unfiltered copy used for printing */}
          <div ref={printRef} className="hidden">
            <DirectoryTable members={members} />
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DirectoryTable({ members }: { members: EnvelopeDirectoryMember[] }) {
  return (
    <table className="envelope-directory w-full border-collapse">
      <thead>
        <tr className="bg-muted">
          <th className="border px-2 py-1 text-left text-sm">Last Name</th>
          <th className="border px-2 py-1 text-left text-sm">First Name</th>
          <th className="border px-2 py-1 text-right text-sm num">Env #</th>
        </tr>
      </thead>
      <tbody>
        {members.map((member) => (
          <tr key={member.id}>
            <td className="border px-2 py-1 text-sm">{member.lastName}</td>
            <td className="border px-2 py-1 text-sm">{displayFirstName(member)}</td>
            <td className="border px-2 py-1 text-sm text-right tabular-nums num font-medium">
              {member.envelopeNumber ?? "—"}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

// Larger type for the counting table
const PRINT_CSS = `table.envelope-directory { font-size: 13px; } table.envelope-directory td, table.envelope-directory th { padding: 4px 8px; }`;

/**
 * Compact lookup box for the Giving page: type a name to get the envelope number, or a
 * number to get the name. The member list is loaded the first time the box is used, not
 * when the page opens, so it isn't part of the page's burst of requests.
 */
export function EnvelopeLookup() {
  const [search, setSearch] = useState("");
  const [activated, setActivated] = useState(false);
  const { members, error, isLoading, retry } = useEnvelopeDirectory(activated, { includeMissing: true });

  const results = useMemo(
    () => (search.trim() ? members.filter((m) => matchesSearch(m, search)).slice(0, 8) : []),
    [members, search],
  );

  return (
    <div className="space-y-2">
      <div className="relative">
        <SearchIcon className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
        <Input
          placeholder="Look up envelope #: type a name or number"
          value={search}
          onFocus={() => setActivated(true)}
          onChange={(e) => {
            setActivated(true);
            setSearch(e.target.value);
          }}
          className="pl-8"
          aria-label="Envelope number lookup"
        />
      </div>
      {isLoading && search.trim() && <p className="text-sm text-muted-foreground px-1">Loading members...</p>}
      {error && (
        <p className="text-sm text-destructive px-1">
          Couldn&apos;t load the member list.{" "}
          <button type="button" className="underline cursor-pointer" onClick={() => retry()}>
            Try again
          </button>
        </p>
      )}
      {search.trim() && !isLoading && !error && (
        results.length === 0 ? (
          <p className="text-sm text-muted-foreground px-1">No matching members.</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {results.map((member) => (
              <li key={member.id} className="flex items-center justify-between px-3 py-1.5 text-sm">
                <span>
                  {member.lastName}, {displayFirstName(member)}
                </span>
                <span className="font-semibold tabular-nums">
                  {member.envelopeNumber !== null ? `#${member.envelopeNumber}` : "No envelope #"}
                </span>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
