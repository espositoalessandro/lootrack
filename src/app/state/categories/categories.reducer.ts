import { createReducer, on } from "@ngrx/store";

import type { Category, Subcategory } from "../../core/models/models";
import {
  addCategory,
  addCategoryFailure,
  addCategorySuccess,
  deleteCategory,
  deleteCategoryBlocked,
  deleteCategoryFailure,
  deleteCategorySuccess,
  generalCategoriesFailure,
  loadCategories,
  loadCategoriesFailure,
  loadCategoriesSuccess,
  saveCategoryBlocked,
  updateCategory,
  updateCategoryFailure,
  updateCategorySuccess,
} from "./categories.actions";

export interface CategoriesState {
  items: Category[];
  subcategories: Subcategory[];
  loading: boolean;
  error: string | null;
}

export const initialCategoriesState: CategoriesState = {
  items: [],
  subcategories: [],
  loading: false,
  error: null,
};

export const categoriesReducer = createReducer(
  initialCategoriesState,

  on(loadCategories, (state) => ({
    ...state,
    loading: true,
    error: null,
  })),

  on(loadCategoriesSuccess, (state, { categories, subcategories }) => ({
    ...state,
    items: categories,
    subcategories,
    loading: false,
    error: null,
  })),

  on(loadCategoriesFailure, (state, { error }) => ({
    ...state,
    loading: false,
    error,
  })),

  on(addCategory, (state) => ({
    ...state,
    loading: true,
    error: null,
  })),

  on(addCategorySuccess, (state, { category, subcategories }) => ({
    ...state,
    items: [category, ...state.items],
    subcategories: mergeSubcategories(state.subcategories, subcategories),
    loading: false,
    error: null,
  })),

  on(addCategoryFailure, (state, { error }) => ({
    ...state,
    loading: false,
    error,
  })),

  on(deleteCategory, (state) => ({
    ...state,
    loading: true,
    error: null,
  })),

  on(deleteCategorySuccess, (state, { id }) => ({
    ...state,
    items: state.items.filter((category) => category.id !== id),
    subcategories: state.subcategories.filter((item) => item.categoryId !== id),
    loading: false,
    error: null,
  })),

  on(deleteCategoryFailure, (state, { error }) => ({
    ...state,
    loading: false,
    error,
  })),

  on(updateCategory, (state) => ({
    ...state,
    loading: true,
    error: null,
  })),

  on(updateCategorySuccess, (state, { updatedCategory, subcategories }) => ({
    ...state,
    subcategories: mergeSubcategories(state.subcategories, subcategories),
    items: state.items.map((item) =>
      item.id === updatedCategory.id ? updatedCategory : item,
    ),
    loading: false,
    error: null,
  })),

  on(updateCategoryFailure, (state, { error }) => ({
    ...state,
    loading: false,
    error,
  })),

  on(deleteCategoryBlocked, (state) => ({
    ...state,
    loading: false,
    error: null,
  })),

  on(saveCategoryBlocked, (state) => ({
    ...state,
    loading: false,
    error: null,
  })),

  on(generalCategoriesFailure, (state, { error }) => ({
    ...state,
    loading: false,
    error,
  })),
);

function mergeSubcategories(current: Subcategory[], changes: Subcategory[]): Subcategory[] {
  const items = new Map(current.map((item) => [item.id, item]));
  for (const change of changes) {
    if (change.deletedAt !== null) items.delete(change.id);
    else items.set(change.id, change);
  }
  return [...items.values()];
}
