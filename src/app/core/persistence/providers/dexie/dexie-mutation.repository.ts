import { defer, Observable, of } from "rxjs";

import { lootrackDb } from "./database";
import { SyncMutation } from "../../../models/models";
import { MutationPersistenceStore } from "../provider.models";

export class DexieMutationRepository implements MutationPersistenceStore {
  getPending(): Observable<readonly SyncMutation[]> {
    return defer(() =>
      lootrackDb.mutations
        .orderBy("localSequence")
        .toArray()
        .then((stored) =>
          stored.map(({ localSequence: _, ...mutation }) => mutation),
        ),
    );
  }

  add(mutation: SyncMutation): Observable<void> {
    return defer(() => lootrackDb.mutations.add(mutation).then(() => undefined));
  }

  addMany(mutations: readonly SyncMutation[]): Observable<void> {
    if (mutations.length === 0) {
      return of(undefined);
    }

    return defer(() =>
      lootrackDb.mutations.bulkAdd([...mutations]).then(() => undefined),
    );
  }

  removeByIds(mutationIds: readonly string[]): Observable<void> {
    const uniqueIds = [...new Set(mutationIds)];

    if (uniqueIds.length === 0) {
      return of(undefined);
    }

    return defer(() =>
      lootrackDb.mutations.where("mutationId").anyOf(uniqueIds).delete().then(() => undefined),
    );
  }
}
