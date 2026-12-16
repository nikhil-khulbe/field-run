import type { PullResponse, PushResult, RejectionCode, SignResponse } from '@fieldrun/shared';
import { backoffMs } from '../src/sync/backoff';
import { ApiError, createApiClient } from '../src/sync/client';
import { createSyncEngine, MissingFileError, type SyncApi } from '../src/sync/engine';
import { jobDto, testDatabase } from './db';

const FIX = { lat: 26.9124, lng: 75.7873, accuracy: 10, mocked: false };

interface WireOp {
  opId: string;
  type: string;
  jobId: string;
  payload: Record<string, unknown>;
}

/** Remembers opIds like the real server, and can be told to fail. */
function fakeServer() {
  const seen = new Set<string>();
  const state = {
    offline: false,
    /** Apply this many ops of the next push, then answer 500. */
    failAfter: null as number | null,
    reject: new Map<string, RejectionCode>(),
    pages: [] as PullResponse[],
    pulls: [] as number[],
    pushes: [] as string[][],
    applied: [] as string[],
    signed: [] as string[],
    gate: null as Promise<void> | null,
  };
  const check = () => {
    if (state.offline) throw new TypeError('Network request failed');
  };
  const api: SyncApi = {
    async push(raw) {
      await state.gate;
      check();
      const ops = raw as WireOp[];
      state.pushes.push(ops.map((op) => op.type));
      const results: PushResult[] = [];
      for (const [index, op] of ops.entries()) {
        if (state.failAfter === index) {
          state.failAfter = null;
          throw new ApiError(500, 'INTERNAL');
        }
        if (seen.has(op.opId)) {
          results.push({ opId: op.opId, status: 'duplicate' });
          continue;
        }
        const code = state.reject.get(op.type);
        seen.add(op.opId);
        if (!code) state.applied.push(op.type);
        results.push(
          code ? { opId: op.opId, status: 'rejected', code } : { opId: op.opId, status: 'applied' },
        );
      }
      return { results };
    },
    async pull(cursor) {
      check();
      state.pulls.push(cursor);
      return state.pages.shift() ?? { changes: [], cursor, hasMore: false };
    },
    async sign({ jobId, attachmentId, kind }) {
      check();
      const key = `jobs/${jobId}/${kind}-${attachmentId}`;
      state.signed.push(key);
      return { uploadUrl: 'http://upload', fields: {}, key } satisfies SignResponse;
    },
    async sendLocations(points) {
      check();
      return { received: points.length };
    },
  };
  return { api, state };
}

function setup(upload = jest.fn(async () => {})) {
  const t = testDatabase();
  t.repo.applyPull([jobDto('a'), jobDto('b')]);
  const server = fakeServer();
  const engine = createSyncEngine({
    repo: t.repo,
    api: server.api,
    upload,
    now: () => t.clock.now,
    random: () => 0,
  });
  return { ...t, ...server, engine, upload };
}

const statuses = (t: ReturnType<typeof setup>) => t.ops().map((op) => op.status);

describe('writing', () => {
  test('an action changes the job and queues one op', () => {
    const t = setup();
    t.repo.startJob('a');

    expect(t.job('a')).toMatchObject({ status: 'STARTED', syncState: 'pending' });
    expect(t.ops()).toMatchObject([{ type: 'START_JOB', status: 'pending', attempts: 0 }]);
  });

  test('if the outbox insert fails, the job change is rolled back', () => {
    const t = testDatabase({ uuid: () => 'same-id' });
    t.repo.applyPull([jobDto('a'), jobDto('b')]);
    t.repo.startJob('a');

    expect(() => t.repo.startJob('b')).toThrow(/UNIQUE/);
    expect(t.job('b')).toMatchObject({ status: 'ASSIGNED', syncState: 'synced' });
    expect(t.ops()).toHaveLength(1);
  });

  test('illegal actions are refused before anything is written', () => {
    const t = setup();
    expect(() => t.repo.checkIn('a', FIX)).toThrow('ILLEGAL_TRANSITION');
    expect(() => t.repo.completeJob('a')).toThrow('NO_PROOF');
    expect(t.ops()).toEqual([]);
  });
});

