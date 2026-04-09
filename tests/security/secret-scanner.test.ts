import { describe, expect, it, vi } from 'vitest';

import {
  scanDiffForSecrets,
  scanDiffForSecretsEnhanced,
} from '../../src/security/secret-scanner.js';
import { shouldInspectLine } from '../../src/security/secret-validation.js';
import {
  NoOpSecretVerifier,
  CompositeSecretVerifier,
  safeVerify,
} from '../../src/security/secret-verifier.js';
import type { SecretVerifier } from '../../src/security/secret-verifier.js';
import { HeuristicSecretTriage, safeTriage } from '../../src/security/secret-triage.js';
import type { SecretDetectionResult } from '../../src/review/contracts.js';

function buildSingleLineDiff(path: string, line: string): string {
  return `--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n export const fixture = {};\n+${line}\n`;
}

describe('secret scanner layered deterministic pipeline', () => {
  it('keeps provider-specific coverage for current secret patterns', () => {
    const jwt = [
      Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url'),
      Buffer.from(JSON.stringify({ sub: 'scanner-test', aud: 'openreview' })).toString('base64url'),
      'signature-value-for-tests',
    ].join('.');
    const discordUserId = Buffer.from('123456789012345678').toString('base64url');
    const discordToken = `${discordUserId}.abcdef.ABCDEFGHIJKLMNOPQRSTUVWXYZ1`;

    const cases = [
      {
        name: 'aws access key',
        path: 'src/aws.ts',
        line: "export const awsKey = 'AKIAIOSFODNN7AAAAAAA';",
        ruleId: 'aws-access-key',
      },
      {
        name: 'github token',
        path: 'src/github.ts',
        line: "export const githubToken = 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijkl';",
        ruleId: 'github-token',
      },
      {
        name: 'github fine-grained token',
        path: 'src/github.ts',
        line: "export const githubFineGrained = 'github_pat_abcdefghijklmnopqrstuvwxyzAB';",
        ruleId: 'github-fine-grained',
      },
      {
        name: 'aws secret key',
        path: 'src/aws.ts',
        line: "export const SecretAccessKey = 'abcdEFGHijklMNOPqrstUVWXyz0123456789+/AB';",
        ruleId: 'aws-secret-key',
      },
      {
        name: 'slack token',
        path: 'src/slack.ts',
        line: "export const slackToken = 'xoxb-123456789012-abcdefghijklmnop';",
        ruleId: 'slack-token',
      },
      {
        name: 'slack webhook',
        path: 'src/slack.ts',
        line: "export const webhook = 'https://hooks.slack.com/services/TAAAAAAAA/BBBBBBBBB/abcdefghijklmnopqrstuvwx';",
        ruleId: 'slack-webhook',
      },
      {
        name: 'stripe live key',
        path: 'src/stripe.ts',
        line: "export const stripeKey = 'sk_live_1234567890abcdefghijklmn';",
        ruleId: 'stripe-key',
      },
      {
        name: 'openai project key without keyword trigger',
        path: 'src/openai.ts',
        line: "const value = 'sk-proj-abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789';",
        ruleId: 'openai-api-key-v2',
      },
      {
        name: 'jwt token',
        path: 'src/jwt.ts',
        line: `export const jwt = '${jwt}';`,
        ruleId: 'jwt-token',
      },
      {
        name: 'private key pem header',
        path: 'certs/server.pem',
        line: '-----BEGIN RSA PRIVATE KEY-----',
        ruleId: 'private-key-pem',
      },
      {
        name: 'database url',
        path: 'src/database.ts',
        line: "export const databaseUrl = 'postgres://openreview:supersecret@db.internal:5432/app';",
        ruleId: 'database-url',
      },
      {
        name: 'connection string',
        path: 'src/queue.ts',
        line: "export const redisUrl = 'redis://openreview:supersecret@cache.internal:6379/0';",
        ruleId: 'connection-string',
      },
      {
        name: 'discord bot token',
        path: 'src/discord.ts',
        line: `export const token = '${discordToken}';`,
        ruleId: 'discord-token',
      },
      {
        name: 'mailchimp api key without keyword trigger',
        path: 'src/mailchimp.ts',
        line: "const value = '1234567890abcdef1234567890abcdef-us21';",
        ruleId: 'mailchimp-api-key',
      },
    ] as const;

    for (const testCase of cases) {
      const results = scanDiffForSecrets(buildSingleLineDiff(testCase.path, testCase.line));

      expect(
        results.some((result) => result.ruleId === testCase.ruleId),
        `expected ${testCase.name} to be detected`,
      ).toBe(true);
    }
  });

  it('detects a discord token on a neutral line through the cheap gate', () => {
    const discordUserId = Buffer.from('123456789012345678').toString('base64url');
    const discordToken = `${discordUserId}.abcdef.ABCDEFGHIJKLMNOPQRSTUVWXYZ1`;

    const results = scanDiffForSecrets(
      buildSingleLineDiff('src/discord.ts', `const value = '${discordToken}';`),
    );

    expect(results).toHaveLength(1);
    expect(results[0]!.ruleId).toBe('discord-token');
  });

  it('detects a twilio key on a neutral line through the cheap gate', () => {
    const twilioKey = `SK${'7'.repeat(32)}`;

    const results = scanDiffForSecrets(
      buildSingleLineDiff('src/twilio.ts', `const value = '${twilioKey}';`),
    );

    expect(results).toHaveLength(1);
    expect(results[0]!.ruleId).toBe('twilio-key');
  });

  it('detects an alphabetic twilio key on a neutral line through the cheap gate', () => {
    const twilioKey = `SK${'A'.repeat(32)}`;

    const results = scanDiffForSecrets(
      buildSingleLineDiff('src/twilio.ts', `const value = '${twilioKey}';`),
    );

    expect(results).toHaveLength(1);
    expect(results[0]!.ruleId).toBe('twilio-key');
  });

  it('detects a mailchimp key with a higher us suffix on a neutral line through the cheap gate', () => {
    const mailchimpKey = '1234567890abcdef1234567890abcdef-us30';

    const results = scanDiffForSecrets(
      buildSingleLineDiff('src/mailchimp.ts', `const value = '${mailchimpKey}';`),
    );

    expect(results).toHaveLength(1);
    expect(results[0]!.ruleId).toBe('mailchimp-api-key');
  });

  it('keeps valid provider detections when example appears outside the candidate value', () => {
    const diff = buildSingleLineDiff(
      'src/example-config.ts',
      "export const exampleWebhook = 'https://hooks.slack.com/services/TAAAAAAAA/BBBBBBBBB/abcdefghijklmnopqrstuvwx'; // example integration",
    );

    const results = scanDiffForSecrets(diff);

    expect(results).toHaveLength(1);
    expect(results[0]!.ruleId).toBe('slack-webhook');
  });

  it('rejects malformed provider-shaped candidates during structural validation', () => {
    const malformedJwt = 'eyJub3QiOiJqc29uIn0=.eyJzdGlsbE5vdCI6Impzb24ifQ==.signature-value';
    const malformedDiscordId = Buffer.from('1234567890abcdefghi').toString('base64url');
    const malformedDiscordToken = `${malformedDiscordId}.abcdef.ABCDEFGHIJKLMNOPQRSTUVWXYZ1`;
    const malformedOpenAiV1 = 'sk-@@@@@@@@@@@@@@@@@@@@T3BlbkFJ####################';
    const malformedOpenAiV2 = 'sk-proj-@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@';
    const malformedAnthropic = `sk-ant-${'x'.repeat(40)}`;
    const malformedSendGrid = `SG.${'a'.repeat(10)}.${'b'.repeat(20)}`;
    const malformedPypi = `pypi-${'x'.repeat(20)}`;

    const jwtResults = scanDiffForSecrets(
      buildSingleLineDiff('src/auth.ts', `export const jwt = '${malformedJwt}';`),
    );
    const tokenResults = scanDiffForSecrets(
      buildSingleLineDiff('src/auth.ts', `export const token = '${malformedJwt}';`),
    );
    const discordResults = scanDiffForSecrets(
      buildSingleLineDiff('src/discord.ts', `export const token = '${malformedDiscordToken}';`),
    );
    const openAiV1Results = scanDiffForSecrets(
      buildSingleLineDiff('src/openai.ts', `const value = '${malformedOpenAiV1}';`),
    );
    const openAiV2Results = scanDiffForSecrets(
      buildSingleLineDiff('src/openai.ts', `const value = '${malformedOpenAiV2}';`),
    );
    const anthropicResults = scanDiffForSecrets(
      buildSingleLineDiff('src/anthropic.ts', `const value = '${malformedAnthropic}';`),
    );
    const sendGridResults = scanDiffForSecrets(
      buildSingleLineDiff('src/sendgrid.ts', `const value = '${malformedSendGrid}';`),
    );
    const pypiResults = scanDiffForSecrets(
      buildSingleLineDiff('src/python.ts', `const value = '${malformedPypi}';`),
    );

    expect(jwtResults).toEqual([]);
    expect(tokenResults).toEqual([]);
    expect(discordResults).toEqual([]);
    expect(openAiV1Results).toEqual([]);
    expect(openAiV2Results).toEqual([]);
    expect(anthropicResults).toEqual([]);
    expect(sendGridResults).toEqual([]);
    expect(pypiResults).toEqual([]);
  });

  it('suppresses documentation placeholders and generated-looking generic matches', () => {
    const docsDiff = buildSingleLineDiff(
      'docs/security.md',
      "token: 'replace_me_with_real_token_value_123456'",
    );
    const minifiedDiff = buildSingleLineDiff(
      'public/app.min.js',
      "const a='x'.repeat(10);var config={token:'abcdefghijklmnopqrstuvwxyz123456'};function boot(){return config.token}",
    );
    const generatedProviderDiff = buildSingleLineDiff(
      'public/app.min.js',
      "const value='sk-proj-abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789';",
    );

    expect(scanDiffForSecrets(docsDiff)).toEqual([]);
    expect(scanDiffForSecrets(minifiedDiff)).toEqual([]);
    expect(scanDiffForSecrets(generatedProviderDiff)).toEqual([]);
  });

  it('suppresses obvious sample credentials in docs content', () => {
    const docsDiff = buildSingleLineDiff(
      'docs/security.md',
      "export const githubFineGrained = 'github_pat_example_example_example';",
    );

    expect(scanDiffForSecrets(docsDiff)).toEqual([]);
  });

  it('suppresses generic secrets under root generated directories', () => {
    const distDiff = buildSingleLineDiff(
      'dist/app.js',
      "export const token = 'abcdefghijklmnopqrstuvwxyz123456';",
    );

    expect(scanDiffForSecrets(distDiff)).toEqual([]);
  });

  it('keeps generic leftovers when provider-ish substrings do not form a real provider candidate', () => {
    const diff = buildSingleLineDiff(
      'src/config.ts',
      "export const token = 'prefix-SK-middle-1234567890abcdef-us21-suffix';",
    );

    const results = scanDiffForSecrets(diff);

    expect(results).toHaveLength(1);
    expect(results[0]!.ruleId).toBe('generic-secret');
    expect(results[0]!.detectionKind).toBe('generic');
  });

  it('keeps generic leftovers when unrelated provider-like text appears elsewhere on the line', () => {
    const diff = buildSingleLineDiff(
      'src/config.ts',
      "export const token = 'abcdefghijklmnopqrstuvwxyz123456'; // docs note: sk-ant-reference",
    );

    const results = scanDiffForSecrets(diff);

    expect(results).toHaveLength(1);
    expect(results[0]!.ruleId).toBe('generic-secret');
    expect(results[0]!.detectionKind).toBe('generic');
  });

  it('surfaces real secrets under examples and fixtures paths', () => {
    const examplesDiff = buildSingleLineDiff(
      'examples/live-config.ts',
      "export const webhook = 'https://hooks.slack.com/services/TAAAAAAAA/BBBBBBBBB/abcdefghijklmnopqrstuvwx';",
    );
    const fixturesDiff = buildSingleLineDiff(
      'fixtures/mailchimp.ts',
      "const value = '1234567890abcdef1234567890abcdef-us21';",
    );

    const exampleResults = scanDiffForSecrets(examplesDiff);
    const fixtureResults = scanDiffForSecrets(fixturesDiff);

    expect(exampleResults.some((result) => result.ruleId === 'slack-webhook')).toBe(true);
    expect(fixtureResults.some((result) => result.ruleId === 'mailchimp-api-key')).toBe(true);
  });

  it('suppresses documentation snippets in markdown and docs paths', () => {
    const docsDiff = buildSingleLineDiff(
      'docs/runbook.md',
      "export const webhook = 'https://hooks.slack.com/services/TAAAAAAAA/BBBBBBBBB/abcdefghijklmnopqrstuvwx';",
    );

    expect(scanDiffForSecrets(docsDiff)).toEqual([]);
  });

  it('recognizes literal-shape provider tokens without consulting regex detectors in the cheap gate', () => {
    const regexTestSpy = vi.spyOn(RegExp.prototype, 'test');

    try {
      const shouldInspect = shouldInspectLine(
        "const value = 'sk-proj-abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789';",
      );

      expect(shouldInspect).toBe(true);
      expect(regexTestSpy).not.toHaveBeenCalled();
    } finally {
      regexTestSpy.mockRestore();
    }
  });

  it('does not pull irrelevant lines through the cheap gate from weak discord hints', () => {
    const regexTestSpy = vi.spyOn(RegExp.prototype, 'test');

    try {
      const shouldInspect = shouldInspectLine('const message = "minor update";');

      expect(shouldInspect).toBe(false);
      expect(regexTestSpy).not.toHaveBeenCalled();
    } finally {
      regexTestSpy.mockRestore();
    }
  });

  it('does not pull irrelevant lines through the cheap gate from weak mailchimp or twilio hints', () => {
    const regexTestSpy = vi.spyOn(RegExp.prototype, 'test');

    try {
      expect(shouldInspectLine('const note = "region-us-east-1";')).toBe(false);
      expect(shouldInspectLine('const label = "SKIP_VALIDATION";')).toBe(false);
      expect(regexTestSpy).not.toHaveBeenCalled();
    } finally {
      regexTestSpy.mockRestore();
    }
  });

  it('only emits generic findings after provider-specific rules fail to explain a line', () => {
    const providerDiff = buildSingleLineDiff(
      'src/config.ts',
      "export const api_key = 'AKIAIOSFODNN7AAAAAAA';",
    );
    const genericDiff = buildSingleLineDiff(
      'src/config.ts',
      "export const api_key = 'abcdefghijklmnopqrstuvwxyz123456';",
    );
    const irrelevantDiff = buildSingleLineDiff(
      'src/noise.ts',
      "export const sessionId = 'abcdefghijklmnopqrstuvwxyz123456';",
    );

    const providerResults = scanDiffForSecrets(providerDiff);
    const genericResults = scanDiffForSecrets(genericDiff);
    const irrelevantResults = scanDiffForSecrets(irrelevantDiff);

    expect(providerResults).toHaveLength(1);
    expect(providerResults[0]!.ruleId).toBe('aws-access-key');
    expect(providerResults[0]!.detectionKind).toBe('provider');
    expect(providerResults[0]!.confidence).toBe('high');
    expect(genericResults).toHaveLength(1);
    expect(genericResults[0]!.ruleId).toBe('generic-api-key');
    expect(genericResults[0]!.detectionKind).toBe('generic');
    expect(genericResults[0]!.confidence).toBe('medium');
    expect(irrelevantResults).toEqual([]);
  });

  it('suppresses generic leftovers when a provider secret appears on the same line', () => {
    const diff = buildSingleLineDiff(
      'src/config.ts',
      "export const token = 'abcdefghijklmnopqrstuvwxyz123456'; const awsKey = 'AKIAIOSFODNN7AAAAAAA';",
    );

    const results = scanDiffForSecrets(diff);

    expect(results).toHaveLength(1);
    expect(results[0]!.ruleId).toBe('aws-access-key');
  });

  it('collapses overlapping provider detections for the same secret candidate', () => {
    const diff = buildSingleLineDiff(
      'src/slack.ts',
      "const value = 'xoxb-123456789012-123456789012-abcdefghijklmnopqrstuvwx';",
    );

    const results = scanDiffForSecrets(diff);

    expect(results).toHaveLength(1);
    expect(results[0]!.ruleId).toBe('slack-bot-token');
  });
});

