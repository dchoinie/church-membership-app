/**
 * Minimal streaming reader for .xlsx files. Runs in the browser (and in Node 18+), using
 * the built-in DecompressionStream, so large spreadsheets never have to be uploaded.
 *
 * Gives each sheet's rows in order as text cell values, read on demand: a caller can stop
 * early, which matters for sheets with formulas copied down to Excel's last row (a million
 * rows of zeros). Formatting and styles are ignored; a formula cell gives its last
 * calculated value.
 *
 * An .xlsx file is a zip archive of XML parts; only the parts needed are decompressed.
 */

export interface XlsxRow {
  /** Row number, 1-based */
  row: number;
  /** Column letters ("A", "AB") to cell text; empty cells are left out */
  cells: Map<string, string>;
}

export interface XlsxWorkbook {
  sheetNames: string[];
  /** The sheet's rows in order. Stop iterating to stop reading the sheet. */
  rows(sheetName: string): AsyncGenerator<XlsxRow>;
}

interface ZipEntry {
  method: number;
  compressedSize: number;
  dataOffset: number;
}

// Stop reading any single part past this size, as a guard against malicious files
const MAX_PART_BYTES = 300 * 1024 * 1024;

function readZipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();

  // Find the end-of-central-directory record, searching back from the end
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("This doesn't look like an .xlsx file");

  const entryCount = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries = new Map<string, ZipEntry>();

  for (let i = 0; i < entryCount; i++) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("This doesn't look like an .xlsx file");
    }
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;

    if (compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new Error("This spreadsheet is too large to import");
    }
    if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      throw new Error("This doesn't look like an .xlsx file");
    }
    const localNameLength = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLength = view.getUint16(localHeaderOffset + 28, true);
    entries.set(name, {
      method,
      compressedSize,
      dataOffset: localHeaderOffset + 30 + localNameLength + localExtraLength,
    });
  }

  return entries;
}

/** A zip part's text, decompressed as it is read */
async function* partText(bytes: Uint8Array, entry: ZipEntry): AsyncGenerator<string> {
  const data = bytes.slice(entry.dataOffset, entry.dataOffset + entry.compressedSize);
  let stream: ReadableStream<Uint8Array> = new Blob([data]).stream();
  if (entry.method === 8) {
    stream = stream.pipeThrough(new DecompressionStream("deflate-raw") as unknown as TransformStream<Uint8Array, Uint8Array>);
  } else if (entry.method !== 0) {
    throw new Error("This spreadsheet uses a compression this import doesn't support");
  }

  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_PART_BYTES) throw new Error("This spreadsheet is too large to import");
      yield decoder.decode(value, { stream: true });
    }
    const rest = decoder.decode();
    if (rest) yield rest;
  } finally {
    // Stops decompressing when the caller stops early
    await reader.cancel().catch(() => {});
  }
}

async function wholePart(bytes: Uint8Array, entry: ZipEntry | undefined): Promise<string | undefined> {
  if (!entry) return undefined;
  let text = "";
  for await (const chunk of partText(bytes, entry)) text += chunk;
  return text;
}

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "quot") return '"';
    if (lower === "apos") return "'";
    const code = lower.startsWith("#x") ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : match;
  });
}

/** Text of all <t> elements inside a fragment (handles rich text runs) */
function textOf(fragment: string): string {
  let result = "";
  for (const match of fragment.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) {
    result += decodeXml(match[1]);
  }
  return result;
}

function attribute(attrs: string, name: string): string | undefined {
  const match = attrs.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return match ? decodeXml(match[1]) : undefined;
}

function parseRow(rowXml: string, sharedStrings: string[]): XlsxRow | null {
  const rowAttrs = rowXml.match(/^<row\b([^>]*)>/)?.[1] ?? "";
  const rowNumber = parseInt(attribute(rowAttrs, "r") ?? "", 10);
  const cells = new Map<string, string>();
  let fallbackRow = rowNumber;

  for (const cell of rowXml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const refMatch = attribute(cell[1], "r")?.match(/^([A-Z]+)(\d+)$/);
    if (!refMatch) continue;
    fallbackRow = parseInt(refMatch[2], 10);
    const type = attribute(cell[1], "t");
    const body = cell[2] ?? "";
    const rawValue = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];

    let value: string;
    if (type === "s") value = rawValue !== undefined ? (sharedStrings[parseInt(rawValue, 10)] ?? "") : "";
    else if (type === "inlineStr") value = textOf(body);
    else value = rawValue !== undefined ? decodeXml(rawValue) : "";

    if (value !== "") cells.set(refMatch[1], value);
  }

  const row = Number.isFinite(rowNumber) ? rowNumber : fallbackRow;
  return Number.isFinite(row) ? { row, cells } : null;
}

export async function openXlsx(data: ArrayBuffer | Uint8Array): Promise<XlsxWorkbook> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const entries = readZipDirectory(bytes);

  const workbook = await wholePart(bytes, entries.get("xl/workbook.xml"));
  const workbookRels = await wholePart(bytes, entries.get("xl/_rels/workbook.xml.rels"));
  if (!workbook || !workbookRels) throw new Error("This doesn't look like an .xlsx file");

  const sharedStringsXml = await wholePart(bytes, entries.get("xl/sharedStrings.xml"));
  const sharedStrings = sharedStringsXml
    ? Array.from(sharedStringsXml.matchAll(/<si>([\s\S]*?)<\/si>/g), (m) => textOf(m[1]))
    : [];

  const relTargets = new Map<string, string>();
  for (const match of workbookRels.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
    const id = attribute(match[1], "Id");
    const target = attribute(match[1], "Target");
    if (id && target) relTargets.set(id, target);
  }

  const sheetParts = new Map<string, string>();
  for (const match of workbook.matchAll(/<sheet\b([^>]*?)\/?>/g)) {
    const name = attribute(match[1], "name");
    const relId = attribute(match[1], "r:id");
    const target = relId ? relTargets.get(relId) : undefined;
    if (!name || !target) continue;
    sheetParts.set(name, target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`);
  }

  return {
    sheetNames: Array.from(sheetParts.keys()),
    async *rows(sheetName: string) {
      const path = sheetParts.get(sheetName);
      const entry = path ? entries.get(path) : undefined;
      if (!entry) return;

      // Pull complete <row>...</row> elements out of the text as it streams in
      let buffer = "";
      for await (const chunk of partText(bytes, entry)) {
        buffer += chunk;
        let position = 0;
        while (true) {
          const start = buffer.indexOf("<row", position);
          if (start < 0) {
            // Keep a few characters in case "<row" is split across chunks
            position = Math.max(position, buffer.length - 3);
            break;
          }
          const tagEnd = buffer.indexOf(">", start);
          if (tagEnd < 0) {
            position = start;
            break;
          }
          let end: number;
          if (buffer[tagEnd - 1] === "/") {
            end = tagEnd + 1; // empty row: <row r="5"/>
          } else {
            const close = buffer.indexOf("</row>", tagEnd);
            if (close < 0) {
              position = start;
              break;
            }
            end = close + "</row>".length;
          }
          const row = parseRow(buffer.slice(start, end), sharedStrings);
          position = end;
          if (row) yield row;
        }
        // Keep only the unfinished part
        buffer = buffer.slice(position);
      }
    },
  };
}

/** Column letters to a 1-based index ("A" -> 1, "AB" -> 28), for ordering columns */
export function columnIndex(column: string): number {
  let index = 0;
  for (const char of column) index = index * 26 + (char.charCodeAt(0) - 64);
  return index;
}
