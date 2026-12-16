import { describe, expect, it } from "vitest";
import type { Category, Subcategory, Transaction } from "../../core/models/models";
import { DEFAULT_SETTINGS } from "../../core/models/CONST";
import { selectCategorySummariesByType } from "../categories/categories.selector";
import { selectTransactionListGroups } from "./transaction-list.selector";

describe("multi-currency list selectors", () => {
  const now = "2026-12-16T10:00:00.000Z";
  const metadata = { createdAt: now, updatedAt: now, deletedAt: null, revision: 1, lastMutationId: "mutation" };
  const category: Category = { ...metadata, id: "food", type: "expense", name: "Food", note: "" };
  const subcategory: Subcategory = { ...metadata, id: "lunch", categoryId: category.id, name: "Lunch" };
  const eur: Transaction = {
    ...metadata, id: "eur", type: "expense", amountInCents: 1234, currencyCode: "EUR",
    description: "Restaurant", occurredOn: "2026-12-16", categoryId: category.id,
    subcategoryId: subcategory.id, tags: ["Travel"],
  };
  const jpy: Transaction = { ...eur, id: "jpy", currencyCode: "JPY", amountInCents: 1500 };

  it("keeps month net totals separate by currency", () => {
    const groups = selectTransactionListGroups({
      filter: "all", searchQuery: "", currentDate: new Date(2026, 11, 16),
    }).projector(
      [eur, jpy, { ...eur, id: "income", type: "income", amountInCents: 234 }],
      [category], [subcategory], DEFAULT_SETTINGS,
    );
    expect(groups[0].totals).toEqual([
      { currencyCode: "EUR", amount: -1000 },
      { currencyCode: "JPY", amount: -1500 },
    ]);
  });

  it("searches subcategories and tags", () => {
    for (const searchQuery of ["lunch", "travel"]) {
      const groups = selectTransactionListGroups({
        filter: "all", searchQuery, currentDate: new Date(2026, 11, 16),
      }).projector([eur, { ...jpy, subcategoryId: null, tags: [] }], [category], [subcategory], DEFAULT_SETTINGS);
      expect(groups[0].days[0].items.map((item) => item.transaction.id)).toEqual(["eur"]);
    }
  });

  it("summarizes category totals separately and exposes subcategories", () => {
    const summaries = selectCategorySummariesByType("expense").projector(
      [category], [eur, jpy], [subcategory],
    );
    expect(summaries[0]).toMatchObject({
      transactionCount: 2, subcategories: ["Lunch"],
      totals: [{ currencyCode: "EUR", amount: 1234 }, { currencyCode: "JPY", amount: 1500 }],
    });
  });
});
