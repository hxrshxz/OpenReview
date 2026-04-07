/**
 * Live E2E script — reviews a real GitHub PR using the real credentials in .env
 * Usage: npx tsx scripts/live-review-pr.ts [prNumber]
 * Default: reviews PR #3 (feat: add rate limiter utility)
 */
import crypto from 'node:crypto';
import { createAppAuth } from '@octokit/auth-app';
import { Octokit } from '@octokit/rest';
import { loadEnv } from '../src/config/env.js';
import { buildServerRuntime } from '../src/http/server.js';

const INSTALLATION_ID = 121257441;
const REPOSITORY = 'hxrshxz/OpenReview';

const prNumber = Number(process.argv[2] ?? 3);
const deliveryId = `live-e2e-${crypto.randomUUID()}`;

process.stdout.write(`\n🔍 Running live review of ${REPOSITORY}#${prNumber}...\n\n`);

// Fetch the real head SHA of the PR before starting the runtime
const env = loadEnv();
const privateKey = env.GITHUB_APP_PRIVATE_KEY.includes('\\n')
  ? env.GITHUB_APP_PRIVATE_KEY.replace(/\\n/g, '\n')
  : env.GITHUB_APP_PRIVATE_KEY;

const auth = createAppAuth({ appId: env.GITHUB_APP_ID, privateKey });
const installationAuth = await auth({ type: 'installation', installationId: INSTALLATION_ID });
const octokit = new Octokit({ auth: installationAuth.token });

const [owner, repo] = REPOSITORY.split('/') as [string, string];
const { data: pr } = await octokit.rest.pulls.get({ owner, repo, pull_number: prNumber });
const headSha = pr.head.sha;

process.stdout.write(`   PR: ${pr.title}\n`);
process.stdout.write(`   Head SHA: ${headSha}\n\n`);

const runtime = await buildServerRuntime();

// Seed the delivery record so the FK constraint is satisfied.
runtime.store.createWebhookDelivery({
  deliveryId,
  eventName: 'issue_comment',
  action: 'created',
  repository: REPOSITORY,
  pullRequestNumber: prNumber,
  headSha,
  installationId: INSTALLATION_ID,
});

try {
  const result = await runtime.reviewRunner.schedulePullRequestReview({
    deliveryId,
    installationId: INSTALLATION_ID,
    repository: REPOSITORY,
    pullRequestNumber: prNumber,
    headSha,
    triggerSource: 'command',
  });

  const run = runtime.store.findReviewRun(result.reviewRunId);
  const publication = runtime.store.listReviewPublications().find(p => p.reviewRunId === result.reviewRunId);

  process.stdout.write(`\n✅ Review complete\n`);
  process.stdout.write(`   Run ID:      ${result.reviewRunId}\n`);
  process.stdout.write(`   Head SHA:    ${run?.headSha ?? '?'}\n`);
  process.stdout.write(`   Outcome:     ${result.reviewResult?.outcome ?? 'unknown'}\n`);
  process.stdout.write(`   Findings:    ${result.reviewResult?.findings?.length ?? 0}\n`);
  process.stdout.write(`   Check run:   ${publication?.checkRunId ?? 'none'}\n`);
  process.stdout.write(`   PR comment:  ${publication?.summaryCommentId ?? 'skipped (zero findings)'}\n`);
  process.stdout.write(`\n   Summary: ${result.reviewResult?.summary ?? ''}\n`);

  if (result.reviewResult?.findings?.length) {
    process.stdout.write('\n   Findings:\n');
    for (const f of result.reviewResult.findings) {
      process.stdout.write(`   • [${f.severity.toUpperCase()}] ${f.path}:${f.line} — ${f.title}\n`);
    }
  }

  process.stdout.write(`\n   → https://github.com/${REPOSITORY}/pull/${prNumber}\n\n`);
} catch (error) {
  process.stderr.write(`\n❌ Review failed: ${error instanceof Error ? error.message : String(error)}\n\n`);
  process.exitCode = 1;
} finally {
  await runtime.close();
}
