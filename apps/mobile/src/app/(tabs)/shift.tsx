import * as Location from 'expo-location';
import { useFocusEffect } from 'expo-router';
import { LogOut, MapPin, Play, Square } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Button, Card, Header } from '../../components/ui';
import { repo } from '../../db/client';
import { useLive } from '../../db/useLive';
import { tokenStore } from '../../lib/session';
import { isShiftOn, startShift, stopShift } from '../../location/task';
import { API_URL, syncNow } from '../../sync/device';

/** Each permission is explained before Android asks for it. */
type Step = 'none' | 'foreground' | 'background';

const EXPLAIN = {
  foreground: {
    title: 'Allow your location',
    text: 'It shows how far you are from a job and lets you check in on site.',
  },
  background: {
    title: 'Allow it all the time',
    text: 'So your route is recorded while the screen is off. Choose “Allow all the time”. It only runs while your shift is on.',
  },
};

export default function ShiftScreen() {
  const on = useLive(() => isShiftOn());
  const email = useLive(() => repo.get('email'));
  const demoDispatcher = useLive(() => repo.get('demoDispatcher'));
  const demoPassword = useLive(() => repo.get('demoPassword'));
  const [points, setPoints] = useState(() => repo.pointCounts());
  const [step, setStep] = useState<Step>('none');
  const [access, setAccess] = useState({ foreground: false, background: false });
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      const refresh = () => {
        // The background task writes on its own connection, so poll while visible.
        setPoints(repo.pointCounts());
        void Promise.all([
          Location.getForegroundPermissionsAsync(),
          Location.getBackgroundPermissionsAsync(),
        ]).then(([f, b]) => setAccess({ foreground: f.granted, background: b.granted }));
      };
      refresh();
      const timer = setInterval(refresh, 3000);
      return () => clearInterval(timer);
    }, []),
  );

  async function begin() {
    setBusy(true);
    try {
      if (!(await Location.getForegroundPermissionsAsync()).granted) return setStep('foreground');
      if (!(await Location.getBackgroundPermissionsAsync()).granted) return setStep('background');
      setStep('none');
      await startShift();
    } catch (error) {
      Alert.alert('Could not start the shift', (error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function allow() {
    const response =
      step === 'foreground'
        ? await Location.requestForegroundPermissionsAsync()
        : await Location.requestBackgroundPermissionsAsync();
    setStep('none');
    if (response.granted) await begin();
  }

  async function end() {
    setBusy(true);
    await stopShift().catch(() => {});
    setBusy(false);
    void syncNow();
  }

  const signOut = () => {
    const unsent = repo.openCount();
    Alert.alert(
      'Sign out?',
      unsent
        ? `${unsent} actions are not sent yet. They stay on this phone and send after you sign back in.`
        : 'Your jobs stay on this phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign out',
          style: 'destructive',
          onPress: () => void stopShift().finally(() => tokenStore.expire()),
        },
      ],
    );
  };

  return (
    <View className="flex-1 bg-bg">
      <Header title="Shift" subtitle={email} />
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 4, gap: 12 }}>
        <Card className="items-center gap-2 py-6">
          <View className={`h-16 w-16 items-center justify-center rounded-full ${on ? 'bg-success/15' : 'bg-muted/10'}`}>
            <MapPin color={on ? '#128052' : '#5d6778'} size={30} />
          </View>
          <Text className="font-inter-bold text-2xl text-ink">{on ? 'On shift' : 'Off shift'}</Text>
          <Text className="text-center font-inter text-sm text-muted">
            {on ? 'Your location is being recorded.' : 'Nothing is being tracked.'}
          </Text>
        </Card>

        {step === 'none' ? (
          on ? (
            <Button variant="danger" icon={Square} label="End shift" busy={busy} onPress={end} />
          ) : (
            <Button icon={Play} label="Start shift" busy={busy} onPress={begin} />
          )
        ) : (
          <Card className="gap-3">
            <Text className="font-inter-semibold text-lg text-ink">{EXPLAIN[step].title}</Text>
            <Text className="font-inter text-sm text-muted">{EXPLAIN[step].text}</Text>
            <Button label="Continue" onPress={allow} />
            <Button variant="secondary" label="Not now" onPress={() => setStep('none')} />
          </Card>
        )}

        <Card className="gap-1">
          <Text className="font-inter text-sm text-ink">
            Location while using the app: {access.foreground ? 'allowed' : 'not allowed'}
          </Text>
          <Text className="font-inter text-sm text-ink">
            Location in the background: {access.background ? 'allowed' : 'not allowed'}
          </Text>
          <Text className="font-inter text-sm text-ink">
            Points recorded: {points.total} ({points.unsent} to send)
          </Text>
          <Text className="font-inter text-xs text-muted">Server: {API_URL}</Text>
        </Card>

        {demoDispatcher ? (
          <Card className="gap-1">
            <Text className="font-inter-semibold text-base text-ink">See the dispatcher view</Text>
            <Text className="font-inter text-sm text-muted">Open {API_URL} and sign in with:</Text>
            <Text selectable className="font-inter-medium text-sm text-ink">
              {demoDispatcher}
            </Text>
            <Text selectable className="font-inter-medium text-sm text-ink">
              Password: {demoPassword}
            </Text>
          </Card>
        ) : null}

        <Button variant="secondary" icon={LogOut} label="Sign out" onPress={signOut} />
      </ScrollView>
    </View>
  );
}