// ---------------------------------------------------------------------------
// Secret verifier tests
// ---------------------------------------------------------------------------

describe('secret verifier', () => {
  const sampleFinding: SecretDetectionResult = {
    path: 'src/config.ts',
    line: 10,
    ruleId: 'aws-access-key',
    description: 'AWS Access Key',
    severity: 'critical',
    detectionKind: 'provider',
    confidence: 'high',
  };

  it('NoOpSecretVerifier always returns not_supported', async () => {
    const verifier = new NoOpSecretVerifier();
    expect(verifier.canVerify(sampleFinding)).toBe(false);

    const result = await verifier.verify(sampleFinding);
    expect(result.status).toBe('not_supported');
    expect(result.checkedAt).toBeTruthy();
  });

  it('safeVerify returns not_supported when verifier cannot verify', async () => {
    const verifier = new NoOpSecretVerifier();
    const result = await safeVerify(verifier, sampleFinding);
    expect(result.status).toBe('not_supported');
  });

  it('safeVerify catches errors and returns error status', async () => {
    const failingVerifier: SecretVerifier = {
      canVerify: () => true,
      verify: async () => {
        throw new Error('Network failure');
      },
    };

    const result = await safeVerify(failingVerifier, sampleFinding);
    expect(result.status).toBe('error');
    expect(result.checkedAt).toBeTruthy();
  });

  it('CompositeSecretVerifier runs the first matching verifier', async () => {
    const validVerifier: SecretVerifier = {
      canVerify: (f) => f.ruleId === 'aws-access-key',
      verify: async () => ({
        status: 'valid' as const,
        provider: 'aws',
        checkedAt: new Date().toISOString(),
      }),
    };
    const fallbackVerifier: SecretVerifier = {
      canVerify: () => true,
      verify: async () => ({
        status: 'invalid' as const,
        checkedAt: new Date().toISOString(),
      }),
    };

    const composite = new CompositeSecretVerifier([validVerifier, fallbackVerifier]);
    expect(composite.canVerify(sampleFinding)).toBe(true);

    const result = await composite.verify(sampleFinding);
    expect(result.status).toBe('valid');
    expect(result.provider).toBe('aws');
  });

  it('CompositeSecretVerifier falls back to not_supported when no verifier matches', async () => {
    const composite = new CompositeSecretVerifier([]);
    const result = await composite.verify(sampleFinding);
    expect(result.status).toBe('not_supported');
  });

  it('CompositeSecretVerifier catches errors from individual verifiers', async () => {
    const failingVerifier: SecretVerifier = {
      canVerify: () => true,
      verify: async () => {
        throw new Error('timeout');
      },
    };
    const composite = new CompositeSecretVerifier([failingVerifier]);
    const result = await composite.verify(sampleFinding);
    expect(result.status).toBe('error');
  });

  it('verifier failures never drop findings from scanner', async () => {
    const failingVerifier: SecretVerifier = {
      canVerify: () => true,
      verify: async () => {
        throw new Error('API unavailable');
      },
    };

    const diff = buildSingleLineDiff(
      'src/config.ts',
      "export const awsKey = 'AKIAIOSFODNN7AAAAAAA';",
    );

    const enhanced = await scanDiffForSecretsEnhanced(diff, { verifier: failingVerifier });
    expect(enhanced.length).toBeGreaterThanOrEqual(1);
    expect(enhanced[0]!.detection.ruleId).toBe('aws-access-key');
    expect(enhanced[0]!.verification!.status).toBe('error');
  });

  it('verification status propagates to enriched finding state in scanner output', async () => {
    const validVerifier: SecretVerifier = {
      canVerify: () => true,
      verify: async () => ({
        status: 'valid' as const,
        provider: 'aws',
        checkedAt: new Date().toISOString(),
      }),
    };

    const diff = buildSingleLineDiff(
      'src/config.ts',
      "export const awsKey = 'AKIAIOSFODNN7AAAAAAA';",
    );

    const enhanced = await scanDiffForSecretsEnhanced(diff, { verifier: validVerifier });
    expect(enhanced.length).toBeGreaterThanOrEqual(1);
    expect(enhanced[0]!.verification!.status).toBe('valid');
    expect(enhanced[0]!.verification!.provider).toBe('aws');
  });
});

