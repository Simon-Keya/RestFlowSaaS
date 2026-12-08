// apps/mobile/App.tsx
import { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from '@react-navigation/native';
import RootNavigator from './src/navigation/RootNavigator';
import { useOfflineSync } from './src/features/offline/useOfflineSync';
import { useAuthStore } from './src/features/auth/authStore';
import { colors } from './src/lib/theme';
import { MobileShopSwitcher } from './src/components/ShopSwitcher';

export default function App() {
  const bootstrap = useAuthStore((s) => s.bootstrap);
  const isHydrated = useAuthStore((s) => s.isHydrated);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  useOfflineSync();

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  if (!isHydrated) {
    return (
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: colors?.background ?? '#fff',
        }}
      >
        <ActivityIndicator size="large" color={colors?.primary ?? '#2563eb'} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <View style={{ flex: 1 }}>
        {isAuthenticated ? <MobileShopSwitcher /> : null}
        <NavigationContainer>
          <RootNavigator />
        </NavigationContainer>
        <StatusBar style="auto" />
      </View>
    </SafeAreaProvider>
  );
}