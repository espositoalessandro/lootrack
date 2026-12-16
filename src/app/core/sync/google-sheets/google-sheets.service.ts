import { inject, Injectable, signal } from "@angular/core";
import { firstValueFrom } from "rxjs";

import { SyncTarget } from "../../models/models";
import { GoogleSheetsClient } from "./google-sheets.client";
import { PERSISTENCE_PROVIDER } from "../../persistence/providers/provider.models";
import { SyncLocalService } from "../../services/sync-local.service";

@Injectable({ providedIn: "root" })
export class GoogleSheetsService {
  private readonly persistenceProvider = inject(PERSISTENCE_PROVIDER);
  private readonly sheetsApi = inject(GoogleSheetsClient);
  private readonly localService = inject(SyncLocalService);

  private readonly selected = signal<SyncTarget | null>(null);
  readonly selectedTarget = this.selected.asReadonly();

  async loadTarget(): Promise<SyncTarget | null> {
    const target = await firstValueFrom(this.persistenceProvider.syncTargets.get("active"));
    this.selected.set(target ?? null);
    return target ?? null;
  }

  async requireTarget(): Promise<SyncTarget> {
    const target = await this.loadTarget();
    if (!target) throw new Error("Select a Google spreadsheet in Settings first");
    return target;
  }

  async selectTarget(accessToken: string, remoteId: string, name: string): Promise<SyncTarget> {
    const previous = await this.loadTarget();
    const target: SyncTarget = { id: "active", remoteId, name };

    if (previous?.remoteId === remoteId) {
      // Reauthorizing the same workbook must preserve pending changes.
      await this.sheetsApi.validateLootrackSpreadsheet(accessToken, remoteId);
      await firstValueFrom(this.persistenceProvider.syncTargets.put(target));
    } else {
      await this.sheetsApi.validateLootrackSpreadsheet(accessToken, remoteId);
      const snapshot = await this.sheetsApi.readLootrackSnapshot(accessToken, remoteId);
      await firstValueFrom(this.localService.replaceTarget(target, snapshot.records, previous?.remoteId ?? null));
    }

    this.selected.set(target);
    return target;
  }
}
