import { columnIndex, type XlsxWorkbook } from "@/lib/xlsx-reader";

/**
 * Reads a yearly attendance workbook, the kind churches kept before using the app:
 * one sheet per year (named "2024", "2025", ...), one row per person ("Last, First" in
 * column A), and a header row with month labels ("Jn", "Fb", "Mar", ...) each followed by
 * the day numbers of that month's services. A 1 under a date means the person attended.
 * Other columns (totals, flags, birth year) are ignored.
 */

export interface ParsedPerson {
  /** Normalized name, used to match and to key mappings */
  key: string;
  /** Name as written in the sheet (first occurrence) */
  name: string;
  /** Dates attended, YYYY-MM-DD */
  dates: string[];
}

export interface ParsedAttendanceHistory {
  years: number[];
  serviceDates: string[];
  people: ParsedPerson[];
  warnings: string[];
}

// Month labels, in any of the usual abbreviations. "Jn" is used for both January and June,
// so months are counted in order across the header rather than read from the label alone.
const MONTH_LABEL = /^(jan(uary)?|ja|jn|feb(ruary)?|fb|fe|mar(ch)?|mr|apr(il)?|ap|may|my|june?|ju|july?|jl|aug(ust)?|ag|au|sept?(ember)?|sp|se|oct(ober)?|oc|nov(ember)?|nv|no|dec(ember)?|dc|de)\.?$/i;

