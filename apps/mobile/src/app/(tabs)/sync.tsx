/** Shows what the outbox is doing. Useful on its own, and for the demo. */
import { RefreshCw } from 'lucide-react-native';
import { ScrollView, Text, View } from 'react-native';
import { Button, Card, Header, PendingBadge } from '../../components/ui';
import { repo } from '../../db/client';
import type { OpStatus } from '../../db/schema';
import { useLive } from '../../db/useLive';
import { OP_LABEL, time } from '../../lib/format';
import { syncNow, useSyncStatus } from '../../sync/device';

const STATE: Record<OpStatus, { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'text-warning' },
  sending: { label: 'Sending', color: 'text-accent' },
  blocked: { label: 'Waiting for uploads', color: 'text-warning' },
  failed: { label: 'Failed', color: 'text-danger' },
  done: { label: 'Sent', color: 'text-success' },
};

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-4 py-1">
      <Text className="font-inter text-sm text-muted">{label}</Text>
      <Text className="font-inter-medium text-sm text-ink">{value}</Text>
    </View>
  );
}

export default function SyncScreen() {
  const { online, syncing, lastResult } = useSyncStatus();
  const ops = useLive(() => repo.recentOps());
  const pending = useLive(() => repo.openCount());
  const lastSync = useLive(() => repo.get('lastSyncAt'));
  const cursor = useLive(() => repo.cursor());

  const result = !lastResult ? '—' : lastResult.ok ? 'OK' : `Failed (${lastResult.reason})`;

  return (
    <View className="flex-1 bg-bg">
      <Header
        title="Sync"
        subtitle="Outbox and last run"
        right={
          // As on the job list: "All synced" needs an answer from the server.
          pending === 0 && (!lastSync || lastResult?.ok === false) ? null : (
            <PendingBadge count={pending} />
          )
        }
      />
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 4, gap: 12 }}>
        <Card>
          <Row label="Network" value={online ? 'Online' : 'Offline'} />
          <Row label="Last run" value={syncing ? 'Running…' : result} />
          <Row
            label="Last successful sync"
            value={lastSync ? time(new Date(Number(lastSync)).toISOString()) : 'Never'}
          />
          <Row label="Pull cursor" value={String(cursor)} />
        </Card>
        <Button label="Sync now" icon={RefreshCw} busy={syncing} onPress={() => void syncNow()} />

        {ops.map((op) => (
          <Card key={op.opId} className="gap-1">
            <View className="flex-row justify-between gap-3">
              <Text className="flex-1 font-inter-semibold text-sm text-ink" numberOfLines={1}>
                #{op.seq} {OP_LABEL[op.type]} · {repo.job(op.jobId)?.title ?? op.jobId}
              </Text>
              <Text className={`font-inter-semibold text-sm ${STATE[op.status].color}`}>
                {STATE[op.status].label}
              </Text>
            </View>
            <Text className="font-inter text-xs text-muted">
              {time(op.occurredAt)} · attempts {op.attempts}
              {op.errorCode ? ` · ${op.errorCode}` : ''} · {op.opId.slice(0, 8)}
            </Text>
            {op.status === 'failed' ? (
              <Button variant="danger" label="Discard" onPress={() => repo.discard(op.opId)} />
            ) : null}
          </Card>
        ))}
      </ScrollView>
    </View>
  );
}
