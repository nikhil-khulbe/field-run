import mongoose from 'mongoose';
import { createApp } from './app';
import { config } from './config';
import { prepareDatabase } from './models';
import { removeExpiredSandboxes } from './services/demo';

async function main() {
  await mongoose.connect(config.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  await prepareDatabase();
  if (config.DEMO_MODE) {
    // Also run at start, because a free host sleeps between visitors.
    const clean = () =>
      void removeExpiredSandboxes().catch((error: unknown) => console.error(error));
    clean();
    setInterval(clean, 15 * 60 * 1000).unref();
  }
  createApp().listen(config.PORT, () => {
    console.log(`API listening on http://localhost:${config.PORT}`);
  });
}

main().catch((error: unknown) => {
  console.error('API failed to start:', error);
  process.exit(1);
});
