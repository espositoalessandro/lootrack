import type {
  Category,
  Entity,
  RemoteEntity,
  RemoteSyncRecord,
  Subcategory,
  SyncEntityType,
  Transaction,
  TransactionType,
} from "../../models/models";
import { currencyDigits, normalizeTags } from "../../models/currency";
import { GoogleSheetsDataError } from "./google-sheets.errors";

export type GoogleSheetCell = string | number | boolean;
export type SheetSchema = "4" | "5" | "6";
export const CURRENT_SCHEMA = "6";
export const WRITE_GUARD_TITLE = "_LootrackWriteGuard";
export const WRITE_GUARD_KEY = "writeGuardSheetId";
export const MAX_SHEET_ID = 2_147_483_647;
const MAX_NUMERIC_AMOUNT = 999_999_999_999_999;

const LEGACY_TRANSACTION_HEADERS = [
  "id", "type", "amountInCents", "description", "occurredOn", "categoryId",
  "subcategoryId", "tags", "createdAt", "updatedAt", "deletedAt",
  "revision", "lastMutationId",
] as const;

export const TRANSACTION_HEADERS = [
  "id", "type", "amount", "description", "occurredOn", "categoryId",
  "subcategoryId", "tags", "createdAt", "updatedAt", "deletedAt",
  "revision", "lastMutationId", "currencyCode",
] as const;

export const CATEGORY_HEADERS = [
  "id", "type", "name", "note", "createdAt", "updatedAt", "deletedAt",
  "revision", "lastMutationId",
] as const;

export const SUBCATEGORY_HEADERS = [
  "id", "categoryId", "name", "createdAt", "updatedAt", "deletedAt",
  "revision", "lastMutationId",
] as const;

export interface WorkbookVersion {
  schema: SheetSchema;
  schemaRow: number;
  guardSheetId: number | null;
  guardRow: number;
}

export interface WorkbookSnapshot {
  records: RemoteSyncRecord[];
  version: WorkbookVersion;
}

function invalid(context: string, field: string): never {
  throw new GoogleSheetsDataError(`${context}: invalid ${field}`);
}

function assertHeaders(
  actual: readonly GoogleSheetCell[] | undefined,
  expected: readonly string[],
  context: string,
): void {
  if (actual?.length !== expected.length ||
    !expected.every((header, i) => actual[i] === header)) {
    invalid(context, "or unsupported header");
  }
}

export function readWorkbookVersion(rows: GoogleSheetCell[][]): WorkbookVersion {
  assertHeaders(rows[0], ["key", "value"], "_Meta");
  const metadata = new Map<string, { value: string; row: number }>();
  rows.slice(1).forEach((row, i) => {
    const [key, value] = row;
    if (typeof key !== "string" || typeof value !== "string") return;
    if (["appId", "schemaVersion", WRITE_GUARD_KEY].includes(key) && metadata.has(key)) {
      invalid("_Meta", `duplicate ${key}`);
    }
    metadata.set(key, { value, row: i + 1 });
  });
  if (metadata.get("appId")?.value !== "lootrack") {
    throw new GoogleSheetsDataError("Spreadsheet does not belong to Lootrack");
  }
  const schema = metadata.get("schemaVersion")?.value;
  if (schema !== "4" && schema !== "5" && schema !== "6") {
    throw new GoogleSheetsDataError(`Unsupported Lootrack spreadsheet schema: ${schema ?? "unknown"}`);
  }
  const schemaRow = metadata.get("schemaVersion")!.row;
  const guard = metadata.get(WRITE_GUARD_KEY);
  const guardSheetId = guard && /^\d+$/.test(guard.value) ? Number(guard.value) : null;
  if (schema === "6") {
    if (guardSheetId === null || !Number.isSafeInteger(guardSheetId) || guardSheetId > MAX_SHEET_ID) {
      invalid("_Meta", "write guard ID");
    }
  } else if (guard) {
    invalid("_Meta", "unexpected write guard");
  }
  return {
    schema, schemaRow, guardSheetId,
    guardRow: guard?.row ?? Math.max(rows.length, schemaRow + 1),
  };
}

function required(value: unknown, context: string, field: string): string {
  if (typeof value !== "string" || !value.trim()) invalid(context, field);
  return value;
}

function optionalText(value: unknown, context: string, field: string): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") invalid(context, field);
  return value;
}

function uuid(value: unknown, context: string, field: string): string {
  const id = required(value, context, field);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    invalid(context, field);
  }
  return id.toLowerCase();
}

function optionalUUID(value: unknown, context: string, field: string): string | null {
  return value === undefined || value === null || value === "" ? null : uuid(value, context, field);
}

