export * from './constants';
export * from './geo';
export * from './schemas';
export * from './state';

export interface HealthResponse {
  status: 'ok' | 'degraded';
  db: 'up' | 'down';
}
