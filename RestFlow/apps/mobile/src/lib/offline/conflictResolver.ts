import { PendingAction } from './queueManager';

export class ConflictResolver {
  /**
   * Classify failures without silently discarding an offline business action.
   * A 409 may mean stock contention or a stale state, not an idempotent replay.
   * The sync service owns bounded retries and moves exhausted actions to the
   * dead-letter queue for explicit operator recovery.
   */
  static resolve(_localAction: PendingAction, serverError: any): 'retry' | 'discard' | 'merge' {
    if (serverError?.response?.status === 409) return 'merge';
    if (!serverError?.response) return 'retry';
    if (serverError.response.status >= 400 && serverError.response.status < 500) return 'merge';
    return 'retry';
  }
}
