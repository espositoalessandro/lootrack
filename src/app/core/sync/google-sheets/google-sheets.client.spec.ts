import { afterEach, describe, expect, it, vi } from "vitest";
import type { Category, Subcategory, Transaction } from "../../models/models";
import { createMutation } from "../mutation";
import { GoogleSheetsClient } from "./google-sheets.client";
import {
  buildTable, CATEGORY_HEADERS, parseWorkbook, SUBCATEGORY_HEADERS,
  TRANSACTION_HEADERS, WRITE_GUARD_KEY, WRITE_GUARD_TITLE,
  type GoogleSheetCell,
} from "./google-sheets.schema";

const now = "2026-12-16T10:00:00.000Z";
const categoryId = "11111111-1111-4111-8111-111111111111";
const subcategoryId = "22222222-2222-4222-8222-222222222222";
const transactionId = "33333333-3333-4333-8333-333333333333";
const mutationId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const metadata = { createdAt: now, updatedAt: now, deletedAt: null, revision: 1, lastMutationId: mutationId };
const category: Category = { ...metadata, id: categoryId, name: "Food", note: "=keep this as text", type: "expense" };
const subcategory: Subcategory = { ...metadata, id: subcategoryId, categoryId, name: "Lunch" };
const transaction: Transaction = {
  ...metadata, id: transactionId, type: "expense", amountInCents: 1234,
  currencyCode: "KWD", description: "=Lunch", occurredOn: "2026-12-16",
  categoryId, subcategoryId, tags: ["Travel", "Food"],
};

function workbook(schema = "6", guard = 10, includeTransaction = true): GoogleSheetCell[][][] {
  const headers: GoogleSheetCell[] = [...TRANSACTION_HEADERS];
  const row: GoogleSheetCell[] = [
    transactionId.toUpperCase(), "expense", 1234, "=Lunch", "2026-12-16",
    categoryId, subcategoryId, "Travel Food", now, now, "", 1, mutationId.toUpperCase(), "KWD",
  ];
  if (schema === "4") {
    headers[2] = "amountInCents";
    headers.pop();
    row.pop();
  }
  const meta = [["key", "value"], ["appId", "lootrack"], ["schemaVersion", schema], ["unrelated", "keep"]];
  if (schema === "6") meta.push([WRITE_GUARD_KEY, String(guard)]);
  return [
    includeTransaction ? [headers, row] : [headers],
    [[...CATEGORY_HEADERS], [categoryId, "expense", "Food", category.note, now, now, "", 1, mutationId]],
    [[...SUBCATEGORY_HEADERS], [subcategoryId, categoryId, "Lunch", now, now, "", 1, mutationId]],
    meta,
  ];
}

function properties(guard: number | null = 10) {
  const sheets = ["Transactions", "Categories", "Subcategories", "_Meta"].map((title, index) => ({
    properties: { title, sheetId: index, gridProperties: { rowCount: 1000, columnCount: index === 0 ? 13 : 10 } },
  }));
  if (guard !== null) {
    sheets.push({ properties: {
      title: WRITE_GUARD_TITLE, sheetId: guard, hidden: true,
      gridProperties: { rowCount: 1, columnCount: 1 },
    } } as typeof sheets[number]);
  }
  return { sheets };
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status });
}

function values(data: GoogleSheetCell[][][]) {
  return json({ valueRanges: data.map((rows) => ({ values: rows })) });
}

function setup() {
  const fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  return { fetchMock, client: new GoogleSheetsClient() };
}

function requestsAt(fetchMock: ReturnType<typeof setup>["fetchMock"], index: number) {
  return JSON.parse(String(fetchMock.mock.calls[index][1]?.body)).requests;
}

afterEach(() => vi.unstubAllGlobals());

