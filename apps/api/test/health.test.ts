import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../src/app';

let replSet: MongoMemoryReplSet;

beforeAll(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
});

afterAll(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

test('health reports ok when the database is up', async () => {
  const res = await request(createApp()).get('/health');
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ status: 'ok', db: 'up' });
});

test('the test database supports transactions', async () => {
  const collection = mongoose.connection.collection('tx_check');
  await collection.insertOne({ seed: true });

  const session = await mongoose.startSession();
  await expect(
    session.withTransaction(async () => {
      await collection.insertOne({ rolledBack: true }, { session });
      throw new Error('abort');
    }),
  ).rejects.toThrow('abort');
  await session.endSession();

  expect(await collection.countDocuments()).toBe(1);
});

test('health reports degraded when the database is down', async () => {
  await mongoose.disconnect();
  const res = await request(createApp()).get('/health');
  expect(res.status).toBe(503);
  expect(res.body).toEqual({ status: 'degraded', db: 'down' });
});
