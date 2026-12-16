import "fake-indexeddb/auto";
import { Injector } from "@angular/core";
import { firstValueFrom, throwError } from "rxjs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AddCategory, AddTransaction } from "../models/models";
import { lootrackDb } from "../persistence/providers/dexie/database";
import { DexiePersistenceProvider } from "../persistence/providers/dexie/dexie-persistence.provider";
import { PERSISTENCE_PROVIDER } from "../persistence/providers/provider.models";
import { CategoryService } from "./category.service";
import { TransactionService } from "./transaction.service";
import { SyncLocalService } from "./sync-local.service";

describe("local persistence", () => {
  let provider: DexiePersistenceProvider;
  let categories: CategoryService;
  let transactions: TransactionService;
  let sync: SyncLocalService;

  const categoryInput: AddCategory = {
    name: "Food", note: "Meals", type: "expense",
    subcategories: [{ id: "lunch", name: "Lunch" }],
  };

  const transactionInput: AddTransaction = {
    type: "expense", amountInCents: 1200, currencyCode: "JPY",
    description: "Lunch", occurredOn: "2026-12-16",
    category: { kind: "uncategorized" },
    subcategoryId: null, tags: ["travel Food", "FOOD"],
  };

  beforeEach(async () => {
    await lootrackDb.open();
    await Promise.all(lootrackDb.tables.map((table) => table.clear()));

    provider = new DexiePersistenceProvider();
    const injector = Injector.create({
      providers: [
        { provide: PERSISTENCE_PROVIDER, useValue: provider },
        { provide: CategoryService, useFactory: () => new CategoryService() },
        { provide: TransactionService, useFactory: () => new TransactionService() },
        { provide: SyncLocalService, useFactory: () => new SyncLocalService() },
      ],
    });
    categories = injector.get(CategoryService);
    transactions = injector.get(TransactionService);
    sync = injector.get(SyncLocalService);
  });

  afterAll(() => lootrackDb.close());

  it("saves all transaction fields and queues their exact payload", async () => {
    const { category } = await firstValueFrom(categories.add(categoryInput));
    const input: AddTransaction = {
      ...transactionInput,
      category: { kind: "categorized", categoryId: category.id },
      subcategoryId: "lunch",
    };
    const saved = await firstValueFrom(transactions.add(input));
    expect(saved).toMatchObject({
      amountInCents: 1200, currencyCode: "JPY",
      categoryId: category.id, subcategoryId: "lunch",
      tags: ["Travel", "Food"], revision: 1,
    });
    expect(await firstValueFrom(transactions.getById(saved.id))).toEqual(saved);
    const snapshot = await firstValueFrom(sync.getSnapshot());
    expect(snapshot.categories[0].note).toBe("Meals");
    expect(snapshot.subcategories[0].name).toBe("Lunch");
    const mutation = snapshot.mutations.find((item) => item.entityId === saved.id)!;
    expect(JSON.parse(mutation.payloadJson)).toEqual(saved);
    expect(mutation.expectedRevision).toBeNull();
  });

  it("updates and deletes a transaction without dropping fields or breaking the mutation chain", async () => {
    const saved = await firstValueFrom(transactions.add(transactionInput));
    const updated = await firstValueFrom(transactions.update(saved.id, {
      ...transactionInput, amountInCents: 1234, currencyCode: "KWD",
      tags: ["Business"],
    }));
    expect(updated.revision).toBe(2);
    expect(updated.createdAt).toBe(saved.createdAt);
    await firstValueFrom(transactions.remove(saved.id));
    expect(await firstValueFrom(transactions.getAllActive())).toEqual([]);
    const snapshot = await firstValueFrom(sync.getSnapshot());
    const deleted = snapshot.transactions[0];
    expect(deleted).toMatchObject({
      amountInCents: 1234, currencyCode: "KWD", tags: ["Business"], revision: 3,
    });
    expect(deleted.deletedAt).not.toBeNull();
    expect(snapshot.mutations.map((item) => item.operation)).toEqual(["upsert", "upsert", "delete"]);
    expect(snapshot.mutations[1].expectedMutationId).toBe(saved.lastMutationId);
    expect(snapshot.mutations[2].expectedMutationId).toBe(updated.lastMutationId);
    expect(JSON.parse(snapshot.mutations[2].payloadJson)).toEqual(deleted);
  });

  it("rejects subcategories belonging to a different category", async () => {
    await firstValueFrom(categories.add(categoryInput));
    const { category } = await firstValueFrom(categories.add({
      ...categoryInput, name: "Travel", subcategories: [],
    }));
    const before = await firstValueFrom(sync.getSnapshot());
    await expect(firstValueFrom(transactions.add({
      ...transactionInput,
      category: { kind: "categorized", categoryId: category.id },
      subcategoryId: "lunch",
    }))).rejects.toThrow("Invalid subcategory assignment");
    expect(await firstValueFrom(sync.getSnapshot())).toEqual(before);
  });

  it("rejects duplicate subcategory names without partially creating a category", async () => {
    await expect(firstValueFrom(categories.add({
      ...categoryInput,
      subcategories: [
        { id: "one", name: "Lunch" },
        { id: "two", name: " lunch " },
      ],
    }))).rejects.toThrow("Invalid or duplicate subcategory");
    const snapshot = await firstValueFrom(sync.getSnapshot());
    expect(snapshot.categories).toEqual([]);
    expect(snapshot.subcategories).toEqual([]);
    expect(snapshot.mutations).toEqual([]);
  });

  it("renames a subcategory and clears its references when deleted", async () => {
    const { category } = await firstValueFrom(categories.add(categoryInput));
    const saved = await firstValueFrom(transactions.add({
      ...transactionInput,
      category: { kind: "categorized", categoryId: category.id },
      subcategoryId: "lunch",
    }));
    await firstValueFrom(categories.update(category.id, {
      ...categoryInput, subcategories: [{ id: "lunch", name: "Restaurants" }],
    }));
    expect(await firstValueFrom(categories.getAllSubcategories())).toMatchObject([
      { id: "lunch", name: "Restaurants", revision: 2 },
    ]);
    await firstValueFrom(categories.update(category.id, {
      ...categoryInput, subcategories: [],
    }));
    const updated = await firstValueFrom(transactions.getById(saved.id));
    expect(updated).toMatchObject({
      categoryId: category.id, subcategoryId: null, currencyCode: "JPY",
      amountInCents: 1200, tags: ["Travel", "Food"], revision: 2,
    });
    expect(updated.deletedAt).toBeNull();
    expect(await firstValueFrom(categories.getAllSubcategories())).toEqual([]);
    const snapshot = await firstValueFrom(sync.getSnapshot());
    expect(snapshot.subcategories[0].deletedAt).not.toBeNull();
    expect(snapshot.mutations.some((item) =>
      item.entityType === "subcategory" && item.operation === "delete",
    )).toBe(true);
    expect(JSON.parse(snapshot.mutations.at(-1)!.payloadJson)).toEqual(updated);
  });

  it("rolls back the outbox if writing a transaction fails", async () => {
    const spy = vi.spyOn(provider.transactions, "add")
      .mockReturnValue(throwError(() => new Error("Write failed")));
    try {
      await expect(firstValueFrom(transactions.add(transactionInput))).rejects.toThrow("Write failed");
      const snapshot = await firstValueFrom(sync.getSnapshot());
      expect(snapshot.transactions).toEqual([]);
      expect(snapshot.mutations).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });
});
