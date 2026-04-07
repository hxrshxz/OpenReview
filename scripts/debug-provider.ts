import { createOpenRouterProvider } from '../src/review/openrouter-provider.js';
import { loadEnv } from '../src/config/env.js';
import { buildReviewPrompt } from '../src/review/prompt.js';
import type { ReviewRequest } from '../src/review/contracts.js';

const env = loadEnv();

const origFetch = globalThis.fetch;
let rawResponseText = '';
(globalThis as any).fetch = async (...args: Parameters<typeof fetch>) => {
  const res = await origFetch(...args);
  const clone = res.clone();
  rawResponseText = await clone.text();
  return res;
};

const provider = createOpenRouterProvider({ env });
const request: ReviewRequest = {
  repository: 'debug/debug-provider',
  pullRequestNumber: 1,
  headSha: 'debug-head-sha',
  title: 'Debug provider output',
  body: '',
  diff: 'diff --git a/src/example.ts b/src/example.ts\n@@ -1 +1 @@\n-const y = 2;\n+const x = 1;\n',
  files: [
    {
      path: 'src/example.ts',
      additions: 1,
      deletions: 1,
    },
  ],
};
const result = await provider.review({
  request,
  prompt: buildReviewPrompt(request),
});

const parsed = JSON.parse(rawResponseText);
const content = parsed?.choices?.[0]?.message?.content ?? '(empty)';
process.stdout.write('=== MODEL OUTPUT ===\n');
process.stdout.write(String(content).slice(0, 3000) + '\n');
process.stdout.write('=== OUTCOME ===\n');
process.stdout.write(`outcome: ${result.outcome}\nerror: ${result.diagnostics?.errorCode ?? 'none'}\n`);
