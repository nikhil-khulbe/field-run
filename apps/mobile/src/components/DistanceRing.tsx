import { CHECK_IN_MAX_DISTANCE_M, type CheckInBlock } from '@fieldrun/shared';
import { Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { distance } from '../lib/format';
import { useThemeColors } from '../theme/colors';

const SIZE = 132;
const STROKE = 10;
const RADIUS = (SIZE - STROKE) / 2;
const LENGTH = 2 * Math.PI * RADIUS;
/** The ring is empty at this distance and full at the check-in limit. */
const FAR_M = 600;

export const BLOCK_REASON: Record<CheckInBlock, string> = {
  TOO_FAR: `Move within ${CHECK_IN_MAX_DISTANCE_M} m of the site to check in.`,
  LOW_ACCURACY: 'GPS is not accurate enough yet. Move into the open and wait.',
  MOCKED: 'Turn off the mock location app to check in.',
};

export function DistanceRing({
  meters,
  accuracy,
  block,
}: {
  meters: number;
  accuracy: number;
  block: CheckInBlock | null;
}) {
  const colors = useThemeColors();
  const closeness = Math.min(
    1,
    Math.max(0.03, (FAR_M - meters) / (FAR_M - CHECK_IN_MAX_DISTANCE_M)),
  );
  return (
    <View className="flex-row items-center gap-4" accessibilityLiveRegion="polite">
      <View style={{ width: SIZE, height: SIZE }}>
        <Svg width={SIZE} height={SIZE} style={{ transform: [{ rotate: '-90deg' }] }}>
          <Circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            stroke={colors.line}
            strokeWidth={STROKE}
            fill="none"
          />
          <Circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            stroke={block ? colors.accent : colors.success}
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={`${LENGTH * closeness} ${LENGTH}`}
            fill="none"
          />
        </Svg>
        <View className="absolute inset-0 items-center justify-center">
          <Text className="font-inter-bold text-2xl text-ink">{distance(meters)}</Text>
          <Text className="font-inter text-xs text-muted">away</Text>
        </View>
      </View>
      <View className="flex-1 gap-1">
        <Text
          className={`font-inter-semibold text-base ${block ? 'text-ink' : 'text-success'}`}
        >
          {block ? 'Not there yet' : 'You can check in'}
        </Text>
        {block ? (
          <Text className="font-inter text-sm text-muted">{BLOCK_REASON[block]}</Text>
        ) : null}
        <Text className="font-inter text-xs text-muted">GPS accuracy {distance(accuracy)}</Text>
      </View>
    </View>
  );
}
