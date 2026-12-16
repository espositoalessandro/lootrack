import { inject, Service } from "@angular/core";
import { forkJoin, map, Observable, switchMap } from "rxjs";

import {
  Category,
  Subcategory,
  SyncEntityType,
  LocalSyncChanges,
  LocalSyncSnapshot,
  RemoteEntity,
  RemoteSyncRecord,
  SyncMutation,
  SyncTarget,
  Transaction,
} from "../models/models";
import { PERSISTENCE_PROVIDER } from "../persistence/providers/provider.models";

@Service()
export class SyncLocalService {
  private readonly persistenceProvider = inject(PERSISTENCE_PROVIDER);

  getSnapshot(): Observable<LocalSyncSnapshot> {
    return this.persistenceProvider.doTransaction(
      "read",
      ["transactions", "categories", "subcategories", "mutations"],
      (db) =>
        forkJoin({
          transactions: db.transactions.getAll(),
          categories: db.categories.getAll(),
          subcategories: db.subcategories.getAll(),
          mutations: db.mutations.getPending(),
        }),
    );
  }

  /** Replace the local cache and its destination together; never discard an outbox. */
  replaceTarget(target: SyncTarget, records: readonly RemoteSyncRecord[], previousId: string | null): Observable<void> {
    const plan = this.buildApplyPlan(records, []);
    return this.persistenceProvider.doTransaction(
      "readwrite",
      ["syncTargets", "transactions", "categories", "subcategories", "mutations"],
      (db) => forkJoin({
        previous: db.syncTargets.get("active"),
        pending: db.mutations.getPending(),
      }).pipe(
        switchMap(({ previous, pending }) => {
          if ((previous?.remoteId ?? null) !== previousId) {
            throw new Error("The selected spreadsheet changed. Reopen Settings and try again.");
          }
          if (pending.length) {
            throw new Error("Synchronize pending changes before changing spreadsheets. No local data was removed.");
          }
          return db.transactions.clear().pipe(
            switchMap(() => db.categories.clear()),
            switchMap(() => db.subcategories.clear()),
            switchMap(() => db.transactions.putMany(plan.transactions)),
            switchMap(() => db.categories.putMany(plan.categories)),
            switchMap(() => db.subcategories.putMany(plan.subcategories)),
            switchMap(() => db.syncTargets.put(target)),
            map(() => undefined),
          );
        }),
      ),
    );
  }

  applyChanges(changes: LocalSyncChanges): Observable<void> {
    return this.persistenceProvider.doTransaction(
      "readwrite",
      ["transactions", "categories", "subcategories", "mutations"],
      (db) =>
        db.mutations.removeByIds(changes.mutationIdsToAcknowledge).pipe(
          switchMap(() => db.mutations.getPending()),

          map((remainingMutations) =>
            this.buildApplyPlan(changes.remoteRecords, remainingMutations),
          ),

          switchMap(({ transactions, categories, subcategories }) =>
            db.transactions.putMany(transactions).pipe(
              switchMap(() => db.categories.putMany(categories)),
              switchMap(() => db.subcategories.putMany(subcategories)),
              map(() => undefined),
            ),
          ),
        ),
    );
  }

  private buildApplyPlan(
    remoteRecords: readonly RemoteSyncRecord[],
    remainingMutations: readonly SyncMutation[],
  ): {
    transactions: Transaction[];
    categories: Category[];
    subcategories: Subcategory[];
  } {
    const pendingEntities = new Set(
      remainingMutations.map((mutation) =>
        this.entityKey(mutation.entityType, mutation.entityId),
      ),
    );

    const foundRemoteRecords = new Set<string>();

    const transactions: Transaction[] = [];
    const categories: Category[] = [];
    const subcategories: Subcategory[] = [];

    for (const record of remoteRecords) {
      const key = this.entityKey(record.entityType, record.entityId);

      if (foundRemoteRecords.has(key)) {
        throw new Error(`Duplicate remote synchronization record: ${key}`);
      }

      foundRemoteRecords.add(key);

      // A newer local mutation exists for this entity.
      // Don't overwrite it with the remote response.
      if (pendingEntities.has(key)) {
        continue;
      }

      const entity = this.parseRemoteEntity(record);

      switch (record.entityType) {
        case "transaction":
          transactions.push(entity as Transaction);
          break;

        case "category":
          categories.push(entity as Category);
          break;

        case "subcategory":
          subcategories.push(entity as Subcategory);
          break;
      }
    }

    return {
      transactions,
      categories,
      subcategories,
    };
  }

  private parseRemoteEntity(record: RemoteSyncRecord): RemoteEntity {
    const value: unknown = JSON.parse(record.payloadJson);

    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new Error(`Remote ${record.entityType} payload must be an object`);
    }

    const entity = value as Record<string, unknown>;

    if (entity["id"] !== record.entityId) {
      throw new Error(`Remote ${record.entityType} payload has an invalid ID`);
    }

    if (entity["revision"] !== record.revision) {
      throw new Error(
        `Remote ${record.entityType} payload has inconsistent revision metadata`,
      );
    }

    if (entity["lastMutationId"] !== record.mutationId) {
      throw new Error(
        `Remote ${record.entityType} payload has inconsistent mutation metadata`,
      );
    }

    const deletedAt = entity["deletedAt"];

    if (record.operation === "upsert" && deletedAt !== null) {
      throw new Error(
        `Remote upsert ${record.entityType} is marked as deleted`,
      );
    }

    if (record.operation === "delete" && typeof deletedAt !== "string") {
      throw new Error(
        `Remote deleted ${record.entityType} has no deletion timestamp`,
      );
    }

    return value as RemoteEntity;
  }

  private entityKey(
    entityType: SyncEntityType,
    entityId: string,
  ): string {
    return `${entityType}:${entityId}`;
  }
}