function integer(value: unknown, context: string, field: string, minimum: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum) {
    invalid(context, field);
  }
  return value;
}

function dateOnly(value: unknown, context: string, field: string): string {
  const text = required(value, context, field);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) invalid(context, field);
  const date = new Date(text + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) invalid(context, field);
  return text;
}

function timestamp(value: unknown, context: string, field: string): string {
  const text = required(value, context, field);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return dateOnly(text, context, field) + "T00:00:00.000Z";
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(text)) invalid(context, field);
  dateOnly(text.slice(0, 10), context, field);
  if (!Number.isFinite(Date.parse(text))) invalid(context, field);
  // Preserve the timestamp text, including fractional seconds, on round trips.
  return text;
}

function optionalTimestamp(value: unknown, context: string, field: string): string | null {
  return value === undefined || value === null || value === "" ? null : timestamp(value, context, field);
}

function transactionType(value: unknown, context: string): TransactionType {
  if (value !== "expense" && value !== "income") invalid(context, "type");
  return value;
}

function currency(value: unknown, context: string): string {
  const code = required(value, context, "currencyCode").toUpperCase();
  if (currencyDigits(code) === null) invalid(context, "currencyCode");
  return code;
}

function minorUnits(value: unknown, context: string): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= MAX_NUMERIC_AMOUNT) return value;
  if (typeof value === "string" && /^[+-]?\d+$/.test(value) && Number.isSafeInteger(Number(value))) return Number(value);
  // JavaScript cannot represent all Swift Int64 values exactly. Fail closed.
  return invalid(context, "amount (must be an exactly representable integer)");
}

function metadata(row: readonly GoogleSheetCell[], context: string, offset: number): Entity {
  return {
    id: uuid(row[0], context, "id"),
    createdAt: timestamp(row[offset], context, "createdAt"),
    updatedAt: timestamp(row[offset + 1], context, "updatedAt"),
    deletedAt: optionalTimestamp(row[offset + 2], context, "deletedAt"),
    revision: integer(row[offset + 3], context, "revision", 1),
    lastMutationId: uuid(row[offset + 4], context, "lastMutationId"),
  };
}

export function toRemoteRecord(entityType: SyncEntityType, entity: RemoteEntity): RemoteSyncRecord {
  if (entity.revision === null || entity.lastMutationId === null) invalid(entityType, "sync metadata");
  return {
    entityType, entityId: entity.id,
    operation: entity.deletedAt === null ? "upsert" : "delete",
    revision: entity.revision, mutationId: entity.lastMutationId,
    payloadJson: JSON.stringify(entity),
  };
}

function parseRows(
  rows: GoogleSheetCell[][],
  headers: readonly string[],
  type: SyncEntityType,
  schema: SheetSchema,
): RemoteSyncRecord[] {
  const title = type === "transaction" ? "Transactions" : type === "category" ? "Categories" : "Subcategories";
  assertHeaders(rows[0]?.slice(0, headers.length), headers, title);
  return rows.slice(1).flatMap((raw, index) => {
    const row = raw.slice(0, headers.length);
    if (row.every((value) => value === "")) return [];
    const context = `${title} row ${index + 2}`;
    switch (type) {
      case "transaction": {
        const entity: Transaction = {
          ...metadata(row, context, 8),
          type: transactionType(row[1], context),
          amountInCents: schema === "4" ? integer(row[2], context, "amountInCents", 0) : minorUnits(row[2], context),
          currencyCode: schema === "4" ? "EUR" : currency(row[13], context),
          description: optionalText(row[3], context, "description"),
          occurredOn: dateOnly(row[4], context, "occurredOn"),
          categoryId: optionalUUID(row[5], context, "categoryId"),
          subcategoryId: optionalUUID(row[6], context, "subcategoryId"),
          tags: normalizeTags([optionalText(row[7], context, "tags")]),
        };
        return [toRemoteRecord(type, entity)];
      }
      case "category": {
        const entity: Category = {
          ...metadata(row, context, 4),
          type: transactionType(row[1], context),
          name: required(row[2], context, "name"),
          note: optionalText(row[3], context, "note"),
        };
        return [toRemoteRecord(type, entity)];
      }
      case "subcategory": {
        const entity: Subcategory = {
          ...metadata(row, context, 3),
          categoryId: uuid(row[1], context, "categoryId"),
          name: required(row[2], context, "name"),
        };
        return [toRemoteRecord(type, entity)];
      }
    }
  });
}

export function recordKey(type: SyncEntityType, id: string): string {
  return `${type}:${id}`;
}

