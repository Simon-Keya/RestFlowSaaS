import { PendingAction } from './queueManager';

/**
 * Offline conflict classification. `merge` means preserve the operation for
 * explicit operator review; it never means silently overwrite server data.
 */
export class ConflictResolver {
  static resolve(localAction: PendingAction, serverError: any): 'retry' | 'discard' | 'merge' {
    const status = serverError?.response?.status;

    // Business/authorization/validation conflicts are not safe to replay or
    // discard automatically. Keep the original action for manual resolution.
    if ([400, 403, 404, 409, 422].includes(status)) return 'merge';

    // Network errors and transient server failures may be retried with the
    // same persisted idempotency key. QueueManager eventually dead-letters
    // exhausted retries without deleting their payload.
    if (!serverError?.response || status >= 500 || status === 408 || status === 429) {
      return localAction.retries >= 5 ? 'discard' : 'retry';
    }

    // Other unexpected client errors need review rather than blind replay.
    return 'merge';
  }
}
