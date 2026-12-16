import { CHECK_IN_MAX_ACCURACY_M, CHECK_IN_MAX_DISTANCE_M } from './constants';

export interface LatLng {
  lat: number;
  lng: number;
}

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (deg: number) => (deg * Math.PI) / 180;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A point the given number of metres due north. Used by seeds and tests. */
export function offsetNorth(from: LatLng, meters: number): LatLng {
  return { lat: from.lat + (meters / EARTH_RADIUS_M) * (180 / Math.PI), lng: from.lng };
}

export type CheckInBlock = 'TOO_FAR' | 'LOW_ACCURACY' | 'MOCKED';

/** The same gate on the device (button) and the server (second check). */
export function checkInBlock(input: {
  distanceM: number;
  accuracyM: number;
  mocked?: boolean;
}): CheckInBlock | null {
  if (input.mocked) return 'MOCKED';
  if (!(input.accuracyM < CHECK_IN_MAX_ACCURACY_M)) return 'LOW_ACCURACY';
  if (!(input.distanceM <= CHECK_IN_MAX_DISTANCE_M)) return 'TOO_FAR';
  return null;
}
