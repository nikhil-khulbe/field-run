import type { DemoSession } from '@fieldrun/shared';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { Job, LocationPoint, Operation, Sandbox, User } from '../src/models';
import { MAX_SANDBOX_JOBS, removeExpiredSandboxes, SANDBOX_HOURS } from '../src/services/demo';
import { app, bearer, ops, pull, push, scenario, useDatabase } from './helpers';

useDatabase();

const demoApp = createApp({ demo: true, notify: async () => {} });
const PUNE = { lat: 18.5204, lng: 73.8567 };

async function sandbox(center?: typeof PUNE): Promise<DemoSession> {
  const res = await request(demoApp).post('/demo/session').send({ center }).expect(201);
  return res.body;
}

const get = async (token: string, url: string) =>
  (await request(app).get(url).set(bearer(token)).expect(200)).body;
const jobsOf = async (token: string) => (await get(token, '/admin/jobs')).jobs;

describe('demo mode', () => {
  test('is off unless it is switched on', async () => {
    await request(app).get('/demo').expect(404);
    await request(app).post('/demo/session').send({}).expect(404);
    await request(demoApp).get('/demo').expect(200, { enabled: true });
  });

  test('gives a visitor sample jobs where they are', async () => {
    const demo = await sandbox(PUNE);
    const { changes } = await pull(demo.agent.accessToken);
    const first = changes.find((j: { title: string }) => j.title === 'Router installation');
    expect(first).toMatchObject({ lat: PUNE.lat, lng: PUNE.lng, status: 'ASSIGNED' });

    const results = await push(demo.agent.accessToken, [
      ops.start(first.id),
      { ...ops.checkIn(first.id), payload: { ...PUNE, accuracy: 10, mocked: false } },
    ]);
    expect(results.map((r) => r.status)).toEqual(['applied', 'applied']);
  });

  test('the sample proof can be opened', async () => {
    const demo = await sandbox();
    const jobs = await jobsOf(demo.dispatcher.accessToken);
    const done = jobs.find((j: { hasProof: boolean }) => j.hasProof);
    const proof = await get(demo.dispatcher.accessToken, `/admin/jobs/${done.id}/proof`);
    for (const url of [...proof.photos, proof.signature]) {
      await request(app).get(`/${url}`).expect(200);
    }
  });

  test('the account can be typed into another device', async () => {
    const demo = await sandbox();
    const res = await request(app)
      .post('/auth/login')
      .send({ email: demo.dispatcher.user.email, password: demo.password })
      .expect(200);
    // Signing in again stays inside the same sandbox.
    expect(await jobsOf(res.body.accessToken)).toHaveLength(8);
  });

  test('visitors and real accounts cannot see or change each other', async () => {
    const real = await scenario();
    const mine = await sandbox();
    const theirs = await sandbox(PUNE);
    const theirJob = (await jobsOf(theirs.dispatcher.accessToken))[0];
    const myToken = mine.dispatcher.accessToken;

    expect(await jobsOf(myToken)).toHaveLength(8);
    expect(await jobsOf(real.dispatcher.token)).toHaveLength(1);
    expect((await get(myToken, '/admin/agents')).agents).toHaveLength(2);
    expect((await get(real.dispatcher.token, '/admin/agents')).agents).toHaveLength(2);
    expect((await get(myToken, '/admin/agents/locations')).locations).toHaveLength(1);
    expect((await get(real.dispatcher.token, '/admin/agents/locations')).locations).toHaveLength(0);

    const patch = (token: string, id: string, body: object) =>
      request(app).patch(`/admin/jobs/${id}`).set(bearer(token)).send(body);
    await patch(myToken, theirJob.id, { status: 'CANCELLED' }).expect(404);
    await patch(myToken, real.jobId, { status: 'CANCELLED' }).expect(404);
    await patch(real.dispatcher.token, theirJob.id, { status: 'CANCELLED' }).expect(404);
    await request(app).get(`/admin/jobs/${theirJob.id}/proof`).set(bearer(myToken)).expect(404);

    const myJob = (await jobsOf(myToken))[0];
    await patch(myToken, myJob.id, { assignedTo: theirs.agent.user.id }).expect(400);
    await patch(myToken, myJob.id, { assignedTo: real.agent.id }).expect(400);
  });

  test('a visitor cannot add jobs without end', async () => {
    const demo = await sandbox();
    const token = demo.dispatcher.accessToken;
    const add = () =>
      request(app)
        .post('/admin/jobs')
        .set(bearer(token))
        .send({
          title: 'Extra',
          customerName: 'Customer',
          address: '1 Road',
          ...PUNE,
          scheduledFor: new Date().toISOString(),
          assignedTo: demo.agent.user.id,
        });
    for (let count = 8; count < MAX_SANDBOX_JOBS; count++) await add().expect(201);
    await add().expect(409, { error: 'DEMO_LIMIT' });
  });

  test('a sandbox is removed with everything in it after a day', async () => {
    const real = await scenario();
    const demo = await sandbox();
    const job = (await pull(demo.agent.accessToken)).changes[0];
    await push(demo.agent.accessToken, [ops.note(job.id)]);
    await request(app)
      .post('/locations/batch')
      .set(bearer(demo.agent.accessToken))
      .send({
        points: [
          { pointId: randomUUID(), ...PUNE, accuracy: 10, recordedAt: new Date().toISOString() },
        ],
      })
      .expect(200);

    expect(await removeExpiredSandboxes()).toBe(0);
    const tomorrow = Date.now() + (SANDBOX_HOURS + 1) * 60 * 60 * 1000;
    expect(await removeExpiredSandboxes(tomorrow)).toBe(1);

    expect(await Sandbox.countDocuments()).toBe(0);
    expect(await Operation.countDocuments()).toBe(0);
    expect(await LocationPoint.countDocuments()).toBe(0);
    expect(await Job.countDocuments()).toBe(1);
    expect(await User.countDocuments()).toBe(3);
    expect(await jobsOf(real.dispatcher.token)).toHaveLength(1);
    await request(app)
      .post('/auth/refresh')
      .send({ refreshToken: demo.agent.refreshToken })
      .expect(401);
  });
});