const isFooterName = (name: string) => /^(#|total|count|number of|no\. of)/i.test(name);

// After this many rows in a row without a name, the list is over (some sheets have
// formulas copied down to Excel's last row)
const MAX_BLANK_ROWS = 50;

export function normalizeText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9.,()\-\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function personKey(name: string): string {
  return normalizeText(name).replace(/\s*,\s*/g, ", ");
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

// Which months a heading can mean. "Jn" is used for both January and June; "Ju" for June or July.
const MONTH_CANDIDATES: Array<[RegExp, number[]]> = [
  [/^jan(uary)?$|^ja$/, [1]],
  [/^jn$/, [1, 6]],
  [/^feb(ruary)?$|^fb$|^fe$/, [2]],
  [/^mar(ch)?$|^mr$/, [3]],
  [/^apr(il)?$|^ap$/, [4]],
  [/^may$|^my$/, [5]],
  [/^june?$/, [6]],
  [/^ju$/, [6, 7]],
  [/^july?$|^jl$/, [7]],
  [/^aug(ust)?$|^ag$|^au$/, [8]],
  [/^sept?(ember)?$|^sp$|^se$/, [9]],
  [/^oct(ober)?$|^oc$/, [10]],
  [/^nov(ember)?$|^nv$|^no$/, [11]],
  [/^dec(ember)?$|^dc$|^de$/, [12]],
];

/** The month a heading means: the first of its possible months after the current month */
function monthForLabel(label: string, currentMonth: number): number | null {
  const normalized = label.toLowerCase().replace(/\.$/, "");
  const entry = MONTH_CANDIDATES.find(([pattern]) => pattern.test(normalized));
  if (!entry) return null;
  const candidates = entry[1];
  return candidates.find((m) => m > currentMonth) ?? candidates[candidates.length - 1];
}

/**
 * Map a header row's date columns to dates. Month headings set the month. When a day number
 * goes backwards with no new heading (e.g. January dates continuing after December), the
 * dates move on to the next month, into the next year after December.
 */
function readHeader(
  sheetName: string,
  year: number,
  header: Map<string, string>,
  warnings: string[],
): Map<string, string> {
  const dateColumns = new Map<string, string>();
  // Months counted from the start of the sheet's year: 13 is January of the next year
  let month = 0;
  let lastDay = 0;
  for (const column of Array.from(header.keys()).sort((a, b) => columnIndex(a) - columnIndex(b))) {
    const label = header.get(column)!.trim();
    if (MONTH_LABEL.test(label)) {
      const labelled = month <= 12 ? monthForLabel(label, month) : null;
      // A heading never moves the month backwards. It can name the current month when dates
      // already ran on into it without a heading.
      month = labelled !== null && labelled >= month ? labelled : month + 1;
      lastDay = 0;
      continue;
    }
    if (month === 0 || !/^\d{1,2}(\.0+)?$/.test(label)) continue;
    const day = parseInt(label, 10);

    if (day < lastDay) {
      month += 1;
      warnings.push(
        `${sheetName}: column ${column} (day ${day}) comes after day ${lastDay} with no month heading; read as the next month`,
      );
    }
    if (month > 14) {
      warnings.push(`${sheetName}: dates from column ${column} onward couldn't be placed and were ignored`);
      break;
    }

    const actualYear = year + Math.floor((month - 1) / 12);
    const actualMonth = ((month - 1) % 12) + 1;
    const date = new Date(actualYear, actualMonth - 1, day);
    if (day < 1 || date.getMonth() !== actualMonth - 1) {
      warnings.push(`${sheetName}: skipped column ${column} (day ${day} isn't a date in month ${actualMonth})`);
      continue;
    }
    lastDay = day;
    // Two columns with the same date (e.g. two Christmas Eve services) count as one service
    dateColumns.set(column, `${actualYear}-${pad(actualMonth)}-${pad(day)}`);
  }
  if (month > 0 && month < 12) {
    warnings.push(`${sheetName}: found only ${month} months of dates; check this year's month headings`);
  }
  return dateColumns;
}

export async function parseAttendanceWorkbook(workbook: XlsxWorkbook): Promise<ParsedAttendanceHistory> {
  const warnings: string[] = [];
  const people = new Map<string, { key: string; name: string; dates: Set<string> }>();
  const serviceDates = new Set<string>();
  const years: number[] = [];

  for (const sheetName of workbook.sheetNames) {
    const yearMatch = sheetName.trim().match(/^(\d{4})$/);
    if (!yearMatch) {
      warnings.push(`Skipped sheet "${sheetName}": its name isn't a year`);
      continue;
    }
    const year = parseInt(yearMatch[1], 10);

    let dateColumns: Map<string, string> | null = null;
    let blankRows = 0;

    for await (const { row, cells } of workbook.rows(sheetName)) {
      if (!dateColumns) {
        // The header is the first row with month headings
        if (Array.from(cells.values()).some((v) => MONTH_LABEL.test(v.trim()))) {
          dateColumns = readHeader(sheetName, year, cells, warnings);
          if (dateColumns.size === 0) break;
        }
        continue;
      }

      const name = (cells.get("A") ?? "").trim();
      if (!name) {
        if (++blankRows >= MAX_BLANK_ROWS) break;
        continue;
      }
      blankRows = 0;
      if (isFooterName(name)) break;
      if (!name.includes(",")) {
        warnings.push(`${sheetName} row ${row}: skipped "${name}" (expected "Last, First")`);
        continue;
      }

      const key = personKey(name);
      const person = people.get(key) ?? { key, name, dates: new Set<string>() };
      for (const [column, date] of dateColumns) {
        const value = parseFloat(cells.get(column) ?? "");
        if (Number.isFinite(value) && value > 0) {
          person.dates.add(date);
          serviceDates.add(date);
        }
      }
      people.set(key, person);
    }

    if (!dateColumns || dateColumns.size === 0) {
      warnings.push(`Skipped sheet "${sheetName}": no month headings or service dates found`);
      continue;
    }
    years.push(year);
  }

  return {
    years: years.sort((a, b) => a - b),
    serviceDates: Array.from(serviceDates).sort(),
    people: Array.from(people.values())
      .map((p) => ({ key: p.key, name: p.name, dates: Array.from(p.dates).sort() }))
      .sort((a, b) => a.key.localeCompare(b.key)),
    warnings,
  };
}

// ---------------------------------------------------------------------------
// Matching sheet names to member records
// ---------------------------------------------------------------------------

export interface MatchableMember {
  id: string;
  firstName: string;
  lastName: string;
  middleName: string | null;
  preferredName: string | null;
  suffix: string | null;
}

export type MatchStatus = "matched" | "suggested" | "unmatched";

export interface NameMatch {
  status: MatchStatus;
  memberId: string | null;
  candidateIds: string[];
}

const SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);

function words(value: string): string[] {
  return normalizeText(value).replace(/[(),]/g, " ").split(" ").filter(Boolean);
}

/** Edit distance, for catching one-letter spelling differences */
function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

/** How well a sheet word matches a record word: 2 exact, 1 close (abbreviation, nickname, typo), 0 no */
function wordScore(sheetWord: string, recordWord: string): number {
  const abbreviated = sheetWord.endsWith(".");
  const s = sheetWord.replace(/\.$/, "").replace(/-/g, "");
  const r = recordWord.replace(/-/g, "");
  if (!s || !r) return 0;
  if (s === r) return 2;
  if (abbreviated && r.startsWith(s)) return 1;
  // Short forms such as "Doug" for "Douglas"
  if (s.length >= 3 && (r.startsWith(s) || s.startsWith(r)) && Math.min(s.length, r.length) >= 3) return 1;
  if (s.length >= 5 && r.length >= 5 && editDistance(s, r) <= 1) return 1;
  return 0;
}

function bestScore(sheetWords: string[], recordWords: string[]): number {
  let best = 0;
  for (const s of sheetWords) for (const r of recordWords) best = Math.max(best, wordScore(s, r));
  return best;
}

/**
 * Match one "Last, First" name against the church's members. Exact last and first (or
 * preferred) name is "matched"; a single close match is "suggested" for review; anything
 * else is "unmatched" with possible candidates listed.
 */
export function matchName(name: string, members: MatchableMember[]): NameMatch {
  const [lastPart, ...firstParts] = name.split(",");
  // "Burns (Hill)" matches either surname
  const lastWords = words(lastPart);
  const lastJoined = normalizeText(lastPart).replace(/\(.*?\)/g, "").replace(/[\s,]/g, "");
  const allFirstWords = words(firstParts.join(" "));
  const firstWords = allFirstWords.filter((w) => !SUFFIXES.has(w.replace(/\.$/, "")));
  const sheetSuffix = allFirstWords.map((w) => w.replace(/\.$/, "")).find((w) => SUFFIXES.has(w)) ?? "";

  const scored = members.map((member) => {
    const recordLast = words(member.lastName);
    const recordLastJoined = normalizeText(member.lastName).replace(/[\s,]/g, "");
    const lastScore = Math.max(
      bestScore(lastWords, recordLast),
      lastJoined && lastJoined === recordLastJoined ? 2 : 0,
    );
    const recordFirst = [
      ...words(member.firstName),
      ...words(member.preferredName ?? ""),
    ];
    const firstScore = firstWords.length === 0 ? 0 : bestScore(firstWords, recordFirst);
    return { member, lastScore, firstScore };
  });

  let exact = scored.filter((s) => s.lastScore === 2 && s.firstScore === 2);
  // Same name (e.g. father and son): the suffix decides, "Jr" in the sheet or none at all
  if (exact.length > 1) {
    const sameSuffix = exact.filter(
      (s) => normalizeText(s.member.suffix ?? "").replace(/\./g, "") === sheetSuffix,
    );
    if (sameSuffix.length === 1) exact = sameSuffix;
  }
  if (exact.length === 1) return { status: "matched", memberId: exact[0].member.id, candidateIds: [] };

  const close = scored.filter((s) => s.lastScore >= 1 && s.firstScore >= 1);
  if (exact.length === 0 && close.length === 1) {
    return { status: "suggested", memberId: close[0].member.id, candidateIds: [close[0].member.id] };
  }

  // Ambiguous or not found: offer close matches first, then others with the same surname
  const candidates = [
    ...close.sort((a, b) => b.lastScore + b.firstScore - (a.lastScore + a.firstScore)),
    ...scored.filter((s) => s.lastScore >= 1 && s.firstScore === 0),
  ]
    .map((s) => s.member.id)
    .filter((id, index, all) => all.indexOf(id) === index)
    .slice(0, 8);
  return { status: "unmatched", memberId: null, candidateIds: candidates };
}

/** Service type for an imported date: Sundays are divine services; other days are guessed */
export function serviceTypeForDate(date: string): string {
  const [year, month, day] = date.split("-").map((part) => parseInt(part, 10));
  const weekday = new Date(year, month - 1, day).getDay();
  if (weekday === 0) return "divine_service";
  if (month === 12 && (day === 24 || day === 25)) return "festival";
  if (month >= 2 && month <= 4) return "midweek_lent";
  if (month === 12) return "midweek_advent";
  return "festival";
}

const MAX_NAME_LENGTH = 100;

/**
 * Split a sheet name such as "Smith, John Jr." into record fields, for creating a former
 * member. A name in parentheses ("Burns (Hill), Mary") is dropped from the last name.
 * Returns null when there isn't both a last and a first name.
 */
export function nameFieldsFromSheet(
  name: string,
): { firstName: string; lastName: string; suffix: string | null } | null {
  const clean = (value: string) => value.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  const [lastPart, ...firstParts] = name.split(",");
  const lastName = clean(lastPart.replace(/\(.*?\)/g, " ")) || clean(lastPart);
  const firstWords = clean(firstParts.join(" ")).split(" ").filter(Boolean);
  const suffixWord = firstWords.find((w) => SUFFIXES.has(normalizeText(w).replace(/\.$/, "")));
  const firstName = clean(firstWords.filter((w) => w !== suffixWord).join(" "));
  if (!lastName || !firstName) return null;
  return { firstName, lastName, suffix: suffixWord ? suffixWord.replace(/\.$/, "") : null };
}
