// Keep target selection and complete synchronization runs mutually exclusive.
// Web Locks coordinate other tabs and installed PWAs on the same origin.
let tail: Promise<unknown> = Promise.resolve();

export function withSyncTargetLock<T>(operation: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request("lootrack-sync-target", operation);
  }

  // Local-only fallback for browsers without the Web Locks API.
  const result = tail.then(operation, operation);
  tail = result.catch(() => undefined);
  return result;
}
