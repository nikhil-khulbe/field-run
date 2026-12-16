/**
 * The chaos script, automated: the phone's real database code and sync engine
 * against the real server over HTTP, with lost responses and a restart.
 */
import { offsetNorth, type SignResponse } from '@fieldrun/shared';
import { rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRepository } from '../../mobile/src/db/repository';
import { createApiClient } from '../../mobile/src/sync/client';
import { createSyncEngine } from '../../mobile/src/sync/engine';
import { testDatabase } from '../../mobile/test/db';
import { Job, Operation } from '../src/models';
import { app, createJob, signIn, SITE, useDatabase } from './helpers';

useDatabase();

let server: Server;
let baseUrl: string;

beforeAll((done) => {
  server = app.listen(0, '127.0.0.1', () => {
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    done();
  });
});
afterAll(async () => {
  server.close();
  await rm(path.resolve(__dirname, '../.uploads-test'), { recursive: true, force: true });
});

type Network = 'online' | 'offline' | 'loses-replies';

function phone(token: string, refreshToken: string) {
  const local = testDatabase({ now: () => Date.now() });
  const network = { state: 'online' as Network };
  const flaky: typeof fetch = async (input, init) => {
    if (network.state === 'offline') throw new TypeError('Network request failed');
    const res = await fetch(input, init);
    // The server has done the work, but the phone never hears about it.
    if (network.state === 'loses-replies' && String(input).endsWith('/sync/push')) {
      throw new TypeError('Network request failed');
    }
    return res;
  };
  const api = createApiClient({
    baseUrl,
    fetch: flaky,
    tokens: {
      get: async () => ({ accessToken: token, refreshToken }),
      set: async () => {},
      expire: async () => {},
    },
  });
  const upload = async (signed: SignResponse) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(signed.fields)) form.append(name, value);
    form.append('file', new Blob(['image bytes']), 'file.jpg');
    const res = await flaky(signed.uploadUrl, { method: 'POST', body: form });
    if (!res.ok) throw new Error(`upload failed: ${res.status}`);
  };
  /** A fresh repository and engine over the same database, like reopening the app. */
  const launch = () => {
    const repo = createRepository(local.db, { uuid: randomUUID, now: () => Date.now() });
    repo.recover();
    return { repo, engine: createSyncEngine({ repo, api, upload }) };
  };
  return { local, network, launch };
}

test('airplane mode, force quit and lost replies end with every op exactly once', async () => {
  const dispatcher = await signIn('dispatcher@test.dev', 'DISPATCHER');
  const agent = await signIn('agent1@test.dev');
  const jobIds: string[] = [];
  for (const title of ['One', 'Two', 'Three']) {
    jobIds.push(await createJob(dispatcher.token, agent.id, title));
  }
  const [first] = jobIds as [string, string, string];

  const device = phone(agent.token, agent.body.refreshToken);
  let run = device.launch();
  expect(await run.engine.sync({ force: true })).toEqual({ ok: true });
  expect(device.local.jobs()).toHaveLength(3);

  device.network.state = 'offline';
  for (const id of jobIds) {
    run.repo.startJob(id);
    run.repo.addNote(id, `Note for ${id}`);
  }
  const fix = { ...offsetNorth(SITE, 30), accuracy: 8, mocked: false };
  run.repo.checkIn(first, fix);
  run.repo.addAttachment(first, 'photo', 'file:///photo.jpg');
  run.repo.addAttachment(first, 'signature', 'file:///signature.png');
  run.repo.completeJob(first);
  expect(await run.engine.sync({ force: true })).toEqual({ ok: false, reason: 'offline' });
  expect(run.repo.openCount()).toBe(8);

  // Back online, but every reply to a push is lost.
  run = device.launch();
  device.network.state = 'loses-replies';
  expect(await run.engine.sync({ force: true })).toEqual({ ok: false, reason: 'offline' });
  expect(await Operation.countDocuments()).toBeGreaterThan(0);

  // Airplane mode again, then another restart, then a good connection.
  device.network.state = 'offline';
  await run.engine.sync({ force: true });
  run = device.launch();
  device.network.state = 'online';
  expect(await run.engine.sync({ force: true })).toEqual({ ok: true });

  expect(run.repo.openCount()).toBe(0);
  expect(run.repo.failedOps()).toEqual([]);
  expect(await Operation.countDocuments()).toBe(8);
  expect(await Operation.countDocuments({ code: null })).toBe(8);

  const stored = await Job.find().sort({ title: 1 }).lean();
  expect(stored.map((j) => [j.title, j.status, j.notes.length])).toEqual([
    ['One', 'COMPLETED', 1],
    ['Three', 'STARTED', 1],
    ['Two', 'STARTED', 1],
  ]);
  expect(device.local.jobs().map((j) => j.syncState)).toEqual(['synced', 'synced', 'synced']);
  expect(device.local.notes()).toHaveLength(3);
});