describe("native workbook schema", () => {
  it("round trips all three entity types and normalizes UUIDs", () => {
    const { records, version } = parseWorkbook(workbook());
    expect(version).toMatchObject({ schema: "6", guardSheetId: 10, schemaRow: 2, guardRow: 4 });
    expect(records.map((record) => JSON.parse(record.payloadJson))).toEqual([transaction, category, subcategory]);
    const written = [
      buildTable("transaction", records), buildTable("category", records),
      buildTable("subcategory", records), workbook()[3],
    ];
    expect(parseWorkbook(written).records).toEqual(records);
  });

  it("accepts legacy native v4 and v5 but rejects old web v1", () => {
    expect(JSON.parse(parseWorkbook(workbook("4")).records[0].payloadJson)).toMatchObject({ currencyCode: "EUR", amountInCents: 1234 });
    expect(parseWorkbook(workbook("5")).version.guardSheetId).toBeNull();
    expect(() => parseWorkbook(workbook("1"))).toThrow("Unsupported Lootrack spreadsheet schema");
  });

  it("fails closed on missing guard metadata, wrong headers and duplicate UUIDs", () => {
    const noGuard = workbook();
    noGuard[3].pop();
    expect(() => parseWorkbook(noGuard)).toThrow("write guard");
    const wrong = workbook();
    wrong[1][0][3] = "description";
    expect(() => parseWorkbook(wrong)).toThrow("header");
    const duplicate = workbook();
    duplicate[0].push([...duplicate[0][1]]);
    expect(() => parseWorkbook(duplicate)).toThrow("duplicate entity");
  });

  it("preserves exact large amounts as text and rejects unsafe integers", () => {
    const data = workbook();
    data[0][1][2] = "1000000000000000";
    const records = parseWorkbook(data).records;
    expect(buildTable("transaction", records)[1][2]).toBe("1000000000000000");
    data[0][1][2] = "9007199254740993";
    expect(() => parseWorkbook(data)).toThrow("exactly representable");
  });

  it("preserves tombstones and rejects invalid currency and dates", () => {
    const data = workbook();
    data[0][1][10] = now;
    expect(parseWorkbook(data).records[0].operation).toBe("delete");
    data[0][1][13] = "ZZZ";
    expect(() => parseWorkbook(data)).toThrow("currencyCode");
    data[0][1][13] = "EUR";
    data[0][1][4] = "2026-02-31";
    expect(() => parseWorkbook(data)).toThrow("occurredOn");
  });
});

