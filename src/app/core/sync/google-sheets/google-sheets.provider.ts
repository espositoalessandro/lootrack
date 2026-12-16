import { inject, Injectable } from "@angular/core";

import { GoogleAuthorizationService } from "./google-authorization.service";
import { GoogleSheetsService } from "./google-sheets.service";
import {
  RemoteSyncSnapshot,
  SyncProvider,
  SyncPushRequest,
  SyncPushResult,
} from "../../models/models";
import { GoogleSheetsClient } from "./google-sheets.client";

@Injectable()
export class GoogleSheetsProvider implements SyncProvider {
  private readonly authorization = inject(GoogleAuthorizationService);
  private readonly targetService = inject(GoogleSheetsService);
  private readonly sheetsApi = inject(GoogleSheetsClient);

  private connectedTargetId: string | null = null;

  async initialize(): Promise<void> {
    await this.authorization.loadLibrary();
  }

  async connect(): Promise<void> {
    this.connectedTargetId = null;
    try {
      await this.authorization.loadLibrary();
      const accessToken = await this.authorization.getAccessToken();
      const target = await this.targetService.ensureTarget(accessToken);
      this.connectedTargetId = target.remoteId;
    } catch (error) {
      this.authorization.clearAccessToken();
      throw error;
    }
  }

  async pull(): Promise<RemoteSyncSnapshot> {
    const accessToken = await this.authorization.getAccessToken();
    const target = await this.targetService.requireTarget();
    if (target.remoteId !== this.connectedTargetId) {
      throw new Error("Connect to the configured workbook before synchronizing");
    }

    return await this.sheetsApi.readLootrackSnapshot(
      accessToken,
      target.remoteId,
    );
  }

  async push(request: SyncPushRequest): Promise<SyncPushResult> {
    const accessToken = await this.authorization.getAccessToken();

    const target = await this.targetService.requireTarget();
    if (target.remoteId !== this.connectedTargetId) {
      throw new Error("Connect to the configured workbook before synchronizing");
    }

    return this.sheetsApi.pushLootrackMutations(
      accessToken,
      target.remoteId,
      request,
    );
  }

  async disconnect(): Promise<void> {
    this.connectedTargetId = null;
    this.authorization.clearAccessToken();
  }

  isConnected(): boolean {
    return this.connectedTargetId !== null && this.authorization.hasValidAccessToken();
  }
}
