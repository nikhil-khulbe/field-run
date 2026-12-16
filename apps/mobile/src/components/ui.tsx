/** The shared building blocks. Touch targets are at least 48 dp. */
import type { JobStatus } from '@fieldrun/shared';
import type { LucideIcon } from 'lucide-react-native';
import {
  Ban,
  CircleCheck,
  CircleDashed,
  CloudOff,
  CloudUpload,
  MapPinCheck,
  Navigation,
  TriangleAlert,
} from 'lucide-react-native';
import { useEffect, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOut,
  ZoomIn,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useToast } from '../lib/toast';
import type { SyncState } from '../db/schema';
import { useThemeColors } from '../theme/colors';

export function Header({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View
      className="flex-row items-end justify-between gap-3 px-5 pb-3"
      style={{ paddingTop: insets.top + 12 }}
    >
      <View className="flex-1">
        <Text accessibilityRole="header" className="font-inter-bold text-3xl text-ink">
          {title}
        </Text>
        {subtitle ? <Text className="mt-0.5 font-inter text-sm text-muted">{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
}

export function Card({
  children,
  className = '',
  highlight = false,
}: {
  children: ReactNode;
  className?: string;
  highlight?: boolean;
}) {
  // One border colour at a time: two colour classes would leave the winner to CSS order.
  const border = highlight ? 'border-2 border-accent' : 'border border-line';
  return (
    <View className={`rounded-2xl bg-surface p-4 ${border} ${className}`}>
      {children}
    </View>
  );
}

type Variant = 'primary' | 'secondary' | 'danger';

const BUTTON: Record<Variant, { box: string; text: string }> = {
  primary: { box: 'bg-accent', text: 'text-bg' },
  secondary: { box: 'border border-line bg-surface', text: 'text-ink' },
  danger: { box: 'border border-danger/40 bg-danger/10', text: 'text-danger' },
};

export function Button({
  label,
  onPress,
  icon: Icon,
  variant = 'primary',
  disabled = false,
  busy = false,
}: {
  label: string;
  onPress: () => void;
  icon?: LucideIcon;
  variant?: Variant;
  disabled?: boolean;
  busy?: boolean;
}) {
  const colors = useThemeColors();
  const color =
    variant === 'primary' ? colors.bg : variant === 'danger' ? colors.danger : colors.ink;
  return (
    <Pressable
      className={`min-h-14 flex-row items-center justify-center gap-2 rounded-2xl px-4 active:opacity-70 ${BUTTON[variant].box} ${disabled ? 'opacity-40' : ''}`}
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
    >
      {busy ? <ActivityIndicator color={color} /> : Icon ? <Icon color={color} size={20} /> : null}
      <Text className={`font-inter-semibold text-base ${BUTTON[variant].text}`}>{label}</Text>
    </Pressable>
  );
}

type Tone = 'muted' | 'accent' | 'warning' | 'success' | 'danger';

const TONE: Record<Tone, { box: string; text: string }> = {
  muted: { box: 'bg-muted/10', text: 'text-muted' },
  accent: { box: 'bg-accent/10', text: 'text-accent' },
  warning: { box: 'bg-warning/10', text: 'text-warning' },
  success: { box: 'bg-success/10', text: 'text-success' },
  danger: { box: 'bg-danger/10', text: 'text-danger' },
};

export function Chip({ tone, label, icon: Icon }: { tone: Tone; label: string; icon: LucideIcon }) {
  const colors = useThemeColors();
  return (
    <View className={`flex-row items-center gap-1.5 rounded-full px-2.5 py-1 ${TONE[tone].box}`}>
      <Icon color={colors[tone]} size={14} />
      <Text className={`font-inter-medium text-xs ${TONE[tone].text}`}>{label}</Text>
    </View>
  );
}

export const STATUS: Record<JobStatus, { label: string; tone: Tone; icon: LucideIcon }> = {
  ASSIGNED: { label: 'Assigned', tone: 'muted', icon: CircleDashed },
  STARTED: { label: 'On the way', tone: 'accent', icon: Navigation },
  CHECKED_IN: { label: 'On site', tone: 'warning', icon: MapPinCheck },
  COMPLETED: { label: 'Completed', tone: 'success', icon: CircleCheck },
  CANCELLED: { label: 'Cancelled', tone: 'danger', icon: Ban },
};

export const StatusChip = ({ status }: { status: JobStatus }) => <Chip {...STATUS[status]} />;

export function SyncChip({ state }: { state: SyncState }) {
  if (state === 'synced') return null;
  return state === 'pending' ? (
    <Chip tone="muted" label="Waiting to sync" icon={CloudUpload} />
  ) : (
    <Chip tone="danger" label="Needs review" icon={TriangleAlert} />
  );
}

/** Keyed by the count, so each change is visible as it drops to zero. */
export function PendingBadge({ count }: { count: number }) {
  return (
    <Animated.View
      key={count}
      entering={ZoomIn.duration(220)}
      className={`min-h-9 justify-center rounded-full px-3 ${count ? 'bg-warning/15' : 'bg-success/10'}`}
      accessibilityLiveRegion="polite"
    >
      <Text
        className={`font-inter-semibold text-sm ${count ? 'text-warning' : 'text-success'}`}
      >
        {count ? `${count} pending` : 'All synced'}
      </Text>
    </Animated.View>
  );
}

export function Banner({
  tone = 'muted',
  icon: Icon = CloudOff,
  text,
  onPress,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  text: string;
  onPress?: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Animated.View entering={FadeIn}>
      <Pressable
        className={`mb-3 min-h-12 flex-row items-center gap-3 rounded-2xl px-4 py-3 ${TONE[tone].box}`}
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole={onPress ? 'button' : 'alert'}
      >
        <Icon color={colors[tone]} size={20} />
        <Text className={`flex-1 font-inter-medium text-sm ${TONE[tone].text}`}>{text}</Text>
      </Pressable>
    </Animated.View>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  text,
  children,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  children?: ReactNode;
}) {
  const colors = useThemeColors();
  return (
    <View className="items-center gap-2 px-8 py-16">
      <Icon color={colors.muted} size={40} />
      <Text className="mt-2 text-center font-inter-semibold text-lg text-ink">{title}</Text>
      <Text className="text-center font-inter text-sm text-muted">{text}</Text>
      {children}
    </View>
  );
}

/** Grey card shapes that pulse while the first download runs. */
export function SkeletonCards({ count = 3 }: { count?: number }) {
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.set(withRepeat(withTiming(0.45, { duration: 700 }), -1, true));
  }, [opacity]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.get() }));

  return (
    <Animated.View style={pulse} className="gap-3" accessibilityLabel="Loading jobs">
      {Array.from({ length: count }, (_, i) => (
        <Card key={i} className="gap-3">
          <View className="h-3 w-20 rounded-full bg-line" />
          <View className="h-5 w-3/4 rounded-full bg-line" />
          <View className="h-3 w-1/2 rounded-full bg-line" />
        </Card>
      ))}
    </Animated.View>
  );
}

/** A short confirmation above the tab bar and action buttons. */
export function Toast() {
  const toast = useToast();
  const insets = useSafeAreaInsets();
  if (!toast) return null;
  return (
    <Animated.View
      key={toast.id}
      entering={FadeInDown.duration(180)}
      exiting={FadeOut}
      pointerEvents="none"
      className="absolute left-6 right-6 items-center"
      style={{ bottom: insets.bottom + 92 }}
      accessibilityLiveRegion="polite"
    >
      <View className="rounded-full bg-ink px-4 py-2.5">
        <Text className="font-inter-medium text-sm text-bg">{toast.text}</Text>
      </View>
    </Animated.View>
  );
}
