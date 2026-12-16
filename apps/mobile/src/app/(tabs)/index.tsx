import { haversineMeters } from '@fieldrun/shared';
import * as Location from 'expo-location';
import { router, useFocusEffect } from 'expo-router';
import { Clock, CloudOff, Inbox, MapPin, UserMinus } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { Banner, Card, EmptyState, Header, PendingBadge, SkeletonCards, StatusChip, SyncChip } from '../../components/ui';
import { repo } from '../../db/client';
import { useLive } from '../../db/useLive';
import { day, distance, time } from '../../lib/format';
import { syncNow, useSyncStatus } from '../../sync/device';
import { useThemeColors } from '../../theme/colors';

type Job = ReturnType<typeof repo.listJobs>[number];

const isDone = (job: Job) => job.status === 'COMPLETED' || job.status === 'CANCELLED';

function JobCard({ job, next, meters }: { job: Job; next: boolean; meters?: number }) {
  const colors = useThemeColors();
  return (
    <Pressable
      onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.id } })}
      accessibilityRole="button"
      accessibilityLabel={`${job.title}, ${job.customerName}, ${time(job.scheduledFor)}`}
      className="active:opacity-70"
    >
      <Card highlight={next}>
        <View className="mb-2 flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-1.5">
            <Clock color={colors.muted} size={14} />
            <Text className="font-inter-semibold text-sm text-ink">{time(job.scheduledFor)}</Text>
            {meters === undefined ? null : (
              <Text className="font-inter text-sm text-muted">· {distance(meters)}</Text>
            )}
          </View>
          {next ? <Text className="font-inter-semibold text-xs text-accent">NEXT</Text> : null}
        </View>
        <Text className="font-inter-semibold text-lg text-ink">{job.title}</Text>
        <Text className="font-inter text-sm text-muted">{job.customerName}</Text>
        <View className="mt-1 flex-row items-center gap-1.5">
          <MapPin color={colors.muted} size={14} />
          <Text className="flex-1 font-inter text-sm text-muted" numberOfLines={1}>
            {job.address}
          </Text>
        </View>
        <View className="mt-3 flex-row flex-wrap gap-2">
          <StatusChip status={job.status} />
          <SyncChip state={job.syncState} />
        </View>
      </Card>
    </Pressable>
  );
}

export default function JobsScreen() {
  const colors = useThemeColors();
  const { online, syncing, lastResult } = useSyncStatus();
  const jobs = useLive(() => repo.listJobs());
  const pending = useLive(() => repo.openCount());
  const removed = useLive(() => Number(repo.get('removedNotice') ?? 0));
  const synced = useLive(() => repo.get('lastSyncAt'));
  const [here, setHere] = useState<{ lat: number; lng: number }>();
  const [refreshing, setRefreshing] = useState(false);
  // With nothing to send, "All synced" is only true if the server has answered.
  const unconfirmed = !synced || lastResult?.ok === false;

  useFocusEffect(
    useCallback(() => {
      // A rough position is enough here, and it must never prompt.
      Location.getLastKnownPositionAsync()
        .then((p) => p && setHere({ lat: p.coords.latitude, lng: p.coords.longitude }))
        .catch(() => {});
    }, []),
  );

  const refresh = async () => {
    setRefreshing(true);
    await syncNow();
    setRefreshing(false);
  };

  const todo = jobs.filter((job) => !isDone(job));
  const done = jobs.filter(isDone);
  const card = (job: Job, index: number, next: boolean) => (
    <JobCard
      key={job.id}
      job={job}
      next={next && index === 0}
      meters={here ? haversineMeters(here, job) : undefined}
    />
  );

  return (
    <View className="flex-1 bg-bg">
      <Header
        title="Jobs"
        subtitle={day(new Date())}
        right={pending === 0 && unconfirmed ? null : <PendingBadge count={pending} />}
      />
      <ScrollView
        contentContainerStyle={{ padding: 20, paddingTop: 4, gap: 12 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />
        }
      >
        {!online ? (
          <Banner icon={CloudOff} text="You are offline. Your work is saved on this phone." />
        ) : lastResult && !lastResult.ok && !syncing ? (
          <Banner tone="warning" text="Cannot reach the server. Retrying automatically." />
        ) : null}
        {removed > 0 ? (
          <Banner
            tone="warning"
            icon={UserMinus}
            text={`${removed} job${removed > 1 ? 's were' : ' was'} reassigned. Tap to dismiss.`}
            onPress={() => repo.set('removedNotice', '0')}
          />
        ) : null}

        {jobs.length === 0 && !synced && syncing ? <SkeletonCards /> : null}
        {jobs.length === 0 && (synced || !syncing) ? (
          <EmptyState
            icon={Inbox}
            title={synced ? 'No jobs yet' : 'Waiting for your first sync'}
            text={
              synced
                ? 'New jobs appear here when they are assigned to you.'
                : 'Connect to the internet once to download your jobs.'
            }
          />
        ) : null}
        {todo.map((job, i) => card(job, i, true))}
        {done.length > 0 ? (
          <Text className="mt-2 font-inter-semibold text-sm text-muted">Finished</Text>
        ) : null}
        {done.map((job, i) => card(job, i, false))}
      </ScrollView>
    </View>
  );
}
