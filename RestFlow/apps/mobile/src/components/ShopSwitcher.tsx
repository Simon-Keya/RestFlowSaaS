import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchMeContext, type MobileShop } from '../features/org/meContext';
import { useAuthStore } from '../features/auth/authStore';
import { refreshSocketAuth } from '../lib/socket';

const KEY_PREFIX = 'restflow_active_legacy_shop_id:';

export function MobileShopSwitcher({
  onChange,
}: {
  onChange?: (legacyShopId: string) => void;
}) {
  const userId = useAuthStore((state) => state.user?.id);
  const activeShopId = useAuthStore((state) => state.activeShopId);
  const setActiveShop = useAuthStore((state) => state.setActiveShop);
  const storageKey = userId ? `${KEY_PREFIX}${encodeURIComponent(userId)}` : null;
  const [shops, setShops] = useState<MobileShop[]>([]);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      if (!storageKey) return;
      const ctx = await fetchMeContext();
      setShops(ctx.shops);
      const saved = await AsyncStorage.getItem(storageKey);
      const next =
        saved && ctx.grantedLegacyShopIds.includes(saved)
          ? saved
          : activeShopId && ctx.grantedLegacyShopIds.includes(activeShopId)
            ? activeShopId
            : ctx.grantedLegacyShopIds[0] || null;
      setActive(next);
      setActiveShop(next);
      await refreshSocketAuth();
      if (next) {
        await AsyncStorage.setItem(storageKey, next);
        onChange?.(next);
      }
    })().catch(() => undefined);
  }, [activeShopId, onChange, setActiveShop, storageKey]);

  async function select(id: string) {
    if (!storageKey) return;
    setActive(id);
    setActiveShop(id);
    await AsyncStorage.setItem(storageKey, id);
    await refreshSocketAuth();
    onChange?.(id);
  }

  if (shops.length <= 1) {
    return (
      <View style={styles.box}>
        <Text style={styles.label}>{shops[0]?.name ?? 'Shop'}</Text>
      </View>
    );
  }

  return (
    <View style={styles.row}>
      {shops.map((s) => (
        <Pressable
          key={s.legacyShopId}
          onPress={() => select(s.legacyShopId)}
          style={[styles.chip, active === s.legacyShopId && styles.chipOn]}
        >
          <Text style={styles.chipText}>{s.name}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { padding: 8 },
  label: { fontSize: 13, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, padding: 8 },
  chip: {
    borderWidth: 1,
    borderColor: '#ccc',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipOn: { borderColor: '#2563eb', backgroundColor: '#eff6ff' },
  chipText: { fontSize: 12 },
});
