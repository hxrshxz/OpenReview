import type { ReviewSeverity } from '../review/contracts.js';

export interface SecretRule {
  readonly id: string;
  readonly description: string;
  readonly pattern: RegExp;
  readonly severity: ReviewSeverity;
  readonly detectorKind: 'provider' | 'generic';
  readonly gateHints?: readonly string[];
  readonly validator?: (candidate: string) => boolean;
}

const SECRET_KEY_ASSIGNMENT =
  /(?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY|SecretAccessKey)\s*[:=]\s*["']?([A-Za-z0-9/+=]{40})["']?/;
const GCP_SERVICE_ACCOUNT_KEY = /"private_key_id"\s*:\s*"([a-f0-9]{40})"/;
const HEROKU_API_KEY = /(?:heroku_api_key|HEROKU_API_KEY)\s*[:=]\s*["']?([0-9a-fA-F-]{36})["']?/;
const AZURE_CONNECTION_STRING = /(?:AccountKey|SharedAccessKey)=([A-Za-z0-9+/=]{40,})/;
const PASSWORD_ASSIGNMENT = /(?:password|passwd|pwd)\s*[:=]\s*["']([^\s"']{8,})["']/i;
const GENERIC_API_KEY =
  /(?:api_key|apikey|api-key|APIKEY|API_KEY)\s*[:=]\s*["']([A-Za-z0-9_\-/.+]{16,})["']/;
const GENERIC_SECRET =
  /(?:secret|SECRET|token|TOKEN|auth_token|AUTH_TOKEN)\s*[:=]\s*["']([A-Za-z0-9_\-/.+=]{16,})["']/;

export const SECRET_RULES: readonly SecretRule[] = [
  {
    id: 'aws-access-key',
    description: 'AWS Access Key ID',
    pattern: /AKIA[0-9A-Z]{16}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['AKIA'],
    validator: (candidate) => /^AKIA[0-9A-Z]{16}$/.test(candidate),
  },
  {
    id: 'aws-secret-key',
    description: 'AWS Secret Access Key',
    pattern: SECRET_KEY_ASSIGNMENT,
    severity: 'critical',
    detectorKind: 'provider',
    validator: (candidate) => /^[A-Za-z0-9/+=]{40}$/.test(candidate),
  },
  {
    id: 'github-token',
    description: 'GitHub Personal Access Token',
    pattern: /gh[ps]_[A-Za-z0-9_]{36,}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['ghp_', 'ghs_'],
    validator: (candidate) => /^gh[ps]_[A-Za-z0-9_]{36,}$/.test(candidate),
  },
  {
    id: 'github-fine-grained',
    description: 'GitHub Fine-Grained PAT',
    pattern: /github_pat_[A-Za-z0-9_]{22,}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['github_pat_'],
    validator: (candidate) => /^github_pat_[A-Za-z0-9_]{22,}$/.test(candidate),
  },
  {
    id: 'jwt-token',
    description: 'JSON Web Token',
    pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_.+/=-]{10,}/,
    severity: 'high',
    detectorKind: 'provider',
    gateHints: ['eyJ'],
    validator: isStructurallyValidJwt,
  },
  {
    id: 'private-key-pem',
    description: 'PEM Private Key',
    pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['-----BEGIN'],
    validator: (candidate) =>
      /^-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----$/.test(candidate),
  },
  {
    id: 'slack-token',
    description: 'Slack Token',
    pattern: /xox[bpsa]-[0-9]{10,}-[A-Za-z0-9-]{10,}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['xox'],
    validator: (candidate) => /^xox[bpsa]-[0-9]{10,}-[A-Za-z0-9-]{10,}$/.test(candidate),
  },
  {
    id: 'slack-webhook',
    description: 'Slack Webhook URL',
    pattern:
      /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]{8,}\/B[A-Z0-9]{8,}\/[A-Za-z0-9]{24,}/,
    severity: 'high',
    detectorKind: 'provider',
    gateHints: ['https://hooks.slack.com/'],
    validator: isStructurallyValidSlackWebhook,
  },
  {
    id: 'stripe-key',
    description: 'Stripe Secret/Restricted Key',
    pattern: /[sr]k_live_[A-Za-z0-9]{20,}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['sk_live_', 'rk_live_'],
    validator: (candidate) => /^(?:sk|rk)_live_[A-Za-z0-9]{20,}$/.test(candidate),
  },
  {
    id: 'openai-api-key',
    description: 'OpenAI API Key',
    pattern: /sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['sk-'],
    validator: isStructurallyValidOpenAiApiKey,
  },
  {
    id: 'openai-api-key-v2',
    description: 'OpenAI API Key (v2)',
    pattern: /sk-(?:proj-)?[A-Za-z0-9_-]{40,}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['sk-', 'sk-proj-'],
    validator: isStructurallyValidOpenAiApiKeyV2,
  },
  {
    id: 'anthropic-api-key',
    description: 'Anthropic API Key',
    pattern: /sk-ant-[A-Za-z0-9_-]{90,}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['sk-ant-'],
    validator: isStructurallyValidAnthropicApiKey,
  },
  {
    id: 'google-api-key',
    description: 'Google API Key',
    pattern: /AIza[0-9A-Za-z_-]{35}/,
    severity: 'high',
    detectorKind: 'provider',
    gateHints: ['AIza'],
    validator: (candidate) => /^AIza[0-9A-Za-z_-]{35}$/.test(candidate),
  },
  {
    id: 'slack-bot-token',
    description: 'Slack Bot Token',
    pattern: /xoxb-[0-9]{10,}-[0-9]{10,}-[A-Za-z0-9]{24,}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['xoxb-'],
    validator: (candidate) => /^xoxb-[0-9]{10,}-[0-9]{10,}-[A-Za-z0-9]{24,}$/.test(candidate),
  },
  {
    id: 'discord-token',
    description: 'Discord Bot Token',
    pattern: /[MN][A-Za-z\d]{23,}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['MT', 'Mj'],
    validator: isStructurallyValidDiscordToken,
  },
  {
    id: 'supabase-key',
    description: 'Supabase Service Key',
    pattern: /sbp_[a-f0-9]{40}/,
    severity: 'high',
    detectorKind: 'provider',
    gateHints: ['sbp_'],
    validator: (candidate) => /^sbp_[a-f0-9]{40}$/.test(candidate),
  },
  {
    id: 'mailchimp-api-key',
    description: 'Mailchimp API Key',
    pattern: /[0-9a-f]{32}-us[0-9]{1,2}/,
    severity: 'high',
    detectorKind: 'provider',
    gateHints: ['-us0', '-us1', '-us2', '-us3', '-us4', '-us5', '-us6', '-us7', '-us8', '-us9'],
    validator: (candidate) => /^[0-9a-f]{32}-us[0-9]{1,2}$/.test(candidate),
  },
  {
    id: 'twilio-key',
    description: 'Twilio API Key',
    pattern: /\bSK[0-9a-fA-F]{32}\b/,
    severity: 'high',
    detectorKind: 'provider',
    validator: (candidate) => /^SK[0-9a-fA-F]{32}$/.test(candidate),
  },
  {
    id: 'sendgrid-key',
    description: 'SendGrid API Key',
    pattern: /SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['SG.'],
    validator: isStructurallyValidSendGridKey,
  },
  {
    id: 'npm-token',
    description: 'NPM Access Token',
    pattern: /npm_[A-Za-z0-9]{36}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['npm_'],
    validator: (candidate) => /^npm_[A-Za-z0-9]{36}$/.test(candidate),
  },
  {
    id: 'pypi-token',
    description: 'PyPI API Token',
    pattern: /pypi-[A-Za-z0-9_-]{50,}/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['pypi-'],
    validator: isStructurallyValidPypiToken,
  },
  {
    id: 'gcp-service-account',
    description: 'GCP Service Account Key',
    pattern: GCP_SERVICE_ACCOUNT_KEY,
    severity: 'critical',
    detectorKind: 'provider',
    validator: (candidate) => /^[a-f0-9]{40}$/.test(candidate),
  },
  {
    id: 'heroku-api-key',
    description: 'Heroku API Key',
    pattern: HEROKU_API_KEY,
    severity: 'high',
    detectorKind: 'provider',
    gateHints: ['heroku_api_key', 'HEROKU_API_KEY'],
    validator: (candidate) =>
      /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
        candidate,
      ),
  },
  {
    id: 'azure-connection-string',
    description: 'Azure Connection String',
    pattern: AZURE_CONNECTION_STRING,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['AccountKey=', 'SharedAccessKey='],
    validator: (candidate) => /^[A-Za-z0-9+/=]{40,}$/.test(candidate),
  },
  {
    id: 'password-assignment',
    description: 'Hardcoded Password Assignment',
    pattern: PASSWORD_ASSIGNMENT,
    severity: 'high',
    detectorKind: 'provider',
    gateHints: ['password', 'passwd', 'pwd'],
  },
  {
    id: 'database-url',
    description: 'Database Connection URL with Credentials',
    pattern: /(?:postgres|mysql|mongodb(?:\+srv)?):\/\/[^:]+:[^@]+@[^\s"']+/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: ['postgres://', 'mysql://', 'mongodb://', 'mongodb+srv://'],
    validator: isStructurallyValidCredentialUrl,
  },
  {
    id: 'connection-string',
    description: 'Database Connection String with Credentials',
    pattern: /(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|amqp|redis):\/\/[^\s:]+:[^\s@]+@[^\s]+/,
    severity: 'critical',
    detectorKind: 'provider',
    gateHints: [
      'postgres://',
      'postgresql://',
      'mysql://',
      'mongodb://',
      'mongodb+srv://',
      'redis://',
      'amqp://',
    ],
    validator: isStructurallyValidCredentialUrl,
  },
  {
    id: 'generic-api-key',
    description: 'Generic API Key Assignment',
    pattern: GENERIC_API_KEY,
    severity: 'medium',
    detectorKind: 'generic',
  },
  {
    id: 'generic-secret',
    description: 'Generic Secret Assignment',
    pattern: GENERIC_SECRET,
    severity: 'medium',
    detectorKind: 'generic',
  },
];

export const PROVIDER_SECRET_RULES = SECRET_RULES.filter(
  (rule) => rule.detectorKind === 'provider',
);
export const GENERIC_SECRET_RULES = SECRET_RULES.filter((rule) => rule.detectorKind === 'generic');

const PROVIDER_LITERAL_SHAPE_HINTS = [
  ...new Set(
    PROVIDER_SECRET_RULES.flatMap((rule) =>
      (rule.gateHints ?? []).filter(
        (hint) =>
          hint.includes('://') ||
          hint.includes('_') ||
          /[A-Z]{3,}/.test(hint) ||
          hint.startsWith('sk-') ||
          hint.startsWith('xox') ||
          hint.startsWith('npm_') ||
          hint.startsWith('pypi-') ||
          hint.startsWith('sbp_') ||
          hint.startsWith('github_pat_') ||
          hint.startsWith('ghp_') ||
          hint.startsWith('ghs_') ||
          hint.startsWith('AKIA') ||
          hint.startsWith('AIza') ||
          hint.startsWith('SG.'),
      ),
    ),
  ),
] as const;

const PREFILTER_KEYWORDS = [
  'key',
  'secret',
  'token',
  'password',
  'passwd',
  'pwd',
  'auth',
  'credential',
  'database',
  'connection',
] as const;

const PROVIDER_GATE_HINTS = [
  ...new Set(PROVIDER_SECRET_RULES.flatMap((rule) => rule.gateHints ?? [])),
] as const;

const TWILIO_GATE_HINTS = [
  'SK0',
  'SK1',
  'SK2',
  'SK3',
  'SK4',
  'SK5',
  'SK6',
  'SK7',
  'SK8',
  'SK9',
  'SKA',
  'SKB',
  'SKC',
  'SKD',
  'SKE',
  'SKF',
  'SKa',
  'SKb',
  'SKc',
  'SKd',
  'SKe',
  'SKf',
] as const;

const FALSE_POSITIVE_MARKERS = [
  'example',
  'dummy',
  'placeholder',
  'changeme',
  'your-',
  'your_',
  '<your',
  '<token>',
  '<api',
  '<secret',
  '<password',
  'replace_me',
  'replace-',
  'insert_',
  'change_me',
  'sample',
  'fake',
] as const;

const FALSE_POSITIVE_VALUES = [
  'required',
  'password',
  'changeme',
  'string',
  'password1',
  'undefined',
  'null',
  'process.env',
] as const;

export function shouldInspectLine(content: string): boolean {
  const lower = content.toLowerCase();
  return (
    PREFILTER_KEYWORDS.some((keyword) => lower.includes(keyword)) ||
    PROVIDER_GATE_HINTS.some((hint) => content.includes(hint)) ||
    TWILIO_GATE_HINTS.some((hint) => content.includes(hint))
  );
}

export function hasProviderLiteralShape(content: string): boolean {
  return (
    PROVIDER_LITERAL_SHAPE_HINTS.some((hint) => content.includes(hint)) ||
    /eyJ[A-Za-z0-9_=-]{10,}\.[A-Za-z0-9_=-]{10,}\./.test(content)
  );
}

export function candidateHasProviderLiteralShape(candidate: string): boolean {
  return (
    hasProviderLiteralShape(candidate) ||
    /^[MN][A-Za-z\d]{23,}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}$/.test(candidate)
  );
}

export function isLikelyFalsePositive(line: string): boolean {
  const assignedValueMatch = line.match(/[:=]\s*["']([^"']+)["']/);
  const assignedValue = assignedValueMatch?.[1];

  return (
    (assignedValue !== undefined && hasPlaceholderMarker(assignedValue)) ||
    hasFalsePositiveAssignedValue(line)
  );
}

export function shouldFilterSecretFinding(path: string, line: string, candidate: string): boolean {
  if (isGeneratedPath(path) || isMinifiedLikeLine(line)) {
    return true;
  }

  return (
    isDocumentationPath(path) ||
    hasPlaceholderMarker(candidate) ||
    hasFalsePositiveAssignedValue(line)
  );
}

export function extractRuleCandidate(rule: SecretRule, line: string): string | undefined {
  const match = line.match(rule.pattern);
  if (match === null) {
    return undefined;
  }

  if (rule.detectorKind === 'generic') {
    const assignedValueMatch = line.match(/[:=]\s*["']([^"']+)["']/);
    if (assignedValueMatch !== null) {
      return assignedValueMatch[1];
    }
  }

  return match[1] ?? match[0];
}

function hasPlaceholderMarker(value: string): boolean {
  const lower = value.toLowerCase();
  return FALSE_POSITIVE_MARKERS.some((marker) => lower.includes(marker));
}

function hasFalsePositiveAssignedValue(line: string): boolean {
  const valueMatch = line.match(/[:=]\s*["']([^"']+)["']/);
  if (valueMatch === null) {
    return false;
  }

  return FALSE_POSITIVE_VALUES.includes(
    valueMatch[1]!.toLowerCase() as (typeof FALSE_POSITIVE_VALUES)[number],
  );
}

function isDocumentationPath(path: string): boolean {
  return /(^|\/)(docs?)(\/|$)/i.test(path) || /\.mdx?$/i.test(path);
}

function isGeneratedPath(path: string): boolean {
  return /(?:\.min\.(?:js|css)|\.map|(?:^|\/)dist\/|(?:^|\/)build\/)/i.test(path);
}

function isMinifiedLikeLine(line: string): boolean {
  const compactLine = line.replace(/\s+/g, '');
  return (
    compactLine.length > 80 && (line.match(/[;{}]/g)?.length ?? 0) >= 4 && !line.includes('  ')
  );
}

function isStructurallyValidJwt(candidate: string): boolean {
  const parts = candidate.split('.');
  if (parts.length !== 3 || parts[2]!.length < 10) {
    return false;
  }

  return parts.slice(0, 2).every((segment) => {
    try {
      const payload = JSON.parse(Buffer.from(segment, 'base64url').toString('utf8'));
      return payload !== null && typeof payload === 'object' && !Array.isArray(payload);
    } catch {
      return false;
    }
  });
}

function isStructurallyValidSlackWebhook(candidate: string): boolean {
  try {
    const url = new URL(candidate);
    const parts = url.pathname.split('/').filter(Boolean);
    return url.hostname === 'hooks.slack.com' && parts.length === 4 && parts[0] === 'services';
  } catch {
    return false;
  }
}

function isStructurallyValidCredentialUrl(candidate: string): boolean {
  try {
    const url = new URL(candidate);
    return url.username.length > 0 && url.password.length > 0 && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function isStructurallyValidOpenAiApiKey(candidate: string): boolean {
  return /^sk-[A-Za-z0-9]{20}T3BlbkFJ[A-Za-z0-9]{20}$/.test(candidate);
}

function isStructurallyValidOpenAiApiKeyV2(candidate: string): boolean {
  return /^sk-(?:proj-)?[A-Za-z0-9_-]{40,}$/.test(candidate) && !candidate.startsWith('sk-ant-');
}

function isStructurallyValidAnthropicApiKey(candidate: string): boolean {
  return /^sk-ant-[A-Za-z0-9_-]{90,}$/.test(candidate);
}

function isStructurallyValidSendGridKey(candidate: string): boolean {
  return /^SG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/.test(candidate);
}

function isStructurallyValidPypiToken(candidate: string): boolean {
  return /^pypi-[A-Za-z0-9_-]{50,}$/.test(candidate);
}

function isStructurallyValidDiscordToken(candidate: string): boolean {
  const parts = candidate.split('.');
  if (parts.length !== 3) {
    return false;
  }

  try {
    const decodedId = Buffer.from(parts[0]!, 'base64url').toString('utf8');
    return /^\d{17,20}$/.test(decodedId);
  } catch {
    return false;
  }
}
