import { Tabs } from 'expo-router/js-tabs';
import { ClipboardList, RefreshCw, TriangleAlert, Truck } from 'lucide-react-native';
import { repo } from '../../db/client';
import { useLive } from '../../db/useLive';
import { useThemeColors } from '../../theme/colors';

export default function TabsLayout() {
  const colors = useThemeColors();
  const failed = useLive(() => repo.failedOps().length);

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.line },
        tabBarLabelStyle: { fontFamily: 'Inter_500Medium' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Jobs',
          tabBarIcon: ({ color }) => <ClipboardList color={color as string} size={22} />,
        }}
      />
      <Tabs.Screen
        name="review"
        options={{
          title: 'Review',
          tabBarBadge: failed || undefined,
          tabBarIcon: ({ color }) => <TriangleAlert color={color as string} size={22} />,
        }}
      />
      <Tabs.Screen
        name="sync"
        options={{
          title: 'Sync',
          tabBarIcon: ({ color }) => <RefreshCw color={color as string} size={22} />,
        }}
      />
      <Tabs.Screen
        name="shift"
        options={{
          title: 'Shift',
          tabBarIcon: ({ color }) => <Truck color={color as string} size={22} />,
        }}
      />
    </Tabs>
  );
}
