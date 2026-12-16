import { inject, Injectable } from "@angular/core";

import { GoogleAuthorizationService } from "./google-authorization.service";
import { GooglePickerService } from "./google-picker.service";
import { GoogleSheetsService } from "./google-sheets.service";
import {
  RemoteSyncSnapshot,
  SyncProvider,
  SyncPushRequest,
  SyncPushResult,
} from "../../models/models";
import { GoogleSheetsClient } from "./google-sheets.client";
import { withSyncTargetLock } from "../sync-target-lock";

@Injectable()
export class GoogleSheetsProvider implements SyncProvider {
  private readonly authorization = inject(GoogleAuthorizationService);
  private readonly picker = inject(GooglePickerService);
  private readonly targetService = inject(GoogleSheetsService);
  private readonly sheetsApi = inject(GoogleSheetsClient);

  private connectedTargetId: string | null = null;

  async initialize(): Promise<void> {
    await Promise.allSettled([
      this.authorization.loadLibrary(),
      this.targetService.loadTarget(),
      this.picker.loadLibrary(),
    ]);
  }

  async connect(): Promise<void> {
    this.connectedTargetId = null;
    await this.authorization.loadLibrary();
    const accessToken = await this.authorization.getAccessToken();

    await withSyncTargetLock(async () => {
      const target = await this.targetService.loadTarget();
      if (!target) {
        throw new Error("Choose a spreadsheet using Select spreadsheet in Settings");
      }
      await this.sheetsApi.validateLootrackSpreadsheet(accessToken, target.remoteId);
      this.connectedTargetId = target.remoteId;
    });
  }

  async selectTarget(): Promise<boolean> {
    try {
      this.picker.requireApiKey();
      await this.authorization.loadLibrary();
      const accessToken = await this.authorization.getAccessToken();
      const file = await this.picker.pickSpreadsheet(accessToken);

      if (!file) return false;

      await withSyncTargetLock(async () => {
        const target = await this.targetService.selectTarget(accessToken, file.id, file.name);
        this.connectedTargetId = target.remoteId;
      });
      return true;
    } catch (error) {
      this.connectedTargetId = null;
      throw error;
    }
  }

  async pull(): Promise<RemoteSyncSnapshot> {
    const target = await this.requireConnectedTarget();
    const accessToken = await this.authorization.getAccessToken();
    return this.sheetsApi.readLootrackSnapshot(accessToken, target);
  }

  async push(request: SyncPushRequest): Promise<SyncPushResult> {
    const target = await this.requireConnectedTarget();
    const accessToken = await this.authorization.getAccessToken();
    return this.sheetsApi.pushLootrackMutations(accessToken, target, request);
  }

  async disconnect(): Promise<void> {
    await withSyncTargetLock(async () => {
      this.connectedTargetId = null;
      this.authorization.clearAccessToken();
    });
  }

  isConnected(): boolean {
    return this.connectedTargetId !== null && this.authorization.hasValidAccessToken();
  }

  private async requireConnectedTarget(): Promise<string> {
    const target = await this.targetService.requireTarget();
    if (!this.isConnected() || target.remoteId !== this.connectedTargetId) {
      throw new Error("Reconnect Google Sheets before synchronizing");
    }
    return target.remoteId;
  }
}
