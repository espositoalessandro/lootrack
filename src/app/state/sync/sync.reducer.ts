import { createReducer, on } from "@ngrx/store";
import {
  connectSync,
  connectSyncFailure,
  connectSyncSuccess,
  selectSpreadsheet,
  selectSpreadsheetCancelled,
  disconnectSync,
  disconnectSyncSuccess,
  loadPendingChanges,
  loadPendingChangesFailure,
  loadPendingChangesSuccess,
  resolveSyncConflictSuccess,
  synchronize,
  synchronizeConflictFailure,
  synchronizeConnectionRequired,
  synchronizeFailure,
  synchronizeSuccess,
} from "./sync.actions";
import {
  PendingEntityChanges,
  SyncConflictCandidate,
} from "../../core/models/models";

export type SyncConnectionStatus = "disconnected" | "connecting" | "connected";

export interface SyncState {
  connectionStatus: SyncConnectionStatus;
  synchronizing: boolean;
  error: string | null;
  conflicts: readonly SyncConflictCandidate[];

  pendingChanges: readonly PendingEntityChanges[];
  pendingChangesLoading: boolean;
  pendingChangesError: string | null;
}

export const initialSyncState: SyncState = {
  connectionStatus: "disconnected",
  synchronizing: false,
  error: null,
  conflicts: [],
  pendingChanges: [],
  pendingChangesLoading: false,
  pendingChangesError: null,
};

export const syncReducer = createReducer(
  initialSyncState,

  on(connectSync, selectSpreadsheet, disconnectSync, (state) => ({
    ...state,
    connectionStatus: "connecting" as const,
    error: null,
  })),

  on(connectSyncSuccess, (state) => ({
    ...state,
    connectionStatus: "connected" as const,
    error: null,
    conflicts: [],
  })),

  on(selectSpreadsheetCancelled, (state, { connected }) => ({
    ...state,
    connectionStatus: connected ? "connected" as const : "disconnected" as const,
    error: null,
  })),

  on(disconnectSyncSuccess, (state) => ({
    ...state,
    connectionStatus: "disconnected" as const,
    error: null,
  })),

  on(connectSyncFailure, (state, { error }) => ({
    ...state,
    connectionStatus: "disconnected" as const,
    error,
  })),

  on(synchronize, (state) => ({
    ...state,
    synchronizing: true,
    error: null,
    conflicts: [],
  })),

  on(synchronizeSuccess, (state) => ({
    ...state,
    connectionStatus: "connected" as const,
    synchronizing: false,
    error: null,
    conflicts: [],
  })),

  on(synchronizeConflictFailure, (state, { conflicts }) => ({
    ...state,
    connectionStatus: "connected" as const,
    synchronizing: false,
    error:
      conflicts.length === 1
        ? "Synchronization cancelled because a conflict was found"
        : `Synchronization cancelled because ${conflicts.length} conflicts were found`,
    conflicts,
  })),

  on(synchronizeFailure, (state, { error }) => ({
    ...state,
    synchronizing: false,
    error,
    conflicts: [],
  })),

  on(synchronizeConnectionRequired, (state) => ({
    ...state,
    connectionStatus: "disconnected" as const,
    synchronizing: false,
    error: null,
  })),

  on(loadPendingChanges, (state) => ({
    ...state,
    pendingChangesLoading: true,
    pendingChangesError: null,
  })),

  on(loadPendingChangesSuccess, (state, { pendingChanges }) => ({
    ...state,
    pendingChanges,
    pendingChangesLoading: false,
    pendingChangesError: null,
  })),

  on(loadPendingChangesFailure, (state, { error }) => ({
    ...state,
    pendingChangesLoading: false,
    pendingChangesError: error,
  })),

  on(resolveSyncConflictSuccess, (state, { entityType, entityId }) => ({
    ...state,
    conflicts: state.conflicts.filter(
      (conflict) =>
        conflict.entityType !== entityType || conflict.entityId !== entityId,
    ),
    error: null,
  })),
);
