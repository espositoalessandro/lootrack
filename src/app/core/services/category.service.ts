import { forkJoin, map, Observable, of, switchMap } from "rxjs";
import {
  AddCategory,
  Category,
  CategoryMutationResult,
  Subcategory,
  SubcategoryDraft,
  SyncMetadata,
  SyncMutation,
  Transaction,
  UpdateCategory,
} from "../models/models";
import { inject, Service } from "@angular/core";
import {
  PERSISTENCE_PROVIDER,
  PersistenceContext,
} from "../persistence/providers/provider.models";
import { createMutation } from "../sync/mutation";
import {
  CategoryAlreadyExistsError,
  CategoryInUseError,
  CategoryTransactionAssignmentError,
  CategoryTypeChangeBlockedError,
} from "../models/errors";

interface CategoryChange {
  category: Category;
  updatedTransactions: Transaction[];
  mutations: SyncMutation[];
  subcategories: Subcategory[];
}

@Service()
export class CategoryService {
  private readonly persistenceProvider = inject(PERSISTENCE_PROVIDER);

  getAllActive(): Observable<readonly Category[]> {
    return this.persistenceProvider.categories
      .getAll()
      .pipe(
        map((categories) =>
          categories.filter((category) => category.deletedAt === null),
        ),
      );
  }

  getAllSubcategories(): Observable<readonly Subcategory[]> {
    return this.persistenceProvider.subcategories.getAll().pipe(
      map((items) => items.filter((item) => item.deletedAt === null)),
    );
  }

  getById(id: string): Observable<Category> {
    return this.getByIdFrom(this.persistenceProvider, id);
  }

  add(input: AddCategory): Observable<CategoryMutationResult> {
    return this.persistenceProvider.doTransaction(
      "readwrite",
      ["categories", "subcategories", "transactions", "mutations"],
      (db) =>
        this.validateUniqueCategory(db, input.name, input.type).pipe(
          switchMap(() => this.buildCategoryChange(db, null, input)),
          switchMap(({ category, updatedTransactions, mutations, subcategories }) => {
            return db.mutations.addMany(mutations).pipe(
              switchMap(() => db.categories.add(category)),
              switchMap(() => db.transactions.putMany(updatedTransactions)),
              switchMap(() => db.subcategories.putMany(subcategories)),
              map(() => ({
                category,
                subcategories,
                ...(updatedTransactions.length > 0
                  ? { transactions: updatedTransactions }
                  : {}),
              })),
            );
          }),
        ),
    );
  }

  remove(id: string): Observable<void> {
    return this.persistenceProvider.doTransaction(
      "readwrite",
      ["categories", "subcategories", "transactions", "mutations"],
      (db) =>
        this.getByIdFrom(db, id).pipe(
          switchMap((category) =>
            this.getActiveTransactionsByCategory(db, id).pipe(
              switchMap((transactions) => {
                if (transactions.length > 0) {
                  throw new CategoryInUseError(transactions.length);
                }

                const now = new Date().toISOString();

                const deletedCategory: Omit<Category, keyof SyncMetadata> = {
                  id: category.id,
                  name: category.name,
                  note: category.note,
                  type: category.type,
                  createdAt: category.createdAt,
                  updatedAt: now,
                  deletedAt: now,
                };

                const { entity, mutation } = createMutation<Category>({
                  entityType: "category",
                  operation: "delete",
                  timestamp: now,
                  previousEntity: category,
                  nextEntityData: deletedCategory,
                });

                return this.buildSubcategoryChanges(db, category.id, [], now).pipe(
                  switchMap((children) => db.mutations.addMany([mutation, ...children.mutations]).pipe(
                    switchMap(() => db.categories.put(entity)),
                    switchMap(() => db.subcategories.putMany(children.subcategories)),
                    switchMap(() => db.transactions.putMany(children.transactions)),
                    map(() => undefined),
                  )),
                );
              }),
            ),
          ),
        ),
    );
  }

