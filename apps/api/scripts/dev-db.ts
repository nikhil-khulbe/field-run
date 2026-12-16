// Local MongoDB replica set for machines without Docker. Data persists in .mongo-data.
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

async function main() {
  const dbPath = path.resolve(__dirname, '../../../.mongo-data');
  mkdirSync(dbPath, { recursive: true });

  const replSet = await MongoMemoryReplSet.create({
    replSet: { name: 'rs0', storageEngine: 'wiredTiger' },
    instanceOpts: [{ port: 27018, dbPath }],
  });
  console.log(`MongoDB replica set ready: ${replSet.getUri()}`);
  console.log('Press Ctrl+C to stop.');

  process.on('SIGINT', () => {
    void replSet.stop({ doCleanup: false }).then(() => process.exit(0));
  });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
