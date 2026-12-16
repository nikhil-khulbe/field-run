import { StatusBar } from 'expo-status-bar';
import { Eye, EyeOff, Lock, Mail, MapPinCheck, type LucideIcon } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { Button } from '../components/ui';
import { repo } from '../db/client';
import { tokenStore } from '../lib/session';
import { ApiError } from '../sync/client';
import { api, API_URL } from '../sync/device';
import { useThemeColors } from '../theme/colors';

/** Brand panel: a route between visits, drawn so it needs no image assets. */
function Hero() {
  return (
    // The wrapper pins the drawing to the panel's edges, ignoring its padding.
    <View style={StyleSheet.absoluteFill}>
    <Svg width="100%" height="100%" viewBox="0 0 400 320" preserveAspectRatio="xMidYMid slice">
      <Defs>
        <LinearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#101a45" />
          <Stop offset="0.7" stopColor="#1f43b8" />
          <Stop offset="1" stopColor="#2e66f5" />
        </LinearGradient>
      </Defs>
      <Rect width="400" height="320" fill="url(#bg)" />
      <Circle cx="350" cy="50" r="110" fill="#ffffff" opacity="0.07" />
      <Path
        d="M150 128C200 128 200 62 256 72s54 58 88 28 16-44 32-50"
        stroke="#ffffff"
        strokeOpacity="0.45"
        strokeWidth="3"
        strokeDasharray="2 10"
        strokeLinecap="round"
        fill="none"
      />
      <Circle cx="150" cy="128" r="7" fill="#ffffff" />
      <Circle cx="256" cy="72" r="7" fill="#ffffff" />
      <Circle cx="376" cy="50" r="10" fill="#6ee7b7" />
    </Svg>
    </View>
  );
}

function Field({
  icon: Icon,
  label,
  right,
  children,
}: {
  icon: LucideIcon;
  label: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  const colors = useThemeColors();
  return (
    <View className="gap-1.5">
      <Text className="font-inter-semibold text-sm text-ink">{label}</Text>
      <View className="min-h-14 flex-row items-center gap-3 rounded-2xl border border-line bg-surface pl-4 pr-1">
        <Icon color={colors.muted} size={18} />
        {children}
        {right}
      </View>
    </View>
  );
}

const INPUT = 'flex-1 py-3 font-inter text-base text-ink';

export default function LoginScreen() {
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const [email, setEmail] = useState(repo.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signIn() {
    setBusy(true);
    setError('');
    try {
      const session = await api.login(email.trim(), password);
      if (session.user.role !== 'AGENT') {
        return setError('This app is for field agents.');
      }
      const previous = repo.get('userId');
      if (previous && previous !== session.user.id) {
        // Never throw away another agent's unsent work.
        if (repo.openCount() > 0) {
          return setError(`Sign in as ${repo.get('email')} first: they have unsent work here.`);
        }
        repo.wipe();
      }
      repo.set('userId', session.user.id);
      repo.set('email', session.user.email);
      await tokenStore.set(session);
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.status === 401 ? 'Wrong email or password.' : 'Check the email and try again.');
      } else {
        setError(`Cannot reach the server at ${API_URL}.`);
      }
    } finally {
      setBusy(false);
    }
  }

  const Reveal = visible ? EyeOff : Eye;

  return (
    <KeyboardAvoidingView behavior="padding" className="flex-1 bg-bg">
      <StatusBar style="light" />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexGrow: 1 }}>
        <View className="h-80 justify-end px-6 pb-14">
          <Hero />
          <View className="mb-3 h-14 w-14 items-center justify-center rounded-2xl bg-white/20">
            <MapPinCheck color="#ffffff" size={28} />
          </View>
          <Text accessibilityRole="header" className="font-inter-bold text-4xl text-white">
            FieldRun
          </Text>
          <Text className="mt-1 font-inter text-base text-white/80">Your jobs, online or off.</Text>
        </View>

        <Animated.View
          entering={FadeInDown.duration(350)}
          className="-mt-7 flex-1 gap-4 rounded-t-3xl bg-bg px-6 pt-7"
          style={{ paddingBottom: insets.bottom + 24 }}
        >
          <Field icon={Mail} label="Email">
            <TextInput
              className={INPUT}
              placeholder="you@company.com"
              placeholderTextColor={colors.muted}
              accessibilityLabel="Email"
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              value={email}
              onChangeText={setEmail}
            />
          </Field>
          <Field
            icon={Lock}
            label="Password"
            right={
              <Pressable
                className="h-12 w-12 items-center justify-center"
                onPress={() => setVisible((v) => !v)}
                accessibilityRole="button"
                accessibilityLabel={visible ? 'Hide password' : 'Show password'}
              >
                <Reveal color={colors.muted} size={20} />
              </Pressable>
            }
          >
            <TextInput
              className={INPUT}
              placeholder="Your password"
              placeholderTextColor={colors.muted}
              accessibilityLabel="Password"
              autoComplete="current-password"
              secureTextEntry={!visible}
              value={password}
              onChangeText={setPassword}
              onSubmitEditing={signIn}
            />
          </Field>

          {error ? (
            <Text accessibilityRole="alert" className="font-inter-medium text-sm text-danger">
              {error}
            </Text>
          ) : null}
          <Button label="Sign in" onPress={signIn} busy={busy} disabled={!email || !password} />
          <Text className="text-center font-inter text-xs text-muted">
            After the first sign in, the app also opens offline.
          </Text>
        </Animated.View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
