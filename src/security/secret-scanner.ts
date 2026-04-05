import type { ReviewSeverity, SecretDetectionResult } from '../review/contracts.js';
import { severityRank } from '../review/contracts.js';

export interface SecretRule {
  readonly id: string;
  readonly description: string;
  readonly pattern: RegExp;
  readonly severity: ReviewSeverity;
}

export const SECRET_RULES: readonly SecretRule[] = [
  // AWS
  { id: 'aws-access-key', description: 'AWS Access Key ID', pattern: /AKIA[0-9A-Z]{16}/, severity: 'critical' },
  { id: 'aws-secret-key', description: 'AWS Secret Access Key', pattern: /(?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY|SecretAccessKey)\s*[:=]\s*["']?[A-Za-z0-9/+=]{40}["']?/, severity: 'critical' },
  // GitHub
  { id: 'github-token', description: 'GitHub Personal Access Token', pattern: /gh[ps]_[A-Za-z0-9_]{36,}/, severity: 'critical' },
  { id: 'github-fine-grained', description: 'GitHub Fine-Grained PAT', pattern: /github_pat_[A-Za-z0-9_]{22,}/, severity: 'critical' },
  // JWT
  { id: 'jwt-token', description: 'JSON Web Token', pattern: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_.+/=-]{10,}/, severity: 'high' },
  // PEM Private Key
  { id: 'private-key-pem', description: 'PEM Private Key', pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/, severity: 'critical' },
  // Slack
  { id: 'slack-token', description: 'Slack Token', pattern: /xox[bpsa]-[0-9]{10,}-[A-Za-z0-9-]{10,}/, severity: 'critical' },
  { id: 'slack-webhook', description: 'Slack Webhook URL', pattern: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[A-Za-z0-9]{24,}/, severity: 'high' },
  // Stripe
  { id: 'stripe-key', description: 'Stripe Secret/Restricted Key', pattern: /[sr]k_live_[A-Za-z0-9]{20,}/, severity: 'critical' },
  // OpenAI
  { id: 'openai-api-key', description: 'OpenAI API Key', pattern: /sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}/, severity: 'critical' },
  { id: 'openai-api-key-v2', description: 'OpenAI API Key (v2)', pattern: /sk-(?:proj-)?[A-Za-z0-9_-]{40,}/, severity: 'critical' },
  // Anthropic
  { id: 'anthropic-api-key', description: 'Anthropic API Key', pattern: /sk-ant-[A-Za-z0-9_-]{90,}/, severity: 'critical' },
  // Google
  { id: 'google-api-key', description: 'Google API Key', pattern: /AIza[0-9A-Za-z_-]{35}/, severity: 'high' },
  // Slack Bot Token
  { id: 'slack-bot-token', description: 'Slack Bot Token', pattern: /xoxb-[0-9]{10,}-[0-9]{10,}-[A-Za-z0-9]{24,}/, severity: 'critical' },
  // Discord
  { id: 'discord-token', description: 'Discord Bot Token', pattern: /[MN][A-Za-z\d]{23,}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}/, severity: 'critical' },
  // Supabase
  { id: 'supabase-key', description: 'Supabase Service Key', pattern: /sbp_[a-f0-9]{40}/, severity: 'high' },
  // Mailchimp
  { id: 'mailchimp-api-key', description: 'Mailchimp API Key', pattern: /[0-9a-f]{32}-us[0-9]{1,2}/, severity: 'high' },
  // Twilio
  { id: 'twilio-key', description: 'Twilio API Key', pattern: /\bSK[0-9a-fA-F]{32}\b/, severity: 'high' },
  // SendGrid
  { id: 'sendgrid-key', description: 'SendGrid API Key', pattern: /SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/, severity: 'critical' },
  // NPM
  { id: 'npm-token', description: 'NPM Access Token', pattern: /npm_[A-Za-z0-9]{36}/, severity: 'critical' },
  // PyPI
  { id: 'pypi-token', description: 'PyPI API Token', pattern: /pypi-[A-Za-z0-9_-]{50,}/, severity: 'critical' },
  // GCP
  { id: 'gcp-service-account', description: 'GCP Service Account Key', pattern: /"private_key_id"\s*:\s*"[a-f0-9]{40}"/, severity: 'critical' },
  // Heroku
  { id: 'heroku-api-key', description: 'Heroku API Key', pattern: /(?:heroku_api_key|HEROKU_API_KEY)\s*[:=]\s*["']?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}["']?/, severity: 'high' },
  // Azure
  { id: 'azure-connection-string', description: 'Azure Connection String', pattern: /(?:AccountKey|SharedAccessKey)=[A-Za-z0-9+/=]{40,}/, severity: 'critical' },
  // Password assignments
  { id: 'password-assignment', description: 'Hardcoded Password Assignment', pattern: /(?:password|passwd|pwd)\s*[:=]\s*["'][^\s"']{8,}["']/i, severity: 'high' },
  // Database connection strings
  { id: 'database-url', description: 'Database Connection URL with Credentials', pattern: /(?:postgres|mysql|mongodb(?:\+srv)?):\/\/[^:]+:[^@]+@[^\s"']+/, severity: 'critical' },
  { id: 'connection-string', description: 'Database Connection String with Credentials', pattern: /(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|amqp|redis):\/\/[^\s:]+:[^\s@]+@[^\s]+/, severity: 'critical' },
  // Generic patterns last (broader, higher false-positive risk)
  { id: 'generic-api-key', description: 'Generic API Key Assignment', pattern: /(?:api_key|apikey|api-key|APIKEY|API_KEY)\s*[:=]\s*["'][A-Za-z0-9_\-/.+]{16,}["']/, severity: 'medium' },
  { id: 'generic-secret', description: 'Generic Secret Assignment', pattern: /(?:secret|SECRET|token|TOKEN|auth_token|AUTH_TOKEN)\s*[:=]\s*["'][A-Za-z0-9_\-/.+=]{16,}["']/, severity: 'medium' },
];

interface AddedLine {
  readonly path: string;
  readonly line: number;
  readonly content: string;
}

const FALSE_POSITIVE_MARKERS = [
  'example', 'test', 'fake', 'dummy', 'placeholder',
  'changeme', 'xxx', 'your-', 'your_', '<your',
  '<token>', '<api', '<secret', '<password',
  'REPLACE_ME', 'REPLACE_', 'INSERT_', 'change_me',
  'todo', 'fixme', 'sample',
];

const FALSE_POSITIVE_VALUES = [
  'required', 'password', 'changeme', 'string',
  'password1', 'undefined', 'null', 'process.env',
];

export function isLikelyFalsePositive(line: string): boolean {
  const lower = line.toLowerCase();
  if (FALSE_POSITIVE_MARKERS.some((m) => lower.includes(m))) return true;

  // Check if the matched value between quotes is a known false positive
  const valueMatch = line.match(/[:=]\s*["']([^"']+)["']/);
  if (valueMatch) {
    const value = valueMatch[1]!.toLowerCase();
    if (FALSE_POSITIVE_VALUES.includes(value)) return true;
  }

  return false;
}

export function parseDiffAddedLines(diff: string): AddedLine[] {
  const results: AddedLine[] = [];
  let currentPath: string | undefined;
  let lineNumber = 0;

  for (const rawLine of diff.split('\n')) {
    // Detect file path from diff header: +++ b/path/to/file
    if (rawLine.startsWith('+++ b/')) {
      currentPath = rawLine.slice(6);
      continue;
    }

    // Parse hunk header for line numbering: @@ -a,b +c,d @@
    const hunkMatch = rawLine.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      lineNumber = parseInt(hunkMatch[1]!, 10);
      continue;
    }

    if (currentPath === undefined) continue;

    if (rawLine.startsWith('+') && !rawLine.startsWith('+++')) {
      results.push({ path: currentPath, line: lineNumber, content: rawLine.slice(1) });
      lineNumber++;
    } else if (rawLine.startsWith('-') && !rawLine.startsWith('---')) {
      // Removed lines don't increment the new-file line counter
    } else {
      // Context line or other
      lineNumber++;
    }
  }

  return results;
}

export function scanDiffForSecrets(diff: string): SecretDetectionResult[] {
  const addedLines = parseDiffAddedLines(diff);
  const resultMap = new Map<string, SecretDetectionResult>();

  for (const { path, line, content } of addedLines) {
    if (isLikelyFalsePositive(content)) continue;

    for (const rule of SECRET_RULES) {
      if (!rule.pattern.test(content)) continue;

      const key = `${path}:${line}`;
      const existing = resultMap.get(key);

      // Keep only the highest-severity finding per location
      if (existing === undefined || severityRank[rule.severity] < severityRank[existing.severity]) {
        resultMap.set(key, {
          path,
          line,
          ruleId: rule.id,
          description: rule.description,
          severity: rule.severity,
        });
      }
    }
  }

  return [...resultMap.values()].sort(
    (a, b) => severityRank[a.severity] - severityRank[b.severity],
  );
}
