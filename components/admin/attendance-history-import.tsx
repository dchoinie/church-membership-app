"use client";

import { useMemo, useState } from "react";
import { Loader2, UploadIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiFetch } from "@/lib/api-client";
import { openXlsx } from "@/lib/xlsx-reader";
import {
  nameFieldsFromSheet,
  parseAttendanceWorkbook,
  type ParsedAttendanceHistory,
  type MatchStatus,
} from "@/lib/attendance-history-import";

interface PreviewResponse {
  church: { id: string; name: string; subdomain: string };
  members: Array<{ id: string; label: string }>;
  matches: Array<{ name: string; status: MatchStatus; memberId: string | null; candidateIds: string[] }>;
  existingServiceDates: number;
}

interface ReviewRow {
  key: string;
  name: string;
  dates: string[];
  status: MatchStatus;
  candidateIds: string[];
  /** Selected member, SKIP, or FORMER / GUEST to create one */
  memberId: string;
  /** Chosen by hand, so the guest cutoff no longer changes it */
  touched: boolean;
  /** Attended in the last year of the spreadsheet: likely still around */
  recent: boolean;
  /** The name splits into last and first, so a former member can be created */
  canCreateFormer: boolean;
}

interface ImportResult {
  servicesCreated: number;
  recordsCreated: number;
  recordsAlreadyPresent: number;
  membersImported: number;
  formerMembersCreated: number;
  guestsCreated: number;
}

const SKIP = "";
const FORMER = "__former__";
const GUEST = "__guest__";
const NEW_PERSON = new Set([FORMER, GUEST]);
const RECENT_DAYS = 365;
const DEFAULT_GUEST_CUTOFF = 12;

/** Default for a name that matched no one: few services means a guest, more a former member */
function defaultChoice(row: Pick<ReviewRow, "canCreateFormer" | "dates">, guestCutoff: number): string {
  if (!row.canCreateFormer) return SKIP;
  return row.dates.length < guestCutoff ? GUEST : FORMER;
}

