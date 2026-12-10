// apps/mobile/src/features/offline/offlineStore.ts
import { create } from 'zustand';
import { QueueManager, PendingAction } from '../../lib/offline/queueManager';
import { SyncService, SyncResult } from './syncService';

interface OfflineState {
  queue: PendingAction[];
  isSyncing: boolean;
  lastSyncResult: SyncResult | null;

  loadQueue: () => Promise<void>;
  addAction: (
    action: Omit<PendingAction, 'id' | 'createdAt' | 'retries'>,
  ) => Promise<PendingAction>;
  syncNow: () => Promise<SyncResult>;
  clearQueue: () => Promise<void>;
  retryNeedsReview: (id: string) => Promise<boolean>;
  getPendingCount: () => number;
}

export const useOfflineStore = create<OfflineState>((set, get) => ({
  queue: [],
  isSyncing: false,
  lastSyncResult: null,

  loadQueue: async () => {
    const scope = await QueueManager.getScope();
    const queue = await QueueManager.getQueue(scope || undefined);
    set({ queue });
  },

  addAction: async (action) => {
    const created = await QueueManager.addToQueue(action);
    const scope = await QueueManager.getScope();
    const queue = await QueueManager.getQueue(scope || undefined);
    set({ queue });
    return created;
  },

  syncNow: async () => {
    if (get().isSyncing) {
      return get().lastSyncResult || { success: 0, failed: 0, needsReview: 0, remaining: 0 };
    }

    set({ isSyncing: true });

    try {
      const result = await SyncService.syncAll();
      const scope = await QueueManager.getScope();
      const queue = await QueueManager.getQueue(scope || undefined);
      set({ queue, lastSyncResult: result, isSyncing: false });
      return result;
    } catch {
      set({ isSyncing: false });
      return { success: 0, failed: 0, needsReview: get().queue.filter((item) => item.status === 'needs_review').length, remaining: get().queue.length };
    }
  },

  clearQueue: async () => {
    const scope = await QueueManager.getScope();
    await QueueManager.clearQueue(scope || undefined);
    set({ queue: [], lastSyncResult: null });
  },

  retryNeedsReview: async (id) => {
    const scope = await QueueManager.getScope();
    if (!scope) return false;
    const retried = await QueueManager.retryNeedsReview(id, scope);
    const queue = await QueueManager.getQueue(scope);
    set({ queue });
    return retried;
  },

  getPendingCount: () => get().queue.length,
}));