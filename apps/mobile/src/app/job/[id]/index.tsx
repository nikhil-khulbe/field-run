import { checkInBlock, haversineMeters, MAX_NOTE_LENGTH, type JobStatus } from '@fieldrun/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import {
  ArrowLeft,
  Camera,
  Check,
  MapPinCheck,
  Navigation,
  Play,
  Plus,
  TriangleAlert,
} from 'lucide-react-native';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DistanceRing } from '../../../components/DistanceRing';
import { JobMap } from '../../../components/JobMap';
import { Banner, Button, Card, EmptyState, StatusChip, SyncChip } from '../../../components/ui';
import { repo } from '../../../db/client';
import { useLive } from '../../../db/useLive';
import { perform } from '../../../lib/actions';
import { time } from '../../../lib/format';
import { useFix } from '../../../location/useFix';
import { useThemeColors } from '../../../theme/colors';

const STEPS: [JobStatus, string][] = [
  ['ASSIGNED', 'Assigned'],
  ['STARTED', 'Started'],
  ['CHECKED_IN', 'Checked in'],
  ['COMPLETED', 'Completed'],
];

function Timeline({ status }: { status: JobStatus }) {
  const reached = STEPS.findIndex(([s]) => s === status);
  return (
    <View className="flex-row" accessibilityLabel={`Progress: ${STEPS[reached]?.[1] ?? status}`}>
      {STEPS.map(([step, label], i) => (
        <View key={step} className="flex-1 items-center gap-1">
          <View className={`h-1.5 w-full ${i <= reached ? 'bg-accent' : 'bg-line'}`} />
          <Text
            className={`text-xs ${i <= reached ? 'font-inter-semibold text-ink' : 'font-inter text-muted'}`}
          >
            {label}
          </Text>
        </View>
      ))}
    </View>
  );
}

