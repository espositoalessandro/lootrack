import { Injectable } from "@angular/core";
import {
  GoogleApiError,
  GoogleSheetsDataError,
  GoogleSheetsWriteConflictError,
} from "./google-sheets.errors";
import type {
  RemoteSyncRecord,
  RemoteSyncSnapshot,
  SyncEntityType,
  SyncMutation,
  SyncPushRequest,
  SyncPushResult,
} from "../../models/models";
import {
  buildTable,
  CATEGORY_HEADERS,
  CURRENT_SCHEMA,
  GoogleSheetCell,
  MAX_SHEET_ID,
  parseEntity,
  parseWorkbook,
  recordKey,
  SUBCATEGORY_HEADERS,
  toRemoteRecord,
  TRANSACTION_HEADERS,
  WorkbookSnapshot,
  WorkbookVersion,
  WRITE_GUARD_KEY,
  WRITE_GUARD_TITLE,
} from "./google-sheets.schema";

const SHEETS_API_BASE_URL = "https://sheets.googleapis.com/v4/spreadsheets";

interface GoogleApiErrorResponse {
  error?: { code?: number; message?: string; status?: string };
}

interface SheetProperties {
  sheetId: number;
  title: string;
  hidden?: boolean;
  gridProperties?: { rowCount: number; columnCount: number };
}

interface GoogleSpreadsheetResponse {
  spreadsheetId?: string;
  sheets?: { properties: SheetProperties }[];
}

interface GoogleBatchGetValuesResponse {
  valueRanges?: { values?: GoogleSheetCell[][] }[];
}

export interface CreatedGoogleSpreadsheet {
  spreadsheetId: string;
}

class WorkbookChangedError extends Error {}

function matchesExpectedRemote(current: RemoteSyncRecord | undefined, mutation: SyncMutation): boolean {
  return current
    ? current.revision === mutation.expectedRevision && current.mutationId === mutation.expectedMutationId
    : mutation.expectedRevision === null && mutation.expectedMutationId === null;
}

function rowData(rows: GoogleSheetCell[][]) {
  return rows.map((row) => ({
    values: row.map((value) => ({
      userEnteredValue: typeof value === "number" ? { numberValue: value }
        : typeof value === "boolean" ? { boolValue: value } : { stringValue: value },
    })),
  }));
}

function updateCells(sheetId: number, rows: GoogleSheetCell[][], startRowIndex = 0) {
  return {
    updateCells: {
      range: {
        sheetId, startRowIndex, startColumnIndex: 0,
        endRowIndex: startRowIndex + rows.length,
        endColumnIndex: rows[0].length,
      },
      rows: rowData(rows),
      fields: "userEnteredValue",
    },
  };
}

@Injectable({ providedIn: "root" })
export class GoogleSheetsClient {
  async createLootrackSpreadsheet(accessToken: string): Promise<CreatedGoogleSpreadsheet> {
    const sheet = (sheetId: number, title: string, rows: GoogleSheetCell[][], hidden = false) => ({
      properties: { sheetId, title, hidden, gridProperties: { rowCount: 1000, columnCount: Math.max(rows[0].length, 2), frozenRowCount: 1 } },
      data: [{ startRow: 0, startColumn: 0, rowData: rowData(rows) }],
    });
    const guardId = 4;
    const spreadsheet = await this.request<GoogleSpreadsheetResponse>(SHEETS_API_BASE_URL, accessToken, {
      method: "POST",
      body: JSON.stringify({
        properties: { title: "Lootrack" },
        sheets: [
          sheet(0, "Transactions", [[...TRANSACTION_HEADERS]]),
          sheet(1, "Categories", [[...CATEGORY_HEADERS]]),
          sheet(2, "Subcategories", [[...SUBCATEGORY_HEADERS]]),
          sheet(3, "_Meta", [["key", "value"], ["appId", "lootrack"], ["schemaVersion", CURRENT_SCHEMA], [WRITE_GUARD_KEY, String(guardId)]], true),
          { properties: { sheetId: guardId, title: WRITE_GUARD_TITLE, hidden: true, gridProperties: { rowCount: 1, columnCount: 1 } } },
        ],
      }),
    });
    if (!spreadsheet.spreadsheetId) throw new GoogleSheetsDataError("Google created the spreadsheet without returning its ID");
    return { spreadsheetId: spreadsheet.spreadsheetId };
  }

