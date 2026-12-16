import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { Job, LocationPoint } from '../src/models';
import {
  app,
  bearer,
  createJob,
  notifications,
  ops,
  pull,
  push,
  scenario,
  SITE,
  useDatabase,
} from './helpers';

useDatabase();
afterAll(() => rm(path.resolve(__dirname, '../.uploads-test'), { recursive: true, force: true }));

describe('auth', () => {
  test('refresh issues new tokens, and tokens are not interchangeable', async () => {
    const { agent } = await scenario();

    const refreshed = await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: agent.body.refreshToken });
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.user.email).toBe('agent1@test.dev');

    await request(app).get('/sync/pull').set(bearer(agent.body.refreshToken)).expect(401);
    await request(app).post('/auth/refresh').send({ refreshToken: agent.token }).expect(401);
  });

  test('rejects bad passwords, missing tokens and the wrong role', async () => {
    const { agent, dispatcher } = await scenario();
    await request(app)
      .post('/auth/login')
      .send({ email: 'agent1@test.dev', password: 'wrong' })
      .expect(401);
    await request(app).get('/sync/pull').expect(401);
    await request(app).get('/admin/jobs').set(bearer(agent.token)).expect(403);
    await request(app).get('/sync/pull').set(bearer(dispatcher.token)).expect(403);
  });
});

