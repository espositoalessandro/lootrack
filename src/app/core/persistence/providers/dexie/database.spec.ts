import "fake-indexeddb/auto";
import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import { Database } from "./database";

describe("database migration", () => {
  it("preserves v1 records, revisions and both sides of pending mutations", async () => {
    const name = "lootrack-migration-test";
    const legacy = new Dexie(name);
    legacy.version(1).stores({
      transactions:
        "id, type, occurredOn, categoryId, createdAt, updatedAt, deletedAt",
      categories: "id, name, createdAt, updatedAt, deletedAt",
      appSettings: "id",
      mutations:
        "++localSequence, &mutationId, entityType, entityId, createdAt",
      syncTargets: "id",
    });

    const now = "2026-12-16T10:00:00.000Z";
    const category = {
      id: "category", name: "Food", type: "expense",
      createdAt: now, updatedAt: now, deletedAt: null,
      revision: 1, lastMutationId: "category-mutation",
    };
    const previous = {
      id: "transaction", type: "expense", amountInCents: 500,
      description: "Lunch", occurredOn: "2026-12-16", categoryId: category.id,
      createdAt: now, updatedAt: now, deletedAt: null,
      revision: 1, lastMutationId: "previous-mutation",
    };
    const transaction = {
      ...previous, amountInCents: 650, revision: 2, lastMutationId: "mutation",
    };
    const mutation = {
      mutationId: "mutation", entityType: "transaction", entityId: transaction.id,
      operation: "upsert", expectedRevision: 1,
      expectedMutationId: previous.lastMutationId,
      basePayloadJson: JSON.stringify(previous),
      payloadJson: JSON.stringify(transaction), createdAt: now,
    };

    let db: Database | undefined;
    try {
      await legacy.open();
      await legacy.table("categories").add(category);
      await legacy.table("transactions").add(transaction);
      await legacy.table("mutations").add(mutation);
      legacy.close();

      db = new Database(name);
      await db.open();

      const defaults = { currencyCode: "EUR", subcategoryId: null, tags: [] };
      expect(await db.transactions.get(transaction.id)).toEqual({
        ...transaction, ...defaults,
      });
      expect(await db.categories.get(category.id)).toEqual({ ...category, note: "" });
      expect(await db.subcategories.count()).toBe(0);
      const pending = await db.mutations.toArray();
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({
        mutationId: mutation.mutationId,
        expectedRevision: mutation.expectedRevision,
        expectedMutationId: mutation.expectedMutationId,
      });
      expect(JSON.parse(pending[0].basePayloadJson!)).toEqual({ ...previous, ...defaults });
      expect(JSON.parse(pending[0].payloadJson)).toEqual({ ...transaction, ...defaults });
    } finally {
      legacy.close();
      db?.close();
      await Dexie.delete(name);
    }
  });
});
