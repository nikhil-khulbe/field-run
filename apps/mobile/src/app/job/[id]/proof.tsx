import { router, useLocalSearchParams } from 'expo-router';
import { ArrowLeft, Camera, CircleCheck, Eraser, PenLine, Trash2 } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import SignatureScreen, { type SignatureViewRef } from 'react-native-signature-canvas';
import { Button, Card } from '../../../components/ui';
import { repo } from '../../../db/client';
import { useLive } from '../../../db/useLive';
import { perform } from '../../../lib/actions';
import { saveSignature, takePhoto } from '../../../lib/proof';
import { useThemeColors } from '../../../theme/colors';

// The pad stays white in dark mode, so the signature is always dark ink on paper.
const PAD_STYLE = `
  .m-signature-pad { box-shadow: none; border: none; }
  .m-signature-pad--body { border: none; }
  .m-signature-pad--footer { display: none; }
  body, html { height: 100%; }
`;

function Step({ n, title, done }: { n: number; title: string; done: boolean }) {
  const colors = useThemeColors();
  return (
    <View className="flex-row items-center gap-2">
      {done ? (
        <CircleCheck color={colors.success} size={22} />
      ) : (
        <View className="h-6 w-6 items-center justify-center rounded-full bg-accent/15">
          <Text className="font-inter-semibold text-xs text-accent">{n}</Text>
        </View>
      )}
      <Text className="font-inter-semibold text-base text-ink">{title}</Text>
    </View>
  );
}

export default function ProofScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const colors = useThemeColors();
  const files = useLive(() => repo.attachmentsFor(id));
  const pad = useRef<SignatureViewRef>(null);
  const [drawing, setDrawing] = useState(false);
  const [busy, setBusy] = useState(false);

  const photos = files.filter((f) => f.kind === 'photo');
  const signature = files.find((f) => f.kind === 'signature');

  async function capture() {
    setBusy(true);
    try {
      const uri = await takePhoto();
      if (uri) repo.addAttachment(id, 'photo', uri);
    } catch (error) {
      Alert.alert('Photo not saved', (error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const complete = () => {
    if (perform(() => repo.completeJob(id))) router.back();
  };

  return (
    <View className="flex-1 bg-bg">
      <View className="flex-row items-center gap-3 px-4 pb-2" style={{ paddingTop: insets.top + 8 }}>
        <Pressable
          className="h-12 w-12 items-center justify-center"
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Back"
        >
          <ArrowLeft color={colors.ink} size={22} />
        </Pressable>
        <Text accessibilityRole="header" className="font-inter-bold text-xl text-ink">
          Proof of work
        </Text>
      </View>

      <ScrollView
        scrollEnabled={!drawing}
        contentContainerStyle={{ padding: 20, paddingTop: 4, gap: 12 }}
      >
        <Card className="gap-3">
          <Step n={1} title="Photo" done={photos.length > 0} />
          <View className="flex-row flex-wrap gap-2">
            {photos.map((photo) => (
              <View key={photo.id}>
                <Image
                  source={{ uri: photo.localUri }}
                  className="h-24 w-24 rounded-xl bg-line"
                  accessibilityLabel="Proof photo"
                />
                <Pressable
                  className="absolute right-1 top-1 h-9 w-9 items-center justify-center rounded-full bg-black/60"
                  onPress={() => repo.removeAttachment(photo.id)}
                  accessibilityRole="button"
                  accessibilityLabel="Remove photo"
                >
                  <Trash2 color="#ffffff" size={16} />
                </Pressable>
              </View>
            ))}
          </View>
          <Button
            variant="secondary"
            icon={Camera}
            label={photos.length ? 'Take another' : 'Take photo'}
            busy={busy}
            disabled={photos.length >= 10}
            onPress={capture}
          />
        </Card>

        <Card className="gap-3">
          <Step n={2} title="Customer signature" done={Boolean(signature)} />
          {signature ? (
            <>
              <Image
                source={{ uri: signature.localUri }}
                className="h-40 w-full rounded-xl bg-white"
                resizeMode="contain"
                accessibilityLabel="Saved signature"
              />
              <Button
                variant="secondary"
                icon={Eraser}
                label="Sign again"
                onPress={() => repo.removeAttachment(signature.id)}
              />
            </>
          ) : (
            <>
              <View className="h-48 overflow-hidden rounded-xl border border-line bg-white">
                <SignatureScreen
                  ref={pad}
                  webStyle={PAD_STYLE}
                  onBegin={() => setDrawing(true)}
                  onEnd={() => setDrawing(false)}
                  onOK={(data) => repo.addAttachment(id, 'signature', saveSignature(data))}
                  onEmpty={() => Alert.alert('Nothing to save', 'Ask the customer to sign first.')}
                />
              </View>
              <Button
                variant="secondary"
                icon={Eraser}
                label="Clear"
                onPress={() => pad.current?.clearSignature()}
              />
              <Button icon={PenLine} label="Save signature" onPress={() => pad.current?.readSignature()} />
            </>
          )}
        </Card>
      </ScrollView>

      <View className="border-t border-line bg-surface px-5 pt-3" style={{ paddingBottom: insets.bottom + 12 }}>
        <Button
          icon={CircleCheck}
          label="Complete job"
          disabled={photos.length === 0 || !signature}
          onPress={complete}
        />
      </View>
    </View>
  );
}
