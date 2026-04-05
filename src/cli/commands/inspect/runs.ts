import { loadEnv, type Env } from '../../../config/env.js';
import { summarizeRecentRuns } from '../../../http/runtime-inspection.js';
import { createReviewStateStore, type ReviewStateStore } from '../../../storage/sqlite.js';

import type { CliCommandResult } from '../review.js';

export interface InspectRunsCommandRuntime {
  readonly env?: Env;
  readonly createReviewStateStore?: (options: { databasePath: string }) => ReviewStateStore;
}

export async function runInspectRunsCommand(runtime: InspectRunsCommandRuntime = {}): Promise<CliCommandResult> {
  const env = runtime.env ?? loadEnv();
  const storeFactory = runtime.createReviewStateStore ?? createReviewStateStore;
  const store = storeFactory({ databasePath: env.DATABASE_PATH });
  const shouldCloseStore = runtime.createReviewStateStore === undefined;

  try {
    const reviewRuns = store.listReviewRuns();
    const payload = {
      deliveries: store.listWebhookDeliveries(),
      reviewRuns,
      runSummaries: summarizeRecentRuns(reviewRuns),
      publications: store.listReviewPublications(),
    };

    return {
      exitCode: 0,
      stdout: JSON.stringify(payload, null, 2),
      stderr: '',
    };
  } finally {
    if (shouldCloseStore) {
      store.close();
    }
  }
}
