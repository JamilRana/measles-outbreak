import type { SheetData, Value } from "write-excel-file/node";

function toCellValue(val: unknown): Value {
  if (typeof val === "number" || typeof val === "boolean" || val instanceof Date) {
    return val;
  }
  return val == null ? "" : String(val);
}

/**
 * Convert an array of flat record objects into `write-excel-file` SheetData
 * with a bold header row.
 */
export function recordsToSheetData(records: Record<string, unknown>[]): SheetData {
  if (records.length === 0) return [];
  const headers = Object.keys(records[0]);
  return [
    headers.map((h) => ({ value: h, fontWeight: "bold" as const })),
    ...records.map((row) => headers.map((h) => ({ value: toCellValue(row[h]) }))),
  ];
}

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return "";
  const str = String(val);
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serialize an array of flat record objects to a UTF-8 CSV Buffer.
 */
export function recordsToCsvBuffer(records: Record<string, unknown>[]): Buffer {
  if (records.length === 0) return Buffer.from("");
  const headers = Object.keys(records[0]);
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...records.map((row) => headers.map((h) => escapeCsvCell(row[h])).join(",")),
  ];
  return Buffer.from(lines.join("\n"), "utf8");
}

/**
 * Parse RFC-4180 CSV text into a 2D array of string cells.
 */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = "";
  let inQuotes = false;

  const clean = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentCell);
      currentCell = "";
    } else if (ch === "\r" && next === "\n") {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
      i++;
    } else if (ch === "\n" || ch === "\r") {
      currentRow.push(currentCell);
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell);
    rows.push(currentRow);
  }

  return rows;
}
