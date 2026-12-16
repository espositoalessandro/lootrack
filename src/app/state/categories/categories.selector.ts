import { createFeatureSelector, createSelector } from "@ngrx/store";

import type { Category, TransactionType } from "../../core/models/models";
import type { CategoriesState } from "./categories.reducer";
import { selectTransactions } from "../transactions/transactions.selector";

export interface CategorySummary {
  readonly category: Category;
  readonly transactionCount: number;
  readonly totals: { currencyCode: string; amount: number }[];
  readonly subcategories: string[];
}

export const selectCategoryState =
  createFeatureSelector<CategoriesState>("categories");

export const selectCategory = createSelector(
  selectCategoryState,
  (state) => state.items,
);

export const selectSubcategories = createSelector(
  selectCategoryState,
  (state) => state.subcategories,
);

export const selectCategoryLoading = createSelector(
  selectCategoryState,
  (state) => state.loading,
);

export const selectCategoryError = createSelector(
  selectCategoryState,
  (state) => state.error,
);

export const selectCategoryById = (id: string) =>
  createSelector(selectCategory, (categories) =>
    categories.find((category) => category.id === id),
  );

export const selectCategoriesByType = (type: TransactionType) =>
  createSelector(selectCategory, (categories) =>
    categories.filter((category) => category.type === type),
  );

export const selectCategorySummariesByType = (type: TransactionType) =>
  createSelector(
    selectCategoriesByType(type),
    selectTransactions,
    selectSubcategories,
    (categories, transactions, subcategories): CategorySummary[] =>
      categories
        .map((category) => {
          const categoryTransactions = transactions.filter(
            (transaction) =>
              transaction.type === type &&
              transaction.categoryId === category.id,
          );

          const totals = new Map<string, number>();
          for (const transaction of categoryTransactions) {
            const code = transaction.currencyCode;
            totals.set(code, (totals.get(code) ?? 0) + transaction.amountInCents);
          }

          return {
            category,
            transactionCount: categoryTransactions.length,
            totals: Array.from(totals, ([currencyCode, amount]) => ({ currencyCode, amount }))
              .sort((a, b) => a.currencyCode.localeCompare(b.currencyCode)),
            subcategories: subcategories.filter((item) => item.categoryId === category.id)
              .map((item) => item.name).sort((a, b) => a.localeCompare(b)),
          };
        })
        .sort((a, b) => a.category.name.localeCompare(b.category.name)),
  );
