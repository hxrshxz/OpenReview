import { loadEnv } from '../src/config/env.js';
import { createReviewStateStore } from '../src/storage/sqlite.js';

const env = loadEnv();
const store = createReviewStateStore({ databasePath: env.DATABASE_PATH });

try {
  const payload = {
    deliveries: store.listWebhookDeliveries(),
    reviewRuns: store.listReviewRuns(),
    publications: store.listReviewPublications(),
  };

  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
} finally {
  store.close();
}
