import type { RejectionCode } from '@fieldrun/shared';
import { router } from 'expo-router';
import { CircleCheck, Trash2 } from 'lucide-react-native';
import { Alert, ScrollView, Text, View } from 'react-native';
import { Button, Card, EmptyState, Header } from '../../components/ui';
import { repo } from '../../db/client';
import { useLive } from '../../db/useLive';
import { OP_LABEL, REASONS, time } from '../../lib/format';

export default function ReviewScreen() {
  const failed = useLive(() => repo.failedOps());

  const discard = (opId: string) =>
    Alert.alert('Discard this action?', 'The job keeps the server version.', [
      { text: 'Keep', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: () => repo.discard(opId) },
    ]);

  return (
    <View className="flex-1 bg-bg">
      <Header title="Needs review" subtitle="Actions the server did not accept" />
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 4, gap: 12 }}>
        {failed.length === 0 ? (
          <EmptyState
            icon={CircleCheck}
            title="Nothing to review"
            text="Rejected actions are listed here with the reason."
          />
        ) : null}
        {failed.map((op) => {
          const job = repo.job(op.jobId);
          return (
            <Card key={op.opId} className="gap-2">
              <Text className="font-inter-semibold text-base text-ink">
                {OP_LABEL[op.type]} · {job?.title ?? 'Unknown job'}
              </Text>
              <Text className="font-inter text-sm text-danger">
                {REASONS[op.errorCode as RejectionCode] ?? op.errorCode}
              </Text>
              {op.type === 'ADD_NOTE' ? (
                <Text className="font-inter text-sm text-ink">“{String(op.payload.text)}”</Text>
              ) : null}
              <Text className="font-inter text-xs text-muted">
                Done at {time(op.occurredAt)}. Photos stay on this phone.
              </Text>
              {job && !job.removed ? (
                <Button
                  variant="secondary"
                  label="Open job"
                  onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.id } })}
                />
              ) : null}
              <Button variant="danger" icon={Trash2} label="Discard" onPress={() => discard(op.opId)} />
            </Card>
          );
        })}
      </ScrollView>
    </View>
  );
}