export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const job = useLive(() => repo.job(id));
  const notes = useLive(() => repo.notesFor(id));
  const files = useLive(() => repo.attachmentsFor(id));
  const trail = useLive(() => repo.trail());
  const uploaded = files.filter((f) => f.uploadStatus === 'done').length;
  const [note, setNote] = useState('');
  const open = job && !job.removed && job.status !== 'COMPLETED' && job.status !== 'CANCELLED';
  const position = useFix(Boolean(open));

  const back = (
    <Pressable
      className="absolute left-4 h-12 w-12 items-center justify-center rounded-full bg-surface"
      style={{ top: insets.top + 8, elevation: 4 }}
      onPress={() => router.back()}
      accessibilityRole="button"
      accessibilityLabel="Back"
    >
      <ArrowLeft color={colors.ink} size={22} />
    </Pressable>
  );

  if (!job || job.removed) {
    return (
      <View className="flex-1 justify-center bg-bg">
        <EmptyState
          icon={TriangleAlert}
          title="Job not available"
          text="It was reassigned to someone else."
        />
        {back}
      </View>
    );
  }

  const fix = position.state === 'fix' ? position.fix : undefined;
  const meters = fix ? haversineMeters(fix, job) : undefined;
  const block =
    fix && meters !== undefined
      ? checkInBlock({ distanceM: meters, accuracyM: fix.accuracy, mocked: fix.mocked })
      : null;

  const addNote = () => {
    const text = note.trim();
    if (text && perform(() => repo.addNote(job.id, text))) setNote('');
  };

  let action = null;
  if (job.status === 'ASSIGNED') {
    action = (
      <Button label="Start job" icon={Play} onPress={() => perform(() => repo.startJob(job.id))} />
    );
  } else if (job.status === 'STARTED') {
    action = (
      <Button
        label="Check in"
        icon={MapPinCheck}
        disabled={!fix || block !== null}
        onPress={() => fix && perform(() => repo.checkIn(job.id, fix))}
      />
    );
  } else if (job.status === 'CHECKED_IN') {
    action = (
      <Button
        label="Add proof and complete"
        icon={Camera}
        onPress={() => router.push({ pathname: '/job/[id]/proof', params: { id: job.id } })}
      />
    );
  }

  return (
    <KeyboardAvoidingView behavior="padding" className="flex-1 bg-bg">
      <StatusBar style="dark" />
      <View className="h-64 bg-line">
        <JobMap lat={job.lat} lng={job.lng} me={fix} trail={trail} />
      </View>
      {back}

      <ScrollView
        className="-mt-6 rounded-t-3xl bg-bg"
        contentContainerStyle={{ padding: 20, gap: 12 }}
        keyboardShouldPersistTaps="handled"
      >
        <View className="gap-1">
          <Text accessibilityRole="header" className="font-inter-bold text-2xl text-ink">
            {job.title}
          </Text>
          <Text className="font-inter text-base text-muted">
            {job.customerName} · {time(job.scheduledFor)}
          </Text>
          <Text className="font-inter text-sm text-muted">{job.address}</Text>
          <View className="mt-2 flex-row gap-2">
            <StatusChip status={job.status} />
            <SyncChip state={job.syncState} />
          </View>
        </View>

        {job.status === 'CANCELLED' ? (
          <Banner tone="danger" icon={TriangleAlert} text="The dispatcher cancelled this job." />
        ) : null}
        {job.syncState === 'failed' ? (
          <Banner
            tone="danger"
            icon={TriangleAlert}
            text="The server rejected something on this job. Tap to review."
            onPress={() => router.navigate('/review')}
          />
        ) : null}
        {job.status === 'CANCELLED' ? null : <Timeline status={job.status} />}

        {job.status === 'STARTED' ? (
          <Card>
            {fix && meters !== undefined ? (
              <DistanceRing meters={meters} accuracy={fix.accuracy} block={block} />
            ) : (
              <Text className="font-inter text-sm text-muted">
                {position.state === 'denied'
                  ? 'Allow location access to check in.'
                  : 'Finding your position…'}
              </Text>
            )}
          </Card>
        ) : null}

        {open ? (
          <Button
            variant="secondary"
            label="Open in Google Maps"
            icon={Navigation}
            onPress={() =>
              void Linking.openURL(
                `https://www.google.com/maps/dir/?api=1&destination=${job.lat},${job.lng}`,
              )
            }
          />
        ) : null}

        <Card className="gap-3">
          <Text className="font-inter-semibold text-base text-ink">Notes</Text>
          {notes.length === 0 ? (
            <Text className="font-inter text-sm text-muted">No notes yet.</Text>
          ) : null}
          {notes.map((n) => (
            <View key={n.id} className="border-l-2 border-line pl-3">
              <Text className="font-inter text-sm text-ink">{n.text}</Text>
              <Text className="font-inter text-xs text-muted">{time(n.createdAt)}</Text>
            </View>
          ))}
          <View className="flex-row items-end gap-2">
            <TextInput
              className="min-h-12 flex-1 rounded-xl border border-line bg-bg px-3 font-inter text-sm text-ink"
              placeholder="Add a note"
              placeholderTextColor={colors.muted}
              accessibilityLabel="Add a note"
              value={note}
              onChangeText={setNote}
              maxLength={MAX_NOTE_LENGTH}
              multiline
            />
            <Pressable
              className={`h-12 w-12 items-center justify-center rounded-xl bg-accent ${note.trim() ? '' : 'opacity-40'}`}
              onPress={addNote}
              disabled={!note.trim()}
              accessibilityRole="button"
              accessibilityLabel="Save note"
            >
              <Plus color="#ffffff" size={22} />
            </Pressable>
          </View>
        </Card>

        {job.status === 'COMPLETED' && uploaded < files.length ? (
          <Card className="gap-2">
            <Text className="font-inter-medium text-sm text-ink">
              Proof uploaded: {uploaded} of {files.length}
            </Text>
            <View
              className="h-2 overflow-hidden rounded-full bg-line"
              accessibilityRole="progressbar"
              accessibilityValue={{ min: 0, max: files.length, now: uploaded }}
            >
              <View
                className="h-2 rounded-full bg-accent"
                style={{ width: `${(uploaded / files.length) * 100}%` }}
              />
            </View>
          </Card>
        ) : null}
        {job.status === 'COMPLETED' ? (
          <Banner tone="success" icon={Check} text="Job completed." />
        ) : null}
      </ScrollView>

      {action ? (
        <View className="border-t border-line bg-surface px-5 pt-3" style={{ paddingBottom: insets.bottom + 12 }}>
          {action}
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}