describe('sync', () => {
  test('keeps work while offline and sends it in order once online', async () => {
    const t = setup();
    t.state.offline = true;
    t.repo.startJob('a');
    t.repo.addNote('a', 'Gate code 4411');
    expect(await t.engine.sync({ force: true })).toEqual({ ok: false, reason: 'offline' });
    expect(statuses(t)).toEqual(['pending', 'pending']);

    t.state.offline = false;
    expect(await t.engine.sync({ force: true })).toEqual({ ok: true });

    expect(t.state.pushes).toEqual([['START_JOB', 'ADD_NOTE']]);
    expect(statuses(t)).toEqual(['done', 'done']);
    expect(t.job('a').syncState).toBe('synced');
    expect(t.repo.openCount()).toBe(0);
  });

  test('a 500 halfway through a batch is retried without applying twice', async () => {
    const t = setup();
    t.repo.startJob('a');
    t.repo.startJob('b');
    t.state.failAfter = 1;

    expect(await t.engine.sync()).toEqual({ ok: false, reason: 'server' });
    expect(statuses(t)).toEqual(['pending', 'pending']);

    t.clock.now += 2000;
    expect(await t.engine.sync()).toEqual({ ok: true });
    expect(t.state.applied).toEqual(['START_JOB', 'START_JOB']);
    expect(statuses(t)).toEqual(['done', 'done']);
  });

  test('waits out the backoff unless forced', async () => {
    const t = setup();
    t.repo.startJob('a');
    t.state.offline = true;
    await t.engine.sync();
    t.state.offline = false;

    t.clock.now += 1999;
    await t.engine.sync();
    expect(t.state.pushes).toEqual([]);

    await t.engine.sync({ force: true });
    expect(t.state.pushes).toHaveLength(1);
  });

  test('a rejected op fails its dependents, keeps notes and shows the server copy', async () => {
    const t = setup();
    t.repo.startJob('a');
    t.repo.checkIn('a', FIX);
    t.repo.addNote('a', 'Door was locked');
    t.state.reject.set('START_JOB', 'JOB_CANCELLED');
    t.state.reject.set('CHECK_IN', 'DEPENDENCY_FAILED');
    t.state.pages = [
      { changes: [jobDto('a', 5, { status: 'CANCELLED' })], cursor: 5, hasMore: false },
    ];

    await t.engine.sync();

    expect(t.ops().map((op) => [op.status, op.errorCode])).toEqual([
      ['failed', 'JOB_CANCELLED'],
      ['failed', 'DEPENDENCY_FAILED'],
      ['done', null],
    ]);
    expect(t.job('a')).toMatchObject({ status: 'CANCELLED', syncState: 'failed' });

    t.repo.failedOps().forEach((op) => t.repo.discard(op.opId));
    expect(t.job('a').syncState).toBe('synced');
  });

  test('ops left in sending by a crash are sent again and answered as duplicates', async () => {
    const t = setup();
    t.repo.startJob('a');
    const batch = t.repo.nextBatch(50, false);
    await t.api.push(batch);
    t.repo.markSending(batch);

    t.repo.recover();
    await t.engine.sync();

    expect(statuses(t)).toEqual(['done']);
    expect(t.state.applied).toEqual(['START_JOB']);
  });

  test('only one run happens at a time', async () => {
    const t = setup();
    let open!: () => void;
    t.state.gate = new Promise((resolve) => (open = resolve));
    t.repo.startJob('a');

    const first = t.engine.sync();
    const second = t.engine.sync();
    t.repo.startJob('b');
    open();
    await Promise.all([first, second]);

    expect(second).toBe(first);
    expect(t.state.applied).toEqual(['START_JOB', 'START_JOB']);
    expect(t.repo.openCount()).toBe(0);
  });

  test('completion waits for its files and then carries their keys', async () => {
    const t = setup();
    t.repo.startJob('a');
    t.repo.checkIn('a', FIX);
    t.repo.addAttachment('a', 'photo', 'file:///photo.jpg');
    t.repo.addAttachment('a', 'signature', 'file:///signature.png');
    t.repo.completeJob('a');
    t.repo.startJob('b');
    t.upload.mockRejectedValueOnce(new TypeError('Network request failed'));

    expect(await t.engine.sync()).toEqual({ ok: false, reason: 'offline' });
    // The other job was not held up.
    expect(t.state.applied).toEqual(['START_JOB', 'CHECK_IN', 'START_JOB']);
    expect(t.ops()[2]).toMatchObject({ type: 'COMPLETE_JOB', status: 'blocked' });
    expect(t.job('a').status).toBe('COMPLETED');

    expect(await t.engine.sync()).toEqual({ ok: true });
    const completion = t.ops()[2]!;
    expect(completion.status).toBe('done');
    expect(completion.payload).toEqual({
      photoKeys: [expect.stringMatching(/^jobs\/a\/photo-/)],
      signatureKey: expect.stringMatching(/^jobs\/a\/signature-/),
    });
  });

  test('a file that has vanished sends the completion to review', async () => {
    const t = setup(jest.fn().mockRejectedValue(new MissingFileError()));
    t.repo.startJob('a');
    t.repo.checkIn('a', FIX);
    t.repo.addAttachment('a', 'photo', 'file:///gone.jpg');
    t.repo.addAttachment('a', 'signature', 'file:///signature.png');
    t.repo.completeJob('a');

    await t.engine.sync();

    expect(t.repo.failedOps()).toMatchObject([
      { type: 'COMPLETE_JOB', errorCode: 'ATTACHMENT_MISSING' },
    ]);
    // The work done before the photo vanished still reaches the server.
    expect(t.state.applied).toEqual(['START_JOB', 'CHECK_IN']);
    // The agent is back on site and can take the lost photo again.
    expect(t.job('a').status).toBe('CHECKED_IN');
    expect(t.repo.attachmentsFor('a').map((f) => f.kind)).toEqual(['signature']);
  });
});

