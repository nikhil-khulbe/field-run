import { offsetNorth, type Op, type PushResult } from '@fieldrun/shared';
import bcrypt from 'bcryptjs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createApp } from '../src/app';
import { prepareDatabase, User } from '../src/models';
import type { Notifier } from '../src/services/notify';

export const SITE = { lat: 26.9124, lng: 75.7873 };
const PASSWORD = 'password123';

export const notifications: { userId: string; title: string }[] = [];
const notify: Notifier = async (userId, message) => {
  notifications.push({ userId, title: message.title });
};

export const app = createApp({ notify });

let replSet: MongoMemoryReplSet;

/** Gives each test file its own replica set, emptied between tests. */
export function useDatabase() {
  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
  });
  beforeEach(async () => {
    await mongoose.connection.dropDatabase();
    await prepareDatabase();
    notifications.length = 0;
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await replSet.stop();
  });
}

export async function signIn(email: string, role: 'AGENT' | 'DISPATCHER' = 'AGENT') {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const user = await User.create({ email, passwordHash, role });
  const res = await request(app).post('/auth/login').send({ email, password: PASSWORD });
  return { id: String(user._id), token: res.body.accessToken as string, body: res.body };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export async function createJob(dispatcherToken: string, agentId: string, title = 'Job') {
  const res = await request(app)
    .post('/admin/jobs')
    .set(bearer(dispatcherToken))
    .send({
      title,
      customerName: 'Customer',
      address: '1 Test Road',
      ...SITE,
      scheduledFor: new Date().toISOString(),
      assignedTo: agentId,
    });
  expect(res.status).toBe(201);
  return res.body.job.id as string;
}

export async function scenario() {
  const dispatcher = await signIn('dispatcher@test.dev', 'DISPATCHER');
  const agent = await signIn('agent1@test.dev');
  const other = await signIn('agent2@test.dev');
  const jobId = await createJob(dispatcher.token, agent.id);
  return { dispatcher, agent, other, jobId };
}

const base = (jobId: string) => ({
  opId: randomUUID(),
  jobId,
  occurredAt: new Date().toISOString(),
});

export const ops = {
  start: (jobId: string): Op => ({ ...base(jobId), type: 'START_JOB', payload: {} }),
  checkIn: (jobId: string, metersAway = 20, accuracy = 10, mocked = false): Op => ({
    ...base(jobId),
    type: 'CHECK_IN',
    payload: { ...offsetNorth(SITE, metersAway), accuracy, mocked },
  }),
  note: (jobId: string, text = 'Gate code 4411'): Op => ({
    ...base(jobId),
    type: 'ADD_NOTE',
    payload: { noteId: randomUUID(), text },
  }),
  complete: (jobId: string, prefix = `jobs/${jobId}/`): Op => ({
    ...base(jobId),
    type: 'COMPLETE_JOB',
    payload: { photoKeys: [`${prefix}photo-1`], signatureKey: `${prefix}signature-1` },
  }),
};

export async function push(token: string, batch: unknown[]): Promise<PushResult[]> {
  const res = await request(app).post('/sync/push').set(bearer(token)).send({ ops: batch });
  expect(res.status).toBe(200);
  return res.body.results;
}

export async function pull(token: string, cursor = 0, limit?: number) {
  const res = await request(app)
    .get('/sync/pull')
    .query(limit ? { cursor, limit } : { cursor })
    .set(bearer(token));
  expect(res.status).toBe(200);
  return res.body;
}