describe('pull', () => {
  test('returns only changes after the cursor', async () => {
    const { agent, jobId } = await scenario();
    const first = await pull(agent.token);
    expect(first.changes.map((c: { id: string }) => c.id)).toEqual([jobId]);
    expect((await pull(agent.token, first.cursor)).changes).toEqual([]);

    await push(agent.token, [ops.start(jobId)]);
    const next = await pull(agent.token, first.cursor);
    expect(next.changes).toMatchObject([{ id: jobId, status: 'STARTED' }]);
  });

  test('pages through every job exactly once', async () => {
    const { agent, dispatcher } = await scenario();
    for (let i = 0; i < 4; i++) await createJob(dispatcher.token, agent.id, `Job ${i}`);

    const seen: string[] = [];
    let cursor = 0;
    for (;;) {
      const page = await pull(agent.token, cursor, 2);
      seen.push(...page.changes.map((c: { id: string }) => c.id));
      cursor = page.cursor;
      if (!page.hasMore) break;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  test('a reassigned job is removed for the old agent and new for the other', async () => {
    const { agent, other, dispatcher, jobId } = await scenario();
    const before = await pull(agent.token);

    await request(app)
      .patch(`/admin/jobs/${jobId}`)
      .set(bearer(dispatcher.token))
      .send({ assignedTo: other.id })
      .expect(200);

    const removed = await pull(agent.token, before.cursor);
    expect(removed.changes).toEqual([{ id: jobId, removed: true, rev: removed.cursor }]);
    expect((await pull(other.token)).changes).toMatchObject([{ id: jobId, title: 'Job' }]);
    expect(notifications.slice(-2)).toEqual([
      { userId: other.id, title: 'Job updated' },
      { userId: agent.id, title: 'Job reassigned' },
    ]);
  });
});

test('serves the dispatcher page and its map library', async () => {
  const page = await request(app).get('/').expect(200);
  expect(page.text).toContain('FieldRun dispatcher');
  expect(page.headers['content-security-policy']).toContain('tile.openstreetmap.org');
  await request(app).get('/vendor/leaflet.js').expect(200);
  await request(app).get('/dispatcher.js').expect(200);
  await request(app).get('/vendor/inter/inter-latin-wght-normal.woff2').expect(200);
});

test('a finished job cannot be cancelled', async () => {
  const { agent, dispatcher, jobId } = await scenario();
  await push(agent.token, [ops.start(jobId), ops.checkIn(jobId), ops.complete(jobId)]);

  await request(app)
    .patch(`/admin/jobs/${jobId}`)
    .set(bearer(dispatcher.token))
    .send({ status: 'CANCELLED' })
    .expect(409);
  expect((await Job.findById(jobId).lean())!.status).toBe('COMPLETED');
});

test('location points upload once and report the latest position', async () => {
  const { agent, dispatcher } = await scenario();
  const point = (minutesAgo: number, lat: number) => ({
    pointId: randomUUID(),
    lat,
    lng: SITE.lng,
    accuracy: 12,
    recordedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  });
  const points = [point(5, 26.1), point(1, 26.2)];

  for (let i = 0; i < 2; i++) {
    await request(app)
      .post('/locations/batch')
      .set(bearer(agent.token))
      .send({ points })
      .expect(200);
  }

  expect(await LocationPoint.countDocuments()).toBe(2);
  const res = await request(app).get('/admin/agents/locations').set(bearer(dispatcher.token));
  expect(res.body.locations).toMatchObject([{ agentId: agent.id, lat: 26.2 }]);
});

describe('attachments', () => {
  const sign = (token: string, jobId: string, attachmentId: string) =>
    request(app)
      .post('/attachments/sign')
      .set(bearer(token))
      .send({ jobId, attachmentId, kind: 'photo' });

  test('signs a fixed key and accepts the upload in development', async () => {
    const { agent, jobId } = await scenario();
    const attachmentId = randomUUID();

    const signed = await sign(agent.token, jobId, attachmentId).expect(200);
    expect(signed.body.key).toBe(`jobs/${jobId}/photo-${attachmentId}`);

    const upload = (fields: Record<string, string>) => {
      const req = request(app).post('/dev-uploads');
      for (const [name, value] of Object.entries(fields)) req.field(name, value);
      return req.attach('file', Buffer.from('jpeg'), 'photo.jpg');
    };
    await upload(signed.body.fields).expect(200);
    await upload({ ...signed.body.fields, signature: 'forged' }).expect(401);
    await upload({ ...signed.body.fields, public_id: '../../escape' }).expect(401);
  });

  test('a dispatcher can view the proof of a completed job, an agent cannot', async () => {
    const { agent, dispatcher, jobId } = await scenario();
    const upload = async (kind: 'photo' | 'signature', bytes: string) => {
      const signed = await request(app)
        .post('/attachments/sign')
        .set(bearer(agent.token))
        .send({ jobId, attachmentId: randomUUID(), kind })
        .expect(200);
      const req = request(app).post('/dev-uploads');
      for (const [name, value] of Object.entries<string>(signed.body.fields)) req.field(name, value);
      await req.attach('file', Buffer.from(bytes), 'file').expect(200);
      return { key: signed.body.key as string, fields: signed.body.fields };
    };
    const photo = await upload('photo', 'photo-bytes');
    const signature = await upload('signature', 'signature-bytes');
    const proof = (token: string) =>
      request(app).get(`/admin/jobs/${jobId}/proof`).set(bearer(token));

    await proof(dispatcher.token).expect(404);
    await push(agent.token, [
      ops.start(jobId),
      ops.checkIn(jobId),
      {
        ...ops.complete(jobId),
        payload: { photoKeys: [photo.key], signatureKey: signature.key },
      },
    ]);

    await proof(agent.token).expect(403);
    const { body } = await proof(dispatcher.token).expect(200);
    expect(body.photos).toHaveLength(1);

    const image = await request(app).get(`/${body.photos[0]}`).expect(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    expect(image.body.toString()).toBe('photo-bytes');
    const signed = await request(app).get(`/${body.signature}`).expect(200);
    expect(signed.headers['content-type']).toBe('image/png');

    await request(app).get(`/dev-uploads/${photo.key}`).expect(401);
    await request(app)
      .get(`/dev-uploads/${photo.key}`)
      .query({ expires: photo.fields.timestamp, signature: photo.fields.signature })
      .expect(401);
    const list = await request(app).get('/admin/jobs').set(bearer(dispatcher.token)).expect(200);
    expect(list.body.jobs[0].hasProof).toBe(true);
  });

  test('a past assignee can still sign, a stranger cannot', async () => {
    const { agent, other, dispatcher, jobId } = await scenario();
    await sign(other.token, jobId, randomUUID()).expect(403);

    await request(app)
      .patch(`/admin/jobs/${jobId}`)
      .set(bearer(dispatcher.token))
      .send({ assignedTo: other.id });
    await sign(agent.token, jobId, randomUUID()).expect(200);
  });
});
