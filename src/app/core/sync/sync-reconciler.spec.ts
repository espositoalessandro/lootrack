import { describe, expect, it } from "vitest";
import type { LocalSyncSnapshot, RemoteSyncRecord, Subcategory } from "../models/models";
import { createMutation } from "./mutation";
import { reconcileSyncSnapshots } from "./sync-reconciler";

describe("subcategory reconciliation", () => {
  const now = "2026-12-16T10:00:00.000Z";
  const first = createMutation<Subcategory>({
    entityType: "subcategory", operation: "upsert", timestamp: now,
    previousEntity: null,
    nextEntityData: {
      id: "subcategory", categoryId: "category", name: "Lunch",
      createdAt: now, updatedAt: now, deletedAt: null,
    },
  });
  const second = createMutation<Subcategory>({
    entityType: "subcategory", operation: "upsert", timestamp: now,
    previousEntity: first.entity,
    nextEntityData: { ...first.entity, name: "Restaurants" },
  });
  const local: LocalSyncSnapshot = {
    transactions: [], categories: [], subcategories: [second.entity],
    mutations: [first.mutation, second.mutation],
  };

  function remote(entity: Subcategory): RemoteSyncRecord {
    return {
      entityType: "subcategory", entityId: entity.id, operation: "upsert",
      revision: entity.revision!, mutationId: entity.lastMutationId!,
      payloadJson: JSON.stringify(entity),
    };
  }

  it("queues a new subcategory and its subsequent edit in order", () => {
    const plan = reconcileSyncSnapshots(local, { records: [] });
    expect(plan.mutationsToPush).toEqual(local.mutations);
    expect(plan.conflicts).toEqual([]);
  });

  it("acknowledges a committed prefix and retries only the remaining mutation", () => {
    const plan = reconcileSyncSnapshots(local, { records: [remote(first.entity)] });
    expect(plan.mutationIdsToAcknowledge).toEqual([first.mutation.mutationId]);
    expect(plan.mutationsToPush).toEqual([second.mutation]);
    expect(plan.conflicts).toEqual([]);
  });

  it("acknowledges the full chain after a lost response without pushing again", () => {
    const plan = reconcileSyncSnapshots(local, { records: [remote(second.entity)] });
    expect(plan.mutationIdsToAcknowledge).toEqual(local.mutations.map((item) => item.mutationId));
    expect(plan.mutationsToPush).toEqual([]);
    expect(plan.conflicts).toEqual([]);
  });

  it("reports divergent remote changes instead of overwriting them", () => {
    const record = remote({ ...first.entity, lastMutationId: "other-mutation" });
    const plan = reconcileSyncSnapshots(local, { records: [record] });
    expect(plan.conflicts).toMatchObject([{ entityType: "subcategory", reason: "diverged" }]);
    expect(plan.mutationsToPush).toEqual([]);
  });
});