function daysBetween(from: string, to: string): number {
  return (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
}

/**
 * Super-admin: import a church's past attendance from their own yearly spreadsheet
 * (one sheet per year, "Last, First" names, month headings followed by day numbers).
 * The file is read here in the browser; only names, and then the approved dates, are sent.
 */
export function AttendanceHistoryImport({ churchId, churchName }: { churchId: string; churchName: string }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"choose" | "review" | "done">("choose");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedAttendanceHistory | null>(null);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [rows, setRows] = useState<ReviewRow[]>([]);
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(true);
  const [guestCutoff, setGuestCutoff] = useState(DEFAULT_GUEST_CUTOFF);
  const [result, setResult] = useState<ImportResult | null>(null);

  const reset = () => {
    setStep("choose");
    setBusy(null);
    setError(null);
    setParsed(null);
    setPreview(null);
    setRows([]);
    setResult(null);
    setOnlyNeedsReview(true);
    setGuestCutoff(DEFAULT_GUEST_CUTOFF);
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      setBusy("Reading the spreadsheet...");
      const history = await parseAttendanceWorkbook(await openXlsx(await file.arrayBuffer()));
      if (history.people.length === 0) throw new Error("No names with attendance were found in this file");
      setParsed(history);

      setBusy("Matching names to members...");
      // People with no attendance marked have nothing to import
      const withAttendance = history.people.filter((p) => p.dates.length > 0);
      const response = await apiFetch(`/api/admin/churches/${churchId}/import-attendance-history`, {
        method: "POST",
        body: JSON.stringify({
          mode: "preview",
          names: withAttendance.map((p) => p.name),
          serviceDates: history.serviceDates,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Failed to match names");
      const previewData = data as PreviewResponse;
      setPreview(previewData);

      const sheetEnd = history.serviceDates[history.serviceDates.length - 1];
      setRows(
        withAttendance.map((person, index) => {
          const match = previewData.matches[index];
          const canCreateFormer = nameFieldsFromSheet(person.name) !== null;
          return {
            key: person.key,
            name: person.name,
            dates: person.dates,
            status: match.status,
            candidateIds: match.candidateIds,
            // Names that match no one become guests or former members unless changed
            memberId: match.memberId ?? defaultChoice({ canCreateFormer, dates: person.dates }, guestCutoff),
            touched: false,
            recent: daysBetween(person.dates[person.dates.length - 1], sheetEnd) <= RECENT_DAYS,
            canCreateFormer,
          };
        }),
      );
      setStep("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read the spreadsheet");
    } finally {
      setBusy(null);
    }
  };

  const memberLabels = useMemo(
    () => new Map((preview?.members ?? []).map((m) => [m.id, m.label])),
    [preview],
  );

  // Members chosen for more than one sheet name (allowed, e.g. a name spelled two ways)
  const duplicateMemberIds = useMemo(() => {
    const counts = new Map<string, number>();
    rows.forEach((r) => r.memberId && !NEW_PERSON.has(r.memberId) && counts.set(r.memberId, (counts.get(r.memberId) ?? 0) + 1));
    return new Set(Array.from(counts).filter(([, n]) => n > 1).map(([id]) => id));
  }, [rows]);

  const summary = useMemo(() => {
    const included = rows.filter((r) => r.memberId);
    const dates = new Set(included.flatMap((r) => r.dates));
    const distinctNames = (list: ReviewRow[]) => new Set(list.map((r) => r.name.trim().toLowerCase())).size;
    const formers = included.filter((r) => r.memberId === FORMER);
    const guests = included.filter((r) => r.memberId === GUEST);
    return {
      formers: distinctNames(formers),
      guests: distinctNames(guests),
      recentNew: [...formers, ...guests].filter((r) => r.recent).length,
      matched: rows.filter((r) => r.status === "matched").length,
      suggested: rows.filter((r) => r.status === "suggested").length,
      unmatched: rows.filter((r) => r.status === "unmatched").length,
      included: included.length,
      skipped: rows.length - included.length,
      records: included.reduce((n, r) => n + r.dates.length, 0),
      dates: dates.size,
    };
  }, [rows]);

  const visibleRows = onlyNeedsReview ? rows.filter((r) => r.status !== "matched" || duplicateMemberIds.has(r.memberId)) : rows;

  const setMember = (key: string, memberId: string) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, memberId, touched: true } : r)));

  // Re-apply the default to unmatched names not changed by hand
  const changeGuestCutoff = (value: number) => {
    const cutoff = Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
    setGuestCutoff(cutoff);
    setRows((prev) =>
      prev.map((r) =>
        r.status === "unmatched" && !r.touched ? { ...r, memberId: defaultChoice(r, cutoff) } : r,
      ),
    );
  };

  const onImport = async () => {
    setError(null);
    setBusy("Importing...");
    try {
      // One entry per member, combining sheet names mapped to the same person
      // (and one per new former member or guest name)
      const byMember = new Map<string, Set<string>>();
      const byNewName = new Map<string, { name: string; kind: "former" | "guest"; dates: Set<string> }>();
      rows.forEach((r) => {
        if (!r.memberId) return;
        let dates: Set<string>;
        if (NEW_PERSON.has(r.memberId)) {
          const kind = r.memberId === FORMER ? "former" : "guest";
          const nameKey = `${kind}|${r.name.trim().toLowerCase()}`;
          const entry = byNewName.get(nameKey) ?? { name: r.name.trim(), kind, dates: new Set<string>() };
          byNewName.set(nameKey, entry);
          dates = entry.dates;
        } else {
          dates = byMember.get(r.memberId) ?? new Set<string>();
          byMember.set(r.memberId, dates);
        }
        r.dates.forEach((d) => dates.add(d));
      });

      const response = await apiFetch(`/api/admin/churches/${churchId}/import-attendance-history`, {
        method: "POST",
        body: JSON.stringify({
          mode: "commit",
          people: [
            ...Array.from(byMember, ([memberId, dates]) => ({ memberId, dates: Array.from(dates) })),
            ...Array.from(byNewName.values(), ({ name, kind, dates }) => ({
              newPerson: { name, kind },
              dates: Array.from(dates),
            })),
          ],
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Import failed");
      setResult(data as ImportResult);
      setStep("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setBusy(null);
    }
  };

  const firstDate = parsed?.serviceDates[0];
  const lastDate = parsed?.serviceDates[parsed.serviceDates.length - 1];

  return (
    <>
      <Button variant="outline" className="w-full justify-start cursor-pointer" onClick={() => { reset(); setOpen(true); }}>
        <UploadIcon className="mr-2 h-4 w-4" />
        Import Attendance History
      </Button>

      <Dialog open={open} onOpenChange={(value) => { if (!busy) setOpen(value); }}>
        <DialogContent className="max-w-[95vw] sm:max-w-[95vw] lg:max-w-5xl max-h-[90vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>Import Attendance History: {churchName}</DialogTitle>
            <DialogDescription>
              From the church&apos;s own yearly spreadsheet: one sheet per year, names as &quot;Last, First&quot;, month
              headings followed by service days, and a 1 for each service attended.
            </DialogDescription>
          </DialogHeader>

          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {step === "choose" && (
            <div className="space-y-2">
              <Label htmlFor="attendance-history-file">Spreadsheet (.xlsx)</Label>
              <Input
                id="attendance-history-file"
                type="file"
                accept=".xlsx"
                disabled={!!busy}
                onChange={(e) => onFile(e.target.files?.[0])}
              />
              {busy && (
                <p className="text-sm text-muted-foreground flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" /> {busy}
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                The file is read in this browser. Nothing is saved until you review the matches and click Import.
              </p>
            </div>
          )}

          {step === "review" && parsed && preview && (
            <div className="flex flex-col gap-3 min-h-0 flex-1">
              <div className="text-sm space-y-1">
                <p>
                  Years {parsed.years[0]}–{parsed.years[parsed.years.length - 1]} · {parsed.serviceDates.length} service
                  dates ({firstDate} to {lastDate}), {preview.existingServiceDates} of which already exist in the app.
                </p>
                <p>
                  {rows.length} names with attendance: <Badge variant="secondary">{summary.matched} matched</Badge>{" "}
                  <Badge variant="outline">{summary.suggested} suggested</Badge>{" "}
                  <Badge variant="destructive">{summary.unmatched} not matched</Badge>
                </p>
                {parsed.warnings.length > 0 && (
                  <details className="text-xs text-muted-foreground">
                    <summary className="cursor-pointer">{parsed.warnings.length} notes about the spreadsheet</summary>
                    <ul className="list-disc pl-5 mt-1">
                      {parsed.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <div className="flex items-center gap-2">
                <Label htmlFor="guest-cutoff" className="font-normal whitespace-nowrap">
                  Names that match no one: create as a guest if fewer than
                </Label>
                <Input
                  id="guest-cutoff"
                  type="number"
                  min={0}
                  className="h-8 w-20"
                  value={guestCutoff}
                  onChange={(e) => changeGuestCutoff(parseInt(e.target.value, 10))}
                />
                <span className="text-sm whitespace-nowrap">services, otherwise as a former member</span>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="only-needs-review"
                  checked={onlyNeedsReview}
                  onCheckedChange={(checked) => setOnlyNeedsReview(checked === true)}
                />
                <Label htmlFor="only-needs-review" className="font-normal cursor-pointer">
                  Show only names that need review ({rows.length - summary.matched})
                </Label>
              </div>
              </div>

              <div className="overflow-auto flex-1 min-h-0 border rounded-md">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-muted">
                    <tr>
                      <th className="text-left px-2 py-1">Name in spreadsheet</th>
                      <th className="text-right px-2 py-1">Services</th>
                      <th className="text-left px-2 py-1">Years</th>
                      <th className="text-left px-2 py-1">Status</th>
                      <th className="text-left px-2 py-1">Member</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      // Candidates first, then everyone else
                      const candidateSet = new Set(row.candidateIds);
                      return (
                        <tr key={row.key} className="border-t">
                          <td className="px-2 py-1">{row.name}</td>
                          <td className="px-2 py-1 text-right tabular-nums">{row.dates.length}</td>
                          <td className="px-2 py-1 whitespace-nowrap">
                            {row.dates[0].slice(0, 4)}–{row.dates[row.dates.length - 1].slice(0, 4)}
                          </td>
                          <td className="px-2 py-1">
                            {row.status === "matched" ? (
                              <Badge variant="secondary">Matched</Badge>
                            ) : row.status === "suggested" ? (
                              <Badge variant="outline">Suggested</Badge>
                            ) : (
                              <Badge variant="destructive">Not matched</Badge>
                            )}
                            {row.memberId && duplicateMemberIds.has(row.memberId) && (
                              <Badge variant="outline" className="ml-1">Same member as another name</Badge>
                            )}
                            {NEW_PERSON.has(row.memberId) && row.recent && (
                              <Badge
                                variant="outline"
                                className="ml-1 border-amber-500 text-amber-700"
                                title="Attended within the last year of the spreadsheet. If they're a current member, pick them instead."
                              >
                                Attended recently: check
                              </Badge>
                            )}
                          </td>
                          <td className="px-2 py-1">
                            <select
                              className="w-full rounded-md border bg-background px-2 py-1 text-sm"
                              value={row.memberId}
                              onChange={(e) => setMember(row.key, e.target.value)}
                              aria-label={`Member for ${row.name}`}
                            >
                              <option value={SKIP}>— Don&apos;t import —</option>
                              {row.canCreateFormer && (
                                <>
                                  <option value={FORMER}>+ Create as former member</option>
                                  <option value={GUEST}>+ Create as guest</option>
                                </>
                              )}
                              {row.candidateIds.length > 0 && (
                                <optgroup label="Possible matches">
                                  {row.candidateIds.map((id) => (
                                    <option key={id} value={id}>
                                      {memberLabels.get(id)}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <optgroup label="All members">
                                {preview.members
                                  .filter((m) => !candidateSet.has(m.id))
                                  .map((m) => (
                                    <option key={m.id} value={m.id}>
                                      {m.label}
                                    </option>
                                  ))}
                              </optgroup>
                            </select>
                          </td>
                        </tr>
                      );
                    })}
                    {visibleRows.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-2 py-6 text-center text-muted-foreground">
                          Every name matched a member.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <p className="text-sm">
                Will import <strong>{summary.records.toLocaleString()}</strong> attendance records for{" "}
                <strong>{summary.included}</strong> names across <strong>{summary.dates}</strong> service dates.{" "}
                {(summary.formers > 0 || summary.guests > 0) && (
                  <>
                    New records: <strong>{summary.formers}</strong> former members and{" "}
                    <strong>{summary.guests}</strong> guests (inactive, not counted as members
                    {summary.recentNew > 0 && (
                      <>
                        ; <span className="text-amber-700">{summary.recentNew} attended recently, so check them</span>
                      </>
                    )}
                    ).{" "}
                  </>
                )}
                {summary.skipped > 0 && `${summary.skipped} names will be skipped. `}
                Missing services are created (Sundays as Divine Service). Records already in the app are left as they are.
              </p>
            </div>
          )}

          {step === "done" && result && (
            <div className="space-y-2 text-sm">
              <p className="font-medium">Import complete.</p>
              <ul className="list-disc pl-5">
                <li>{result.recordsCreated.toLocaleString()} attendance records added</li>
                <li>{result.recordsAlreadyPresent.toLocaleString()} were already in the app and left unchanged</li>
                <li>{result.servicesCreated} services created</li>
                <li>
                  {result.membersImported} people, including {result.formerMembersCreated} former members and{" "}
                  {result.guestsCreated} guests created
                </li>
              </ul>
            </div>
          )}

          <DialogFooter>
            {step === "review" && (
              <>
                <Button variant="outline" className="cursor-pointer" disabled={!!busy} onClick={reset}>
                  Start Over
                </Button>
                <Button className="cursor-pointer" disabled={!!busy || summary.records === 0} onClick={onImport}>
                  {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                  {busy ?? `Import ${summary.records.toLocaleString()} Records`}
                </Button>
              </>
            )}
            {step === "done" && (
              <Button className="cursor-pointer" onClick={() => setOpen(false)}>
                Close
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