describe('pull', () => {
  test('skips jobs with unsent work and keeps the cursor below them', async () => {
    const t = setup();
    t.repo.startJob('a');
    t.state.offline = true;
    t.repo.applyPull([]);
    t.state.offline = false;
    t.state.reject.clear();
    // Hold the op back so the pull happens while it is still unsent.
    t.repo.retryLater(t.repo.nextBatch(50, false), () => 60_000);
    t.state.pages = [
      { changes: [jobDto('a', 7, { title: 'Server title' })], cursor: 7, hasMore: true },
      { changes: [jobDto('b', 9, { title: 'New title' })], cursor: 9, hasMore: false },
    ];

    await t.engine.sync();

    expect(t.state.pulls).toEqual([0, 7]);
    expect(t.job('a')).toMatchObject({ title: 'Job a', status: 'STARTED' });
    expect(t.job('b').title).toBe('New title');
    expect(t.repo.cursor()).toBe(6);
  });

  test('a reassigned job is hidden and counted for the banner', async () => {
    const t = setup();
    t.state.pages = [{ changes: [{ id: 'a', removed: true, rev: 4 }], cursor: 4, hasMore: false }];

    await t.engine.sync();

    expect(t.job('a').removed).toBe(true);
    expect(t.repo.get('removedNotice')).toBe('1');
    expect(() => t.repo.startJob('a')).toThrow('NOT_FOUND');
  });

  test('keeps local notes when the server copy arrives', () => {
    const t = setup();
    t.repo.addNote('a', 'Mine');
    t.repo.settle({
      opId: t.ops()[0]!.opId,
      status: 'applied',
      job: jobDto('a', 3, {
        notes: [{ id: 'n2', text: 'Theirs', createdAt: '2026-12-20T10:00:00.000Z' }],
      }),
    });
    expect(t.notes().map((n) => n.text)).toEqual(['Mine', 'Theirs']);
  });
});

test('backoff doubles from 2 s and stops at 5 minutes, with jitter on top', () => {
  expect([1, 2, 3, 4].map((n) => backoffMs(n, () => 0))).toEqual([2000, 4000, 8000, 16000]);
  expect(backoffMs(20, () => 0)).toBe(300_000);
  expect(backoffMs(1, () => 1)).toBe(2400);
});

describe('api client', () => {
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  function client(responses: Response[]) {
    const calls: { url: string; auth?: string }[] = [];
    const session = { accessToken: 'old', refreshToken: 'r1' };
    const expire = jest.fn(async () => {});
    const api = createApiClient({
      baseUrl: 'http://api',
      tokens: {
        get: async () => session,
        set: async (next) => void Object.assign(session, next),
        expire,
      },
      fetch: (async (url, init) => {
        const headers = init?.headers as Record<string, string> | undefined;
        calls.push({ url: String(url), auth: headers?.authorization });
        return responses.shift()!;
      }) as typeof fetch,
    });
    return { api, calls, expire };
  }

  test('refreshes once on 401 and repeats the request', async () => {
    const { api, calls } = client([
      reply(401, {}),
      reply(200, { accessToken: 'new', refreshToken: 'r2' }),
      reply(200, { changes: [], cursor: 0, hasMore: false }),
    ]);

    await api.pull(0);

    expect(calls.map((c) => c.url)).toEqual([
      'http://api/sync/pull?cursor=0',
      'http://api/auth/refresh',
      'http://api/sync/pull?cursor=0',
    ]);
    expect(calls[2]!.auth).toBe('Bearer new');
  });

  test('a dead refresh token signs the user out', async () => {
    const { api, expire } = client([reply(401, {}), reply(401, {})]);
    await expect(api.pull(0)).rejects.toMatchObject({ status: 401 });
    expect(expire).toHaveBeenCalled();
  });
});

test('sent location points are removed after a day, unsent ones never', () => {
  const t = testDatabase();
  const at = (hoursAgo: number) => new Date(t.clock.now - hoursAgo * 3_600_000).toISOString();
  const point = (hoursAgo: number) => ({ lat: 1, lng: 1, accuracy: 5, recordedAt: at(hoursAgo) });
  t.repo.addPoints([point(30), point(1)]);
  t.repo.markPointsSent(t.repo.unsentPoints(10).map((p) => p.pointId));
  t.repo.addPoints([point(40)]);
  expect(t.repo.pointCounts()).toEqual({ total: 2, unsent: 1 });
});
