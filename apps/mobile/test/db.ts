/** An in-memory database built with the same migrations as the phone. */
import type { JobDto } from '@fieldrun/shared';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { createRepository, type Db, type Deps } from '../src/db/repository';
import { jobs, jobNotes, outbox } from '../src/db/schema';

export function testDatabase(overrides: Partial<Deps> = {}) {
  const sqlite = new Database(':memory:');
  const orm = drizzle(sqlite);
  migrate(orm, { migrationsFolder: path.resolve(__dirname, '../src/db/migrations') });
  const db = orm as unknown as Db;

  const clock = { now: Date.parse('2026-12-20T09:00:00Z') };
  const repo = createRepository(db, { uuid: randomUUID, now: () => clock.now, ...overrides });

  return {
    repo,
    clock,
    db,
    jobs: () => orm.select().from(jobs).all(),
    job: (id: string) => orm.select().from(jobs).all().find((j) => j.id === id)!,
    ops: () => orm.select().from(outbox).all(),
    notes: () => orm.select().from(jobNotes).all(),
  };
}

export const jobDto = (id: string, rev = 1, over: Partial<JobDto> = {}): JobDto => ({
  id,
  title: `Job ${id}`,
  customerName: 'Customer',
  address: '1 Test Road',
  lat: 26.9124,
  lng: 75.7873,
  status: 'ASSIGNED',
  scheduledFor: '2026-12-20T09:00:00.000Z',
  rev,
  notes: [],
  ...over,
});
