import '../../global.css';
import '../location/task';

import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  useFonts,
} from '@expo-google-fonts/inter';
import { useMigrations } from 'drizzle-orm/expo-sqlite/migrator';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Toast } from '../components/ui';
import { db } from '../db/client';
import migrations from '../db/migrations/migrations';
import { startPush } from '../lib/push';
import { useSignedIn } from '../lib/session';
import { startSyncTriggers } from '../sync/device';
import { useThemeColors } from '../theme/colors';

function Screens() {
  const signedIn = useSignedIn();
  const colors = useThemeColors();

  useEffect(() => {
    if (!signedIn) return;
    const stopSync = startSyncTriggers();
    const stopPush = startPush();
    return () => {
      stopSync();
      stopPush();
    };
  }, [signedIn]);

  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="job/[id]/index" />
        <Stack.Screen name="job/[id]/proof" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  const migration = useMigrations(db as never, migrations);
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });

  if (migration.error) {
    return (
      <View className="flex-1 items-center justify-center bg-bg p-8">
        <Text className="text-center text-base text-danger">
          The local database could not be prepared: {migration.error.message}
        </Text>
      </View>
    );
  }
  // A font failure falls back to the system font rather than blocking the app.
  if (!migration.success || (!fontsLoaded && !fontError)) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <Screens />
        <Toast />
        <StatusBar style="auto" />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