describe("guarded Sheets writes", () => {
  it("creates a v6 workbook with a hidden 1x1 guard and all tables", async () => {
    const { fetchMock, client } = setup();
    fetchMock.mockResolvedValueOnce(json({ spreadsheetId: "created" }));
    expect(await client.createLootrackSpreadsheet("token")).toEqual({ spreadsheetId: "created" });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.sheets.map((sheet: { properties: { title: string } }) => sheet.properties.title))
      .toEqual(["Transactions", "Categories", "Subcategories", "_Meta", WRITE_GUARD_TITLE]);
    expect(body.sheets[4].properties).toMatchObject({ sheetId: 4, hidden: true, gridProperties: { rowCount: 1, columnCount: 1 } });
  });

  it("writes the new guard, metadata and affected table in one atomic batch", async () => {
    const { fetchMock, client } = setup();
    const next = createMutation<Transaction>({
      previousEntity: transaction, nextEntityData: { ...transaction, description: "=New description" },
      entityType: "transaction", operation: "upsert", timestamp: now,
    });
    fetchMock.mockResolvedValueOnce(values(workbook()))
      .mockResolvedValueOnce(json(properties()))
      .mockResolvedValueOnce(json({}));
    const result = await client.pushLootrackMutations("token", "book", { mutations: [next.mutation] });
    expect(result.records[0].mutationId).toBe(next.mutation.mutationId);
    expect(String(fetchMock.mock.calls[2][0])).toMatch(/\/book:batchUpdate$/);
    const requests = requestsAt(fetchMock, 2);
    expect(requests[0]).toEqual({ deleteSheet: { sheetId: 10 } });
    expect(requests[1].addSheet.properties).toMatchObject({ sheetId: 11, title: WRITE_GUARD_TITLE, hidden: true });
    expect(requests[2]).toEqual({ appendDimension: { sheetId: 0, dimension: "COLUMNS", length: 1 } });
    expect(requests[3].updateCells.fields).toBe("userEnteredValue");
    expect(requests[3].updateCells.rows[1].values[3]).toEqual({ userEnteredValue: { stringValue: "=New description" } });
    expect(requests.at(-1).updateCells.range).toMatchObject({ sheetId: 3, startRowIndex: 4, endRowIndex: 5 });
    expect(requests.at(-1).updateCells.rows[0].values[1]).toEqual({ userEnteredValue: { stringValue: "11" } });
  });

  it("upgrades v4 columns and metadata even on a category-only mutation", async () => {
    const { fetchMock, client } = setup();
    const next = createMutation<Category>({
      previousEntity: category, nextEntityData: { ...category, note: "Updated" },
      entityType: "category", operation: "upsert", timestamp: now,
    });
    fetchMock.mockResolvedValueOnce(values(workbook("4")))
      .mockResolvedValueOnce(json(properties(null)))
      .mockResolvedValueOnce(json({}));
    await client.pushLootrackMutations("token", "book", { mutations: [next.mutation] });
    const requests = requestsAt(fetchMock, 2);
    expect(requests[0].addSheet.properties).toMatchObject({ sheetId: 4, title: WRITE_GUARD_TITLE });
    const transactionWrite = requests.find((request: { updateCells?: { range: { sheetId: number } } }) => request.updateCells?.range.sheetId === 0);
    expect(transactionWrite.updateCells.rows[0].values[13]).toEqual({ userEnteredValue: { stringValue: "currencyCode" } });
    expect(transactionWrite.updateCells.rows[1].values[13]).toEqual({ userEnteredValue: { stringValue: "EUR" } });
    expect(requests.at(-2).updateCells.rows[0].values[1]).toEqual({ userEnteredValue: { stringValue: "6" } });
  });

  it("retries after confirmed guard contention without overwriting newer unrelated records", async () => {
    const { fetchMock, client } = setup();
    const next = createMutation<Transaction>({
      previousEntity: transaction, nextEntityData: { ...transaction, description: "New" },
      entityType: "transaction", operation: "upsert", timestamp: now,
    });
    const later = workbook("6", 11);
    later[0].push(["44444444-4444-4444-8444-444444444444", ...later[0][1].slice(1)]);
    fetchMock.mockResolvedValueOnce(values(workbook()))
      .mockResolvedValueOnce(json(properties()))
      .mockResolvedValueOnce(json({ error: { message: "Guard changed" } }, 400))
      .mockResolvedValueOnce(json(properties(11)))
      .mockResolvedValueOnce(values(later))
      .mockResolvedValueOnce(json(properties(11)))
      .mockResolvedValueOnce(json({}));
    await client.pushLootrackMutations("token", "book", { mutations: [next.mutation] });
    const requests = requestsAt(fetchMock, 6);
    expect(requests[0]).toEqual({ deleteSheet: { sheetId: 11 } });
    expect(requests[1].addSheet.properties.sheetId).toBe(12);
    const written = requests.find((request: { updateCells?: { range: { sheetId: number } } }) => request.updateCells?.range.sheetId === 0);
    expect(written.updateCells.rows).toHaveLength(3);
  });

  it("does not retry a lost response and recognizes the committed mutation chain on the next push", async () => {
    const { fetchMock, client } = setup();
    const first = createMutation<Transaction>({
      previousEntity: transaction, nextEntityData: { ...transaction, description: "First" },
      entityType: "transaction", operation: "upsert", timestamp: now,
    });
    const second = createMutation<Transaction>({
      previousEntity: first.entity, nextEntityData: { ...first.entity, description: "Second" },
      entityType: "transaction", operation: "upsert", timestamp: now,
    });
    const request = { mutations: [first.mutation, second.mutation] };
    fetchMock.mockResolvedValueOnce(values(workbook()))
      .mockResolvedValueOnce(json(properties()))
      .mockRejectedValueOnce(new TypeError("Network lost"));
    await expect(client.pushLootrackMutations("token", "book", request)).rejects.toThrow("Network lost");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const committed = workbook("6", 11);
    committed[0][1][3] = "Second";
    committed[0][1][11] = 3;
    committed[0][1][12] = second.mutation.mutationId;
    fetchMock.mockResolvedValueOnce(values(committed));
    const result = await client.pushLootrackMutations("token", "book", request);
    expect(result.records[0].mutationId).toBe(second.mutation.mutationId);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("refuses conflicting revisions without sending a write", async () => {
    const { fetchMock, client } = setup();
    const next = createMutation<Subcategory>({
      previousEntity: subcategory, nextEntityData: { ...subcategory, name: "New" },
      entityType: "subcategory", operation: "upsert", timestamp: now,
    });
    const divergent = workbook();
    divergent[2][1][6] = 2;
    fetchMock.mockResolvedValueOnce(values(divergent));
    await expect(client.pushLootrackMutations("token", "book", { mutations: [next.mutation] })).rejects.toThrow("changed before");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a malformed physical write guard before writing", async () => {
    const { fetchMock, client } = setup();
    const next = createMutation<Category>({
      previousEntity: category, nextEntityData: { ...category, note: "Updated" },
      entityType: "category", operation: "upsert", timestamp: now,
    });
    const malformed = properties();
    malformed.sheets.at(-1)!.properties.gridProperties.rowCount = 2;
    fetchMock.mockResolvedValueOnce(values(workbook())).mockResolvedValueOnce(json(malformed));
    await expect(client.pushLootrackMutations("token", "book", { mutations: [next.mutation] })).rejects.toThrow("Invalid Lootrack write guard");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
