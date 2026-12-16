/**
 * OpenStreetMap raster tiles through MapLibre: no API key. Offline, tiles not already
 * cached stay blank but the pins and distance still work.
 */
import {
  Camera,
  GeoJSONSource,
  Layer,
  Map,
  type CameraRef,
} from '@maplibre/maplibre-react-native';
import { haversineMeters } from '@fieldrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { Fix } from '../location/useFix';
import { useThemeColors } from '../theme/colors';

type Spot = { lat: number; lng: number };

const STYLE = {
  version: 8 as const,
  sources: {
    osm: {
      type: 'raster' as const,
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© OpenStreetMap contributors',
    },
  },
  layers: [{ id: 'osm', type: 'raster' as const, source: 'osm' }],
};

/** Drawn by the map itself: overlaid React views can be dropped on Android. */
function Dot({ id, lat, lng, color, radius }: Spot & { id: string; color: string; radius: number }) {
  return (
    <GeoJSONSource id={id} data={{ type: 'Point', coordinates: [lng, lat] }}>
      <Layer
        id={`${id}-dot`}
        type="circle"
        paint={{
          'circle-radius': radius,
          'circle-color': color,
          'circle-stroke-width': 3,
          'circle-stroke-color': '#ffffff',
        }}
      />
    </GeoJSONSource>
  );
}

function Trail({ points, color }: { points: Spot[]; color: string }) {
  if (points.length < 2) return null;
  return (
    <GeoJSONSource
      id="trail"
      data={{ type: 'LineString', coordinates: points.map((p) => [p.lng, p.lat]) }}
    >
      <Layer
        id="trail-line"
        type="line"
        layout={{ 'line-cap': 'round', 'line-join': 'round' }}
        paint={{ 'line-color': color, 'line-width': 4, 'line-opacity': 0.55 }}
      />
    </GeoJSONSource>
  );
}

export function JobMap({ lat, lng, me, trail = [] }: Spot & { me?: Fix; trail?: Spot[] }) {
  const colors = useThemeColors();
  const camera = useRef<CameraRef>(null);
  const framed = useRef(false);
  const [ready, setReady] = useState(false);

  // Once, so the map does not jump while the agent is looking at it.
  useEffect(() => {
    if (!ready || !me || framed.current) return;
    framed.current = true;
    const meters = haversineMeters(me, { lat, lng });
    if (meters < 80 || meters > 50_000) return;
    camera.current?.fitBounds(
      [Math.min(lng, me.lng), Math.min(lat, me.lat), Math.max(lng, me.lng), Math.max(lat, me.lat)],
      { padding: { top: 70, right: 50, bottom: 60, left: 50 }, duration: 600 },
    );
  }, [ready, me, lat, lng]);

  return (
    <Map
      style={{ flex: 1 }}
      mapStyle={STYLE}
      logo={false}
      attribution
      // The job panel covers the bottom 24 of the map, and OSM's credit has to stay visible.
      attributionPosition={{ bottom: 32, right: 8 }}
      touchPitch={false}
      onDidFinishLoadingMap={() => setReady(true)}
    >
      <Camera ref={camera} initialViewState={{ center: [lng, lat], zoom: 15.5 }} />
      <Trail points={trail} color={colors.accent} />
      <Dot id="site" lat={lat} lng={lng} color={colors.danger} radius={11} />
      {me ? <Dot id="me" lat={me.lat} lng={me.lng} color={colors.accent} radius={8} /> : null}
    </Map>
  );
}
