import React, { useCallback, useEffect } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useOfflineStore } from '../../features/offline/offlineStore';
import { colors, spacing, typography } from '../../lib/theme';
import type { PendingAction } from '../../lib/offline/queueManager';

export default function OfflineSyncScreen() {
  const queue = useOfflineStore((state) => state.queue);
  const isSyncing = useOfflineStore((state) => state.isSyncing);
  const lastSyncResult = useOfflineStore((state) => state.lastSyncResult);
  const loadQueue = useOfflineStore((state) => state.loadQueue);
  const syncNow = useOfflineStore((state) => state.syncNow);
  const retryNeedsReview = useOfflineStore((state) => state.retryNeedsReview);

  useEffect(() => { void loadQueue(); }, [loadQueue]);

  const retry = useCallback(async (item: PendingAction) => {
    Alert.alert(
      'Retry this operation?',
      'The original payload and idempotency key will be reused. Only retry after confirming the underlying business conflict or access issue has been resolved.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Return to queue', onPress: async () => { await retryNeedsReview(item.id); } },
      ],
    );
  }, [retryNeedsReview]);

  const renderAction = ({ item }: { item: PendingAction }) => {
    const needsReview = item.status === 'needs_review';
    return (
      <View style={styles.card}>
        <View style={styles.row}>
          <Text style={styles.cardTitle}>{item.module.toUpperCase()}</Text>
          <Text style={[styles.status, needsReview ? styles.review : styles.pending]}>
            {needsReview ? 'NEEDS REVIEW' : 'PENDING'}
          </Text>
        </View>
        <Text style={styles.meta}>{item.method} {item.endpoint}</Text>
        <Text style={styles.meta}>Queued {new Date(item.createdAt).toLocaleString()} · Retries {item.retries}</Text>
        <Text selectable style={styles.payload} numberOfLines={5}>
          {JSON.stringify(item.payload, null, 2)}
        </Text>
        {item.lastError ? <Text selectable style={styles.error}>{item.lastError}</Text> : null}
        {needsReview ? (
          <Pressable style={styles.secondaryButton} onPress={() => void retry(item)}>
            <Text style={styles.secondaryButtonText}>Review and retry</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  const needsReviewCount = queue.filter((item) => item.status === 'needs_review').length;
  const pendingCount = queue.length - needsReviewCount;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.summary}>
        <Text style={typography.title}>Offline synchronization</Text>
        <Text style={styles.description}>Queued operations remain on this device until the server confirms them. Conflicts are retained for operator review.</Text>
        <View style={styles.stats}>
          <View style={styles.stat}><Text style={styles.statValue}>{pendingCount}</Text><Text style={styles.statLabel}>Pending</Text></View>
          <View style={styles.stat}><Text style={styles.statValue}>{needsReviewCount}</Text><Text style={styles.statLabel}>Needs review</Text></View>
          <View style={styles.stat}><Text style={styles.statValue}>{queue.length}</Text><Text style={styles.statLabel}>Total</Text></View>
        </View>
        <Pressable style={[styles.primaryButton, isSyncing && styles.disabled]} disabled={isSyncing || pendingCount === 0} onPress={() => void syncNow()}>
          {isSyncing ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryButtonText}>Sync pending operations</Text>}
        </Pressable>
        {lastSyncResult ? <Text style={styles.meta}>Last sync: {lastSyncResult.success} succeeded · {lastSyncResult.failed} failed · {lastSyncResult.needsReview} need review · {lastSyncResult.remaining} remaining</Text> : null}
      </View>
      <FlatList
        data={queue}
        keyExtractor={(item) => item.id}
        renderItem={renderAction}
        contentContainerStyle={styles.list}
        ListEmptyComponent={<Text style={styles.empty}>No offline operations are waiting to synchronize.</Text>}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  summary: { padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, gap: spacing.sm },
  description: { ...typography.small, color: colors.textSecondary },
  stats: { flexDirection: 'row', gap: spacing.sm },
  stat: { flex: 1, backgroundColor: colors.surface, borderRadius: 10, padding: spacing.sm, borderWidth: 1, borderColor: colors.border },
  statValue: { color: colors.textPrimary, fontSize: 22, fontWeight: '700' },
  statLabel: { ...typography.small, color: colors.textSecondary },
  primaryButton: { backgroundColor: colors.primary, borderRadius: 10, padding: spacing.md, alignItems: 'center' },
  primaryButtonText: { color: '#fff', fontWeight: '700' },
  disabled: { opacity: 0.55 },
  list: { padding: spacing.md, gap: spacing.sm, flexGrow: 1 },
  card: { backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { ...typography.body, fontWeight: '700', color: colors.textPrimary },
  status: { fontSize: 11, fontWeight: '800' },
  review: { color: colors.danger },
  pending: { color: colors.warning },
  meta: { ...typography.small, color: colors.textSecondary },
  payload: { fontSize: 11, color: colors.textPrimary, backgroundColor: colors.background, padding: spacing.sm, borderRadius: 8 },
  error: { ...typography.small, color: colors.danger },
  secondaryButton: { alignSelf: 'flex-start', paddingVertical: spacing.sm, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.primary, borderRadius: 8 },
  secondaryButtonText: { color: colors.primary, fontWeight: '700' },
  empty: { ...typography.body, color: colors.textSecondary, textAlign: 'center', marginTop: spacing.xl },
});
