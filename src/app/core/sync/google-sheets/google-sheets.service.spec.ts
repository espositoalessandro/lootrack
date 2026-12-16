import "fake-indexeddb/auto";
import { Injector } from "@angular/core";
import { firstValueFrom } from "rxjs";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Category, RemoteSyncRecord, RemoteSyncSnapshot } from "../../models/models";
import { lootrackDb } from "../../persistence/providers/dexie/database";
import { DexiePersistenceProvider } from "../../persistence/providers/dexie/dexie-persistence.provider";
import { PERSISTENCE_PROVIDER } from "../../persistence/providers/provider.models";
import { SyncLocalService } from "../../services/sync-local.service";
import { createMutation } from "../mutation";
import { GoogleSheetsClient } from "./google-sheets.client";
import { GoogleSheetsService } from "./google-sheets.service";

describe("spreadsheet selection", () => {
  const now = "2026-12-16T10:00:00.000Z";
  const oldCategory: Category = {
    id: "old-category", name: "Food", note: "", type: "expense",
    createdAt: now, updatedAt: now, deletedAt: null, revision: 1, lastMutationId: "old-mutation",
  };
  const newCategory: Category = { ...oldCategory, id: "new-category", name: "Travel", lastMutationId: "new-mutation" };
  const record: RemoteSyncRecord = {
    entityType: "category", entityId: newCategory.id, revision: 1, mutationId: "new-mutation",
    operation: "upsert", payloadJson: JSON.stringify(newCategory),
  };

  let provider: DexiePersistenceProvider;
  let service: GoogleSheetsService;
  let local: SyncLocalService;
  const validate = vi.fn<(token: string, id: string) => Promise<void>>();
  const read = vi.fn<(token: string, id: string) => Promise<RemoteSyncSnapshot>>();

  beforeEach(async () => {
    await lootrackDb.open();
    await Promise.all(lootrackDb.tables.map((table) => table.clear()));

    validate.mockReset().mockResolvedValue(undefined);
    read.mockReset().mockResolvedValue({ records: [record] });

    provider = new DexiePersistenceProvider();
    const injector = Injector.create({
      providers: [
        { provide: PERSISTENCE_PROVIDER, useValue: provider },
        { provide: GoogleSheetsClient, useValue: {
          validateLootrackSpreadsheet: validate,
          readLootrackSnapshot: read,
        } },
        { provide: SyncLocalService, useFactory: () => new SyncLocalService() },
        { provide: GoogleSheetsService, useFactory: () => new GoogleSheetsService() },
      ],
    });
    service = injector.get(GoogleSheetsService);
    local = injector.get(SyncLocalService);
  });

  afterAll(() => lootrackDb.close());

  async function seedPrevious(withPending = false): Promise<void> {
    await lootrackDb.syncTargets.put({ id: "active", remoteId: "old-book", name: "Old" });
    if (withPending) {
      const result = createMutation<Category>({
        previousEntity: oldCategory, nextEntityData: { ...oldCategory, note: "Pending" },
        entityType: "category", operation: "upsert", timestamp: now,
      });
      await lootrackDb.categories.put(result.entity);
      await lootrackDb.mutations.add(result.mutation);
    } else {
      await lootrackDb.categories.put(oldCategory);
    }
  }

  it("requires explicit selection and never creates an implicit workbook", async () => {
    expect(await service.loadTarget()).toBeNull();
    await expect(service.requireTarget()).rejects.toThrow("Select a Google spreadsheet");
    expect(read).not.toHaveBeenCalled();
  });

  it("validates and imports the selected workbook with its persisted name", async () => {
    const target = await service.selectTarget("token", "new-book", "LT-TEST");
    expect(validate).toHaveBeenCalledWith("token", "new-book");
    expect(target).toEqual({ id: "active", remoteId: "new-book", name: "LT-TEST" });
    expect(await service.requireTarget()).toEqual(target);
    expect(service.selectedTarget()).toEqual(target);
    expect((await firstValueFrom(local.getSnapshot())).categories).toEqual([newCategory]);
  });

  it("preserves pending mutations when reselecting the same workbook", async () => {
    await seedPrevious(true);
    const before = await firstValueFrom(local.getSnapshot());
    await service.selectTarget("token", "old-book", "Renamed");
    expect(read).not.toHaveBeenCalled();
    expect(await firstValueFrom(local.getSnapshot())).toEqual(before);
    expect((await service.requireTarget()).name).toBe("Renamed");
  });

  it("refuses a different workbook while mutations are pending", async () => {
    await seedPrevious(true);
    const before = await firstValueFrom(local.getSnapshot());
    await expect(service.selectTarget("token", "new-book", "LT-TEST")).rejects.toThrow("pending changes");
    expect(await firstValueFrom(local.getSnapshot())).toEqual(before);
    expect((await service.requireTarget()).remoteId).toBe("old-book");
  });

  it("replaces a clean cache and target without writing anything remotely", async () => {
    await seedPrevious();
    await service.selectTarget("token", "new-book", "LT-TEST");
    expect((await firstValueFrom(local.getSnapshot())).categories).toEqual([newCategory]);
    expect((await service.requireTarget()).remoteId).toBe("new-book");
  });

  it("does not change the local cache when validation fails", async () => {
    await seedPrevious();
    validate.mockRejectedValueOnce(new Error("Unsupported schema"));
    await expect(service.selectTarget("token", "new-book", "Invalid")).rejects.toThrow("Unsupported schema");
    expect((await firstValueFrom(local.getSnapshot())).categories).toEqual([oldCategory]);
    expect((await service.requireTarget()).remoteId).toBe("old-book");
  });

  it("rolls back replacement when the local target write fails", async () => {
    await seedPrevious();
    const before = await firstValueFrom(local.getSnapshot());
    const spy = vi.spyOn(provider.syncTargets, "put").mockImplementation(() => {
      throw new Error("Target write failed");
    });
    try {
      await expect(service.selectTarget("token", "new-book", "LT-TEST")).rejects.toThrow("Target write failed");
      expect(await firstValueFrom(local.getSnapshot())).toEqual(before);
      expect((await service.requireTarget()).remoteId).toBe("old-book");
    } finally {
      spy.mockRestore();
    }
  });
});
