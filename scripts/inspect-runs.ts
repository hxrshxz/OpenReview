import { loadEnv } from '../src/config/env.js';
import { summarizeRecentRuns } from '../src/http/runtime-inspection.js';
import { createReviewStateStore } from '../src/storage/sqlite.js';

const env = loadEnv();
const store = createReviewStateStore({ databasePath: env.DATABASE_PATH });

try {
  const reviewRuns = store.listReviewRuns();
  const payload = {
    deliveries: store.listWebhookDeliveries(),
    reviewRuns,
    runSummaries: summarizeRecentRuns(reviewRuns),
    publications: store.listReviewPublications(),
  };

  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
} finally {
  store.close();
}