  update(
    id: string,
    input: UpdateCategory,
  ): Observable<CategoryMutationResult> {
    return this.persistenceProvider.doTransaction(
      "readwrite",
      ["categories", "subcategories", "transactions", "mutations"],
      (db) =>
        this.getByIdFrom(db, id).pipe(
          switchMap((existing) =>
            this.validateTypeChange(db, existing, input.type).pipe(
              switchMap(() =>
                this.validateUniqueCategory(
                  db,
                  input.name,
                  input.type,
                  existing.id,
                ),
              ),
              switchMap(() => this.buildCategoryChange(db, existing, input)),
              switchMap(({ category, updatedTransactions, mutations, subcategories }) => {
                return db.mutations.addMany(mutations).pipe(
                  switchMap(() => db.categories.put(category)),
                  switchMap(() => db.transactions.putMany(updatedTransactions)),
                  switchMap(() => db.subcategories.putMany(subcategories)),
                  map(() => ({
                    category,
                    subcategories,
                    ...(updatedTransactions.length > 0
                      ? {
                          transactions: updatedTransactions,
                        }
                      : {}),
                  })),
                );
              }),
            ),
          ),
        ),
    );
  }

  private getByIdFrom(
    db: PersistenceContext,
    id: string,
  ): Observable<Category> {
    return db.categories.get(id).pipe(
      map((category) => {
        if (!category || category.deletedAt !== null) {
          throw new Error("Category not found");
        }

        return category;
      }),
    );
  }

  private buildCategoryChange(
    db: PersistenceContext,
    existing: Category | null,
    input: AddCategory | UpdateCategory,
  ): Observable<CategoryChange> {
    return this.getAssignableTransactions(
      db,
      input.transactionIds,
      input.type,
    ).pipe(
      map((assignableTransactions) => {
        const now = new Date().toISOString();

        const categoryData: Omit<Category, keyof SyncMetadata> = {
          id: existing?.id ?? crypto.randomUUID(),
          name: this.cleanCategoryName(input.name),
          note: input.note,
          type: input.type,
          createdAt: existing?.createdAt ?? now,
          updatedAt: now,
          deletedAt: null,
        };

        const { entity: category, mutation: categoryMutation } =
          createMutation<Category>({
            entityType: "category",
            operation: "upsert",
            timestamp: now,
            previousEntity: existing,
            nextEntityData: categoryData,
          });

        const transactionResults = assignableTransactions.map((transaction) =>
          createMutation<Transaction>({
            previousEntity: transaction,
            nextEntityData: {
              id: transaction.id,
              type: transaction.type,
              amountInCents: transaction.amountInCents,
              description: transaction.description,
              currencyCode: transaction.currencyCode,
              subcategoryId: null,
              tags: transaction.tags,
              occurredOn: transaction.occurredOn,
              categoryId: category.id,
              createdAt: transaction.createdAt,
              updatedAt: now,
              deletedAt: transaction.deletedAt,
            },
            entityType: "transaction",
            operation: "upsert",
            timestamp: now,
          }),
        );

        const updatedTransactions = transactionResults.map(
          ({ entity }) => entity,
        );

        const mutations = [
          categoryMutation,
          ...transactionResults.map(({ mutation }) => mutation),
        ];

        return { category, updatedTransactions, mutations };
      }),
      switchMap((change) => this.buildSubcategoryChanges(
        db, change.category.id, input.subcategories, change.category.updatedAt,
      ).pipe(map((children) => ({
        ...change,
        subcategories: children.subcategories,
        updatedTransactions: [...change.updatedTransactions, ...children.transactions],
        mutations: [...change.mutations, ...children.mutations],
      })))),
    );
  }

