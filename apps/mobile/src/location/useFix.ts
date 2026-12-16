import * as Location from 'expo-location';
import { useEffect, useState } from 'react';

export interface Fix {
  lat: number;
  lng: number;
  accuracy: number;
  mocked: boolean;
}

export type FixState =
  | { state: 'searching' }
  | { state: 'denied' }
  | { state: 'fix'; fix: Fix };

const toFix = ({ coords, mocked }: Location.LocationObject): Fix => ({
  lat: coords.latitude,
  lng: coords.longitude,
  accuracy: coords.accuracy ?? Number.MAX_SAFE_INTEGER,
  mocked: mocked ?? false,
});

/**
 * Live position while a screen is open. High accuracy, because balanced accuracy is
 * often worse than the 50 m the check-in gate needs.
 */
export function useFix(enabled: boolean): FixState {
  const [value, setValue] = useState<FixState>({ state: 'searching' });

  useEffect(() => {
    if (!enabled) return;
    let subscription: Location.LocationSubscription | undefined;
    let closed = false;

    void (async () => {
      const { granted } = await Location.requestForegroundPermissionsAsync();
      if (closed) return;
      if (!granted) return setValue({ state: 'denied' });
      subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 2000, distanceInterval: 1 },
        (location) => setValue({ state: 'fix', fix: toFix(location) }),
      );
      if (closed) subscription.remove();
    })().catch(() => setValue({ state: 'denied' }));

    return () => {
      closed = true;
      subscription?.remove();
    };
  }, [enabled]);

  return value;
}
