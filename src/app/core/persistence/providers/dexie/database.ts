import Dexie, { type EntityTable, type Table } from "dexie";

import {
  AppSettings,
  Category,
  Subcategory,
  SyncMutation,
  SyncTarget,
  Transaction,
} from "../../../models/models";

interface StoredSyncMutation extends SyncMutation {
  localSequence?: number;
}

export class Database extends Dexie {
  transactions!: Table<Transaction, Transaction["id"]>;
  categories!: Table<Category, Category["id"]>;
  subcategories!: Table<Subcategory, Subcategory["id"]>;
  appSettings!: Table<AppSettings, AppSettings["id"]>;
  syncTargets!: Table<SyncTarget, SyncTarget["id"]>;

  mutations!: EntityTable<StoredSyncMutation, "localSequence">;

  constructor(name = "lootrack") {
    super(name);

    this.version(1).stores({
      transactions:
        "id, type, occurredOn, categoryId, createdAt, updatedAt, deletedAt",
      categories: "id, name, createdAt, updatedAt, deletedAt",
      appSettings: "id",
      mutations:
        "++localSequence, &mutationId, entityType, entityId, createdAt",
      syncTargets: "id",
    });

    this.version(2).stores({
      subcategories: "id, categoryId, name, deletedAt",
    }).upgrade(async (tx) => {
      // Legacy web transactions stored hundredths without an individual currency.
      // Preserve their original numeric values and treat them as EUR.
      await tx.table("transactions").toCollection().modify((row) => {
        row.currencyCode ??= "EUR";
        row.subcategoryId ??= null;
        row.tags ??= [];
      });
      await tx.table("categories").toCollection().modify((row) => {
        row.note ??= "";
      });
      await tx.table("mutations").toCollection().modify((mutation) => {
        const upgradePayload = (json: string | null): string | null => {
          if (json === null) return null;
          const payload = JSON.parse(json);
          if (mutation.entityType === "transaction") {
            payload.currencyCode ??= "EUR";
            payload.subcategoryId ??= null;
            payload.tags ??= [];
          } else if (mutation.entityType === "category") {
            payload.note ??= "";
          }
          return JSON.stringify(payload);
        };
        mutation.payloadJson = upgradePayload(mutation.payloadJson)!;
        mutation.basePayloadJson = upgradePayload(mutation.basePayloadJson);
      });
    });
  }
}

export const lootrackDb = new Database();