  private buildSubcategoryChanges(
    db: PersistenceContext,
    categoryId: string,
    desired: readonly SubcategoryDraft[],
    now: string,
  ): Observable<{ subcategories: Subcategory[]; transactions: Transaction[]; mutations: SyncMutation[] }> {
    return forkJoin({ all: db.subcategories.getAll(), transactions: db.transactions.getAll() }).pipe(
      map(({ all, transactions }) => {
        const existing = new Map(all.map((item) => [item.id, item]));
        const ids = new Set<string>();
        const names = new Set<string>();
        const results: Subcategory[] = [];
        const mutations: SyncMutation[] = [];
        const updatedTransactions: Transaction[] = [];
        const removed = new Set<string>();

        for (const draft of desired) {
          const name = draft.name.trim();
          const key = name.toLocaleLowerCase();
          const previous = existing.get(draft.id) ?? null;
          if (!name || ids.has(draft.id) || names.has(key) ||
            (previous && (previous.categoryId !== categoryId || previous.deletedAt !== null))) {
            throw new CategoryTransactionAssignmentError("Invalid or duplicate subcategory");
          }
          ids.add(draft.id);
          names.add(key);
          if (previous?.name === name) continue;
          const result = createMutation<Subcategory>({
            nextEntityData: {
              id: draft.id, name, categoryId,
              createdAt: previous?.createdAt ?? now, updatedAt: now, deletedAt: null,
            },
            previousEntity: previous, entityType: "subcategory", operation: "upsert", timestamp: now,
          });
          results.push(result.entity);
          mutations.push(result.mutation);
        }

        for (const previous of all) {
          if (previous.categoryId !== categoryId || previous.deletedAt !== null || ids.has(previous.id)) continue;
          const result = createMutation<Subcategory>({
            nextEntityData: { ...previous, updatedAt: now, deletedAt: now },
            previousEntity: previous, entityType: "subcategory", operation: "delete", timestamp: now,
          });
          results.push(result.entity);
          mutations.push(result.mutation);
          removed.add(previous.id);
        }

        for (const transaction of transactions) {
          if (!transaction.subcategoryId || !removed.has(transaction.subcategoryId)) continue;
          const result = createMutation<Transaction>({
            nextEntityData: { ...transaction, subcategoryId: null, updatedAt: now },
            previousEntity: transaction, entityType: "transaction",
            operation: transaction.deletedAt === null ? "upsert" : "delete", timestamp: now,
          });
          updatedTransactions.push(result.entity);
          mutations.push(result.mutation);
        }
        return { subcategories: results, transactions: updatedTransactions, mutations };
      }),
    );
  }

  private validateUniqueCategory(
    db: PersistenceContext,
    name: string,
    type: Category["type"],
    excludeId?: string,
  ): Observable<void> {
    if (!name.trim()) {
      throw new CategoryTransactionAssignmentError("Category name cannot be empty");
    }
    return db.categories.getAll().pipe(
      map((categories) => {
        const duplicate = categories.find(
          (category) =>
            category.id !== excludeId &&
            category.type === type &&
            category.deletedAt === null &&
            this.categoryNamesMatch(category.name, name),
        );

        if (duplicate) {
          throw new CategoryAlreadyExistsError(
            `An ${type} category named "${this.cleanCategoryName(name)}" already exists`,
          );
        }
      }),
    );
  }

  private getAssignableTransactions(
    db: PersistenceContext,
    transactionIds: readonly string[] | undefined,
    targetType: Category["type"],
  ): Observable<readonly Transaction[]> {
    const ids = [...new Set(transactionIds ?? [])];

    if (ids.length === 0) {
      return of([]);
    }

    return db.transactions.getMany(ids).pipe(
      map((results) => {
        if (results.some((transaction) => transaction === undefined)) {
          throw new CategoryTransactionAssignmentError(
            "Some selected transactions were not found",
          );
        }

        const transactions = results.filter(
          (transaction): transaction is Transaction =>
            transaction !== undefined,
        );

        for (const transaction of transactions) {
          if (transaction.deletedAt !== null) {
            throw new CategoryTransactionAssignmentError(
              `Transaction of ${transaction.occurredOn} has been deleted`,
            );
          }

          if (transaction.categoryId !== null) {
            throw new CategoryTransactionAssignmentError(
              `Transaction of ${transaction.occurredOn} already has a category`,
            );
          }

          if (transaction.type !== targetType) {
            throw new CategoryTransactionAssignmentError(
              `Transaction of ${transaction.occurredOn} has a different type`,
            );
          }
        }

        return transactions;
      }),
    );
  }

  private cleanCategoryName(name: string): string {
    return name.trim();
  }

  private categoryNamesMatch(a: string, b: string): boolean {
    return (
      this.cleanCategoryName(a).toLowerCase() ===
      this.cleanCategoryName(b).toLowerCase()
    );
  }

  private getActiveTransactionsByCategory(
    db: PersistenceContext,
    categoryId: string,
  ): Observable<readonly Transaction[]> {
    return db.transactions
      .getAll()
      .pipe(
        map((transactions) =>
          transactions.filter(
            (transaction) =>
              transaction.categoryId === categoryId &&
              transaction.deletedAt === null,
          ),
        ),
      );
  }

  private validateTypeChange(
    db: PersistenceContext,
    category: Category,
    newType: Category["type"],
  ): Observable<void> {
    if (category.type === newType) {
      return of(undefined);
    }
    // forbid edit category type if there are associated transactions
    return this.getActiveTransactionsByCategory(db, category.id).pipe(
      map((transactions) => {
        if (transactions.length > 0) {
          throw new CategoryTypeChangeBlockedError(transactions.length);
        }
      }),
    );
  }
}
