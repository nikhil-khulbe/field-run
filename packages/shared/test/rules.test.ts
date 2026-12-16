import {
  applyOp,
  canCancel,
  checkInBlock,
  haversineMeters,
  JOB_STATUSES,
  offsetNorth,
  OP_TYPES,
  opSchema,
} from '../src';

const LEGAL = new Map([
  ['ASSIGNED:START_JOB', 'STARTED'],
  ['STARTED:CHECK_IN', 'CHECKED_IN'],
  ['CHECKED_IN:COMPLETE_JOB', 'COMPLETED'],
]);

describe('state machine', () => {
  const cases = JOB_STATUSES.flatMap((status) => OP_TYPES.map((type) => [status, type] as const));

  test.each(cases)('%s + %s', (status, type) => {
    const result = applyOp(status, type);
    if (type === 'ADD_NOTE') return expect(result).toEqual({ ok: true, status });
    const to = LEGAL.get(`${status}:${type}`);
    if (to) return expect(result).toEqual({ ok: true, status: to });
    const code = status === 'CANCELLED' ? 'JOB_CANCELLED' : 'ILLEGAL_TRANSITION';
    return expect(result).toEqual({ ok: false, code });
  });

  test('only unfinished jobs can be cancelled', () => {
    expect(JOB_STATUSES.filter(canCancel)).toEqual(['ASSIGNED', 'STARTED', 'CHECKED_IN']);
  });
});

describe('geofence', () => {
  const site = { lat: 26.9124, lng: 75.7873 };

  test('measures distance in metres', () => {
    expect(haversineMeters(site, site)).toBe(0);
    expect(haversineMeters(site, offsetNorth(site, 99))).toBeCloseTo(99, 3);
    // One degree of latitude is about 111.2 km.
    expect(haversineMeters({ lat: 0, lng: 0 }, { lat: 1, lng: 0 })).toBeCloseTo(111195, -1);
  });

  test.each([
    [99, 10, false, null],
    [100, 10, false, null],
    [101, 10, false, 'TOO_FAR'],
    [10, 49, false, null],
    [10, 50, false, 'LOW_ACCURACY'],
    [10, 10, true, 'MOCKED'],
    [Number.NaN, 10, false, 'TOO_FAR'],
  ])('%s m, accuracy %s, mocked %s', (distanceM, accuracyM, mocked, expected) => {
    expect(checkInBlock({ distanceM, accuracyM, mocked })).toBe(expected);
  });
});

test('op schema rejects a completion without proof', () => {
  const op = {
    opId: '7b0c1d2e-3f40-4a5b-8c6d-7e8f90a1b2c3',
    jobId: 'j1',
    occurredAt: new Date().toISOString(),
    type: 'COMPLETE_JOB',
    payload: { photoKeys: [], signatureKey: 'x' },
  };
  expect(opSchema.safeParse(op).success).toBe(false);
});
