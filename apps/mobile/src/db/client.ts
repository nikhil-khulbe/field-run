/** The phone's database. Everything else goes through the repository. */
import { drizzle } from 'drizzle-orm/expo-sqlite';
import * as Crypto from 'expo-crypto';
import { openDatabaseSync } from 'expo-sqlite';
import { createRepository, type Db } from './repository';

export const DB_NAME = 'fieldrun.db';

function open(options: { enableChangeListener?: boolean; useNewConnection?: boolean }) {
  const sqlite = openDatabaseSync(DB_NAME, options);
  // WAL and a timeout: the UI and the background location task write the same file.
  sqlite.execSync('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  return drizzle(sqlite) as unknown as Db;
}

const repositoryFor = (db: Db) =>
  createRepository(db, { uuid: () => Crypto.randomUUID(), now: () => Date.now() });

export const db = open({ enableChangeListener: true });
export const repo = repositoryFor(db);

/** The background task writes through its own connection. */
export const openBackgroundRepository = () => repositoryFor(open({ useNewConnection: true }));
