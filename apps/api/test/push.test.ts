import request from 'supertest';
import { Job, Operation } from '../src/models';
import { app, bearer, ops, push, scenario, useDatabase } from './helpers';

useDatabase();

const summary = (results: { status: string; code?: string }[]) =>
  results.map((r) => (r.code ? `${r.status}:${r.code}` : r.status));

const fullRun = (jobId: string) => [
  ops.start(jobId),
  ops.note(jobId),
  ops.checkIn(jobId),
  ops.complete(jobId),
];

test('applies a whole job and returns the latest server copy', async () => {
  const { agent, jobId } = await scenario();
  const results = await push(agent.token, fullRun(jobId));

  expect(summary(results)).toEqual(['applied', 'applied', 'applied', 'applied']);
  expect(results.at(-1)!.job).toMatchObject({ id: jobId, status: 'COMPLETED' });
  const stored = await Job.findById(jobId).lean();
  expect(stored!.notes).toHaveLength(1);
  expect(stored!.checkIn!.distanceM).toBeCloseTo(20, 1);
});

test('the same batch twice is all duplicates and changes the job once', async () => {
  const { agent, jobId } = await scenario();
  const batch = fullRun(jobId);
  await push(agent.token, batch);
  const before = await Job.findById(jobId).lean();

  const again = await push(agent.token, batch);

  expect(summary(again)).toEqual(['duplicate', 'duplicate', 'duplicate', 'duplicate']);
  const after = await Job.findById(jobId).lean();
  expect(after!.rev).toBe(before!.rev);
  expect(after!.notes).toHaveLength(1);
});

test('identical batches sent in parallel apply once', async () => {
  const { agent, jobId } = await scenario();
  const batch = fullRun(jobId);

  const [first, second] = await Promise.all([push(agent.token, batch), push(agent.token, batch)]);

  const all = [...summary(first), ...summary(second)];
  expect(all.filter((s) => s === 'applied')).toHaveLength(4);
  expect(all.filter((s) => s === 'duplicate')).toHaveLength(4);
  expect(await Operation.countDocuments()).toBe(4);
  expect((await Job.findById(jobId).lean())!.notes).toHaveLength(1);
});

test('a cancelled job rejects work but still keeps notes', async () => {
  const { dispatcher, agent, jobId } = await scenario();
  await request(app)
    .patch(`/admin/jobs/${jobId}`)
    .set(bearer(dispatcher.token))
    .send({ status: 'CANCELLED' })
    .expect(200);

  const results = await push(agent.token, [ops.start(jobId), ops.note(jobId)]);

  expect(summary(results)).toEqual(['rejected:JOB_CANCELLED', 'applied']);
  expect((await Job.findById(jobId).lean())!.notes).toHaveLength(1);
});

test('completing before starting is illegal', async () => {
  const { agent, jobId } = await scenario();
  expect(summary(await push(agent.token, [ops.complete(jobId)]))).toEqual([
    'rejected:ILLEGAL_TRANSITION',
  ]);
});

test('after a rejection, later work on that job fails but notes apply', async () => {
  const { agent, jobId } = await scenario();
  const results = await push(agent.token, [
    ops.checkIn(jobId),
    ops.note(jobId),
    ops.complete(jobId),
  ]);

  expect(summary(results)).toEqual([
    'rejected:ILLEGAL_TRANSITION',
    'applied',
    'rejected:DEPENDENCY_FAILED',
  ]);
});

test('a replayed rejection gives the same answer', async () => {
  const { agent, jobId } = await scenario();
  const early = ops.complete(jobId);
  await push(agent.token, [early]);
  await push(agent.token, [ops.start(jobId), ops.checkIn(jobId)]);

  expect(summary(await push(agent.token, [early]))).toEqual(['duplicate:ILLEGAL_TRANSITION']);
});

test.each([
  [99, 10, false, 'applied'],
  [101, 10, false, 'rejected:OUT_OF_RANGE'],
  [20, 60, false, 'rejected:OUT_OF_RANGE'],
  [20, 10, true, 'rejected:OUT_OF_RANGE'],
])('check in at %s m, accuracy %s, mocked %s is %s', async (meters, accuracy, mocked, expected) => {
  const { agent, jobId } = await scenario();
  await push(agent.token, [ops.start(jobId)]);

  const results = await push(agent.token, [ops.checkIn(jobId, meters, accuracy, mocked)]);

  expect(summary(results)).toEqual([expected]);
});

test("completion needs keys under the job's own folder", async () => {
  const { agent, jobId } = await scenario();
  await push(agent.token, [ops.start(jobId), ops.checkIn(jobId)]);

  const results = await push(agent.token, [ops.complete(jobId, 'jobs/other/')]);

  expect(summary(results)).toEqual(['rejected:ATTACHMENT_MISSING']);
});

test('an agent cannot touch a job that is not theirs', async () => {
  const { other, jobId } = await scenario();
  const results = await push(other.token, [ops.start(jobId), ops.note(jobId)]);

  expect(summary(results)).toEqual(['rejected:NOT_ASSIGNED', 'rejected:NOT_ASSIGNED']);
  expect(results[0]!.job).toBeUndefined();
});

test('a slightly fast phone clock is accepted, a future time is not', async () => {
  const { agent, jobId } = await scenario();
  const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

  const results = await push(agent.token, [
    { ...ops.note(jobId), occurredAt: inMinutes(2) },
    { ...ops.start(jobId), occurredAt: inMinutes(60) },
  ]);

  expect(summary(results)).toEqual(['applied', 'rejected:INVALID_TIME']);
});

test('one malformed op does not block the rest of the batch', async () => {
  const { agent, jobId } = await scenario();
  const bad = { ...ops.note(jobId), payload: { noteId: 'nope', text: '' } };

  const results = await push(agent.token, [bad, ops.start(jobId)]);

  expect(summary(results)).toEqual(['rejected:INVALID_OP', 'applied']);
  expect(results[0]!.opId).toBe(bad.opId);
});

test('batches over the limit are refused', async () => {
  const { agent, jobId } = await scenario();
  const batch = Array.from({ length: 51 }, () => ops.note(jobId));
  await request(app)
    .post('/sync/push')
    .set(bearer(agent.token))
    .send({ ops: batch })
    .expect(400);
});