// ---------------------------------------------------------------------------
// Secret triage tests
// ---------------------------------------------------------------------------

describe('secret triage', () => {
  const genericFinding: SecretDetectionResult = {
    path: 'src/config.ts',
    line: 10,
    ruleId: 'generic-secret',
    description: 'Generic Secret Assignment',
    severity: 'medium',
    detectionKind: 'generic',
    confidence: 'medium',
  };

  const providerFinding: SecretDetectionResult = {
    path: 'src/config.ts',
    line: 10,
    ruleId: 'aws-access-key',
    description: 'AWS Access Key',
    severity: 'critical',
    detectionKind: 'provider',
    confidence: 'high',
  };

  it('HeuristicSecretTriage only triages generic findings', () => {
    const triage = new HeuristicSecretTriage();
    expect(triage.canTriage(genericFinding)).toBe(true);
    expect(triage.canTriage(providerFinding)).toBe(false);
  });

  it('HeuristicSecretTriage returns a valid triage result for generic findings', () => {
    const triage = new HeuristicSecretTriage();
    const result = triage.triage(genericFinding);
    expect(['likely_secret', 'likely_safe', 'ambiguous']).toContain(result.decision);
    expect(result.confidence).toBeGreaterThanOrEqual(0);
    expect(result.confidence).toBeLessThanOrEqual(1);
    expect(result.reason).toBeTruthy();
  });

  it('safeTriage returns ambiguous when strategy cannot triage', () => {
    const triage = new HeuristicSecretTriage();
    const result = safeTriage(triage, providerFinding);
    expect(result.decision).toBe('ambiguous');
    expect(result.confidence).toBe(0);
  });

  it('safeTriage catches errors and returns ambiguous', () => {
    const failingStrategy = {
      canTriage: () => true,
      triage: () => {
        throw new Error('triage failure');
      },
    };

    const result = safeTriage(failingStrategy, genericFinding);
    expect(result.decision).toBe('ambiguous');
    expect(result.reason).toContain('error');
  });

  it('triage is disabled when no strategy is provided to enhanced scanner', async () => {
    const diff = buildSingleLineDiff(
      'src/config.ts',
      "export const api_key = 'abcdefghijklmnopqrstuvwxyz123456';",
    );

    const enhanced = await scanDiffForSecretsEnhanced(diff);
    const genericResults = enhanced.filter((e) => e.detection.detectionKind === 'generic');
    expect(genericResults.length).toBeGreaterThanOrEqual(1);
    // No triage result when no strategy is provided
    expect(genericResults[0]!.triage).toBeUndefined();
  });

  it('triage runs only for generic findings when strategy is provided', async () => {
    const triageStrategy = new HeuristicSecretTriage();

    const diff = [
      `--- a/src/config.ts`,
      `+++ b/src/config.ts`,
      `@@ -1,2 +1,4 @@`,
      ` export const config = {};`,
      `+export const awsKey = 'AKIAIOSFODNN7AAAAAAA';`,
      `+export const api_key = 'abcdefghijklmnopqrstuvwxyz123456';`,
      ` `,
    ].join('\n');

    const enhanced = await scanDiffForSecretsEnhanced(diff, { triageStrategy });

    const providerResults = enhanced.filter((e) => e.detection.detectionKind === 'provider');
    const genericResults = enhanced.filter((e) => e.detection.detectionKind === 'generic');

    // Provider findings don't get triage
    for (const r of providerResults) {
      expect(r.triage).toBeUndefined();
    }

    // Generic findings do get triage
    for (const r of genericResults) {
      expect(r.triage).toBeDefined();
      expect(['likely_secret', 'likely_safe', 'ambiguous']).toContain(r.triage!.decision);
    }
  });

  it('when triage is disabled or errors, deterministic generic finding is returned unchanged', async () => {
    const diff = buildSingleLineDiff(
      'src/config.ts',
      "export const api_key = 'abcdefghijklmnopqrstuvwxyz123456';",
    );

    // Without triage
    const withoutTriage = await scanDiffForSecretsEnhanced(diff);
    expect(withoutTriage.length).toBeGreaterThanOrEqual(1);
    expect(withoutTriage[0]!.detection.ruleId).toBe('generic-api-key');

    // With failing triage
    const failingStrategy = {
      canTriage: () => true,
      triage: () => {
        throw new Error('triage crash');
      },
    };
    const withFailingTriage = await scanDiffForSecretsEnhanced(diff, {
      triageStrategy: failingStrategy,
    });
    expect(withFailingTriage.length).toBeGreaterThanOrEqual(1);
    expect(withFailingTriage[0]!.detection.ruleId).toBe('generic-api-key');
    // Finding is preserved despite triage failure
    expect(withFailingTriage[0]!.triage!.decision).toBe('ambiguous');
  });
});