export function parseWorkbook(values: GoogleSheetCell[][][]): WorkbookSnapshot {
  if (values.length !== 4) invalid("Workbook", "sheet count");
  const version = readWorkbookVersion(values[3]);
  const records = [
    ...parseRows(values[0], version.schema === "4" ? LEGACY_TRANSACTION_HEADERS : TRANSACTION_HEADERS, "transaction", version.schema),
    ...parseRows(values[1], CATEGORY_HEADERS, "category", version.schema),
    ...parseRows(values[2], SUBCATEGORY_HEADERS, "subcategory", version.schema),
  ];
  const keys = new Set<string>();
  for (const record of records) {
    const key = recordKey(record.entityType, record.entityId);
    if (keys.has(key)) invalid("Workbook", `duplicate entity ${key}`);
    keys.add(key);
  }
  return { records, version };
}

export function parseEntity(type: SyncEntityType, json: string, context: string): RemoteEntity {
  let payload: unknown;
  try { payload = JSON.parse(json); } catch { return invalid(context, "payload JSON"); }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) invalid(context, "payload");
  const value = payload as Record<string, unknown>;
  const common: Entity = {
    id: uuid(value["id"], context, "id"),
    createdAt: timestamp(value["createdAt"], context, "createdAt"),
    updatedAt: timestamp(value["updatedAt"], context, "updatedAt"),
    deletedAt: optionalTimestamp(value["deletedAt"], context, "deletedAt"),
    revision: integer(value["revision"], context, "revision", 1),
    lastMutationId: uuid(value["lastMutationId"], context, "lastMutationId"),
  };
  if (!("deletedAt" in value)) invalid(context, "deletedAt");
  switch (type) {
    case "transaction": {
      const amount = value["amountInCents"];
      const tags = value["tags"];
      if (typeof amount !== "number" || !Number.isSafeInteger(amount)) invalid(context, "amount");
      if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === "string")) invalid(context, "tags");
      if (typeof value["description"] !== "string" || !("categoryId" in value) || !("subcategoryId" in value)) invalid(context, "transaction payload");
      return {
        ...common,
        type: transactionType(value["type"], context),
        amountInCents: amount,
        currencyCode: currency(value["currencyCode"], context),
        description: value["description"],
        occurredOn: dateOnly(value["occurredOn"], context, "occurredOn"),
        categoryId: optionalUUID(value["categoryId"], context, "categoryId"),
        subcategoryId: optionalUUID(value["subcategoryId"], context, "subcategoryId"),
        tags: normalizeTags(tags),
      } satisfies Transaction;
    }
    case "category":
      if (typeof value["note"] !== "string") invalid(context, "note");
      return {
        ...common, type: transactionType(value["type"], context),
        name: required(value["name"], context, "name"), note: value["note"],
      } satisfies Category;
    case "subcategory":
      return {
        ...common, categoryId: uuid(value["categoryId"], context, "categoryId"),
        name: required(value["name"], context, "name"),
      } satisfies Subcategory;
  }
}

export function buildTable(type: SyncEntityType, records: readonly RemoteSyncRecord[]): GoogleSheetCell[][] {
  const headers = type === "transaction" ? TRANSACTION_HEADERS : type === "category" ? CATEGORY_HEADERS : SUBCATEGORY_HEADERS;
  const rows = records.filter((record) => record.entityType === type)
    .sort((a, b) => a.entityId.localeCompare(b.entityId))
    .map((record): GoogleSheetCell[] => {
      const entity = parseEntity(type, record.payloadJson, `${type} ${record.entityId}`);
      if (entity.id !== record.entityId || entity.revision !== record.revision ||
        entity.lastMutationId !== record.mutationId ||
        (entity.deletedAt === null ? "upsert" : "delete") !== record.operation) {
        invalid(type, "record metadata");
      }
      const tail = [entity.createdAt, entity.updatedAt, entity.deletedAt ?? "", record.revision, record.mutationId];
      switch (type) {
        case "transaction": {
          const t = entity as Transaction;
          const amount = Math.abs(t.amountInCents) <= MAX_NUMERIC_AMOUNT ? t.amountInCents : String(t.amountInCents);
          return [t.id, t.type, amount, t.description, t.occurredOn, t.categoryId ?? "",
            t.subcategoryId ?? "", t.tags.join(" "), ...tail, t.currencyCode];
        }
        case "category": {
          const c = entity as Category;
          return [c.id, c.type, c.name, c.note, ...tail];
        }
        case "subcategory": {
          const s = entity as Subcategory;
          return [s.id, s.categoryId, s.name, ...tail];
        }
      }
    });
  return [[...headers], ...rows];
}
