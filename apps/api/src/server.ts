import mongoose from 'mongoose';
import { createApp } from './app';
import { config } from './config';
import { prepareDatabase } from './models';

async function main() {
  await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  await prepareDatabase();
  createApp().listen(config.PORT, () => {
    console.log(`API listening on http://localhost:${config.PORT}`);
  });
}

main().catch((error: unknown) => {
  console.error('API failed to start:', error);
  process.exit(1);
});
