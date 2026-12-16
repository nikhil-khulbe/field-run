/**
 * Background location during a shift. Import this from the root layout: the task must
 * be defined at module top level, or Android cannot run it after waking the app.
 */
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { openBackgroundRepository, repo } from '../db/client';

const SHIFT_TASK = 'fieldrun-shift-location';

let background: ReturnType<typeof openBackgroundRepository> | undefined;

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(
  SHIFT_TASK,
  async ({ data, error }) => {
    if (error || !data) return;
    background ??= openBackgroundRepository();
    background.addPoints(
      data.locations
        .filter((location) => !location.mocked)
        .map(({ coords, timestamp }) => ({
          lat: coords.latitude,
          lng: coords.longitude,
          accuracy: coords.accuracy ?? 0,
          recordedAt: new Date(timestamp).toISOString(),
        })),
    );
  },
);

export async function startShift(): Promise<void> {
  await Location.startLocationUpdatesAsync(SHIFT_TASK, {
    accuracy: Location.Accuracy.Balanced,
    distanceInterval: 50,
    timeInterval: 30_000,
    showsBackgroundLocationIndicator: true,
    pausesUpdatesAutomatically: false,
    foregroundService: {
      notificationTitle: 'Shift in progress',
      notificationBody: 'FieldRun is recording your location.',
      notificationColor: '#2554e8',
    },
  });
  repo.set('shift', 'on');
}

export async function stopShift(): Promise<void> {
  if (await Location.hasStartedLocationUpdatesAsync(SHIFT_TASK)) {
    await Location.stopLocationUpdatesAsync(SHIFT_TASK);
  }
  repo.set('shift', 'off');
}

export const isShiftOn = () => repo.get('shift') === 'on';