  async validateLootrackSpreadsheet(accessToken: string, spreadsheetId: string): Promise<void> {
    const { version } = await this.readWorkbook(accessToken, spreadsheetId);
    const sheets = await this.readSheetProperties(accessToken, spreadsheetId);
    this.assertGuard(sheets, version);
  }

  async readLootrackSnapshot(accessToken: string, spreadsheetId: string): Promise<RemoteSyncSnapshot> {
    const { records } = await this.readWorkbook(accessToken, spreadsheetId);
    return { records };
  }

  private async readWorkbook(accessToken: string, spreadsheetId: string): Promise<WorkbookSnapshot> {
    const url = new URL(`${this.spreadsheetURL(spreadsheetId)}/values:batchGet`);
    for (const range of ["'Transactions'", "Categories!A1:I", "Subcategories!A1:H", "_Meta!A1:B"]) {
      url.searchParams.append("ranges", range);
    }
    url.searchParams.set("majorDimension", "ROWS");
    url.searchParams.set("valueRenderOption", "UNFORMATTED_VALUE");
    const response = await this.request<GoogleBatchGetValuesResponse>(url.toString(), accessToken);
    return parseWorkbook((response.valueRanges ?? []).map((range) => range.values ?? []));
  }

  async pushLootrackMutations(accessToken: string, spreadsheetId: string, request: SyncPushRequest): Promise<SyncPushResult> {
    if (!request.mutations.length) return { records: [] };

    // Retry only confirmed guard contention, not lost responses.
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.pushOnce(accessToken, spreadsheetId, request);
      } catch (error) {
        if (!(error instanceof WorkbookChangedError) || attempt >= 2) throw error;
      }
    }
  }

  private async pushOnce(accessToken: string, spreadsheetId: string, request: SyncPushRequest): Promise<SyncPushResult> {
    const { records, version } = await this.readWorkbook(accessToken, spreadsheetId);
    const byKey = new Map(records.map((record) => [recordKey(record.entityType, record.entityId), record]));
    const affected = new Map<string, RemoteSyncRecord>();
    const changed = new Set<SyncEntityType>();
    const lastApplied = new Map<string, number>();
    request.mutations.forEach((mutation, index) => {
      const key = recordKey(mutation.entityType, mutation.entityId);
      const current = byKey.get(key);
      if (current?.mutationId === mutation.mutationId && current.revision === (mutation.expectedRevision ?? 0) + 1) {
        lastApplied.set(key, index);
      }
    });

    for (const [index, mutation] of request.mutations.entries()) {
      const key = recordKey(mutation.entityType, mutation.entityId);
      const current = byKey.get(key);
      if (index <= (lastApplied.get(key) ?? -1)) {
        affected.set(key, current!);
        continue;
      }
      if (!matchesExpectedRemote(current, mutation)) {
        throw new GoogleSheetsWriteConflictError(mutation.entityType, mutation.entityId);
      }
      const entity = parseEntity(mutation.entityType, mutation.payloadJson, key);
      const next = toRemoteRecord(mutation.entityType, entity);
      if (next.entityId !== mutation.entityId || next.mutationId !== mutation.mutationId ||
        next.revision !== (mutation.expectedRevision ?? 0) + 1 || next.operation !== mutation.operation) {
        throw new GoogleSheetsDataError(`${key}: inconsistent mutation payload`);
      }
      byKey.set(key, next);
      affected.set(key, next);
      changed.add(mutation.entityType);
    }
    if (changed.size) {
      if (version.schema === "4") changed.add("transaction");
      await this.writeWorkbook(accessToken, spreadsheetId, [...byKey.values()], changed, version);
    }
    return { records: [...affected.values()] };
  }

  private async readSheetProperties(accessToken: string, spreadsheetId: string): Promise<SheetProperties[]> {
    const url = new URL(this.spreadsheetURL(spreadsheetId));
    url.searchParams.set("fields", "sheets(properties(sheetId,title,hidden,gridProperties(rowCount,columnCount)))");
    const response = await this.request<GoogleSpreadsheetResponse>(url.toString(), accessToken);
    if (!response.sheets) throw new GoogleSheetsDataError("Missing sheet properties");
    return response.sheets.map((sheet) => sheet.properties);
  }

  private assertGuard(sheets: SheetProperties[], version: WorkbookVersion): SheetProperties | undefined {
    const guard = sheets.find((sheet) => sheet.title === WRITE_GUARD_TITLE);
    if ((guard?.sheetId ?? null) !== version.guardSheetId) throw new WorkbookChangedError("Workbook changed during synchronization");
    if (guard && (!guard.hidden || guard.gridProperties?.rowCount !== 1 || guard.gridProperties.columnCount !== 1)) {
      throw new GoogleSheetsDataError("Invalid Lootrack write guard");
    }
    return guard;
  }

  private async writeWorkbook(
    accessToken: string,
    spreadsheetId: string,
    records: RemoteSyncRecord[],
    changed: Set<SyncEntityType>,
    version: WorkbookVersion,
  ): Promise<void> {
    const sheets = await this.readSheetProperties(accessToken, spreadsheetId);
    const guard = this.assertGuard(sheets, version);
    const ids = new Set(sheets.map((sheet) => sheet.sheetId));
    let nextId = (version.guardSheetId ?? -1) + 1;
    while (ids.has(nextId)) nextId++;
    if (nextId > MAX_SHEET_ID) throw new GoogleSheetsDataError("No available Lootrack write guard ID");

    const requests: object[] = [];
    if (guard) requests.push({ deleteSheet: { sheetId: guard.sheetId } });
    requests.push({
      addSheet: { properties: { sheetId: nextId, title: WRITE_GUARD_TITLE, hidden: true, gridProperties: { rowCount: 1, columnCount: 1 } } },
    });

    const tableNames = { transaction: "Transactions", category: "Categories", subcategory: "Subcategories" } as const;
    for (const type of changed) {
      const rows = buildTable(type, records);
      const sheet = sheets.find((item) => item.title === tableNames[type]);
      if (!sheet?.gridProperties) throw new GoogleSheetsDataError(`Missing ${tableNames[type]} grid`);
      this.expandGrid(requests, sheet, rows.length, rows[0].length);
      requests.push(updateCells(sheet.sheetId, rows));
    }
    const meta = sheets.find((sheet) => sheet.title === "_Meta");
    if (!meta?.gridProperties) throw new GoogleSheetsDataError("Missing _Meta grid");
    this.expandGrid(requests, meta, Math.max(version.schemaRow, version.guardRow) + 1, 2);
    if (version.schema !== CURRENT_SCHEMA) {
      requests.push(updateCells(meta.sheetId, [["schemaVersion", CURRENT_SCHEMA]], version.schemaRow));
    }
    requests.push(updateCells(meta.sheetId, [[WRITE_GUARD_KEY, String(nextId)]], version.guardRow));

    try {
      // Google Sheets applies the guard rotation and all cell writes atomically.
      await this.request<unknown>(`${this.spreadsheetURL(spreadsheetId)}:batchUpdate`, accessToken, {
        method: "POST", body: JSON.stringify({ requests }),
      });
    } catch (error) {
      if (error instanceof GoogleApiError && (error.status === 400 || error.status === 409)) {
        const latest = await this.readSheetProperties(accessToken, spreadsheetId).catch(() => null);
        if (latest && (latest.find((sheet) => sheet.title === WRITE_GUARD_TITLE)?.sheetId ?? null) !== version.guardSheetId) {
          throw new WorkbookChangedError("Workbook changed during synchronization");
        }
      }
      throw error;
    }
  }

  private expandGrid(requests: object[], sheet: SheetProperties, rows: number, columns: number): void {
    const grid = sheet.gridProperties!;
    for (const [dimension, length] of [
      ["ROWS", rows - grid.rowCount], ["COLUMNS", columns - grid.columnCount],
    ] as const) {
      if (length > 0) requests.push({ appendDimension: { sheetId: sheet.sheetId, dimension, length } });
    }
  }

  private spreadsheetURL(spreadsheetId: string): string {
    return `${SHEETS_API_BASE_URL}/${encodeURIComponent(spreadsheetId)}`;
  }

  private async request<T>(
    url: string,
    accessToken: string,
    init: RequestInit = {},
  ): Promise<T> {
    const response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });

    if (!response.ok) {
      const error = await this.readError(response);

      throw new GoogleApiError(
        error.error?.message ??
          `Google Sheets request failed with status ${response.status}`,
        response.status,
        error.error?.status ?? null,
      );
    }

    return (await response.json()) as T;
  }

  private async readError(response: Response): Promise<GoogleApiErrorResponse> {
    try {
      return (await response.json()) as GoogleApiErrorResponse;
    } catch {
      return {};
    }
  }

}
