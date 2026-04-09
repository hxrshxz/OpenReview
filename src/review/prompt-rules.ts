import type { PromptRulePacket } from './contracts.js';
import type { ReviewGotchaEntry } from './contracts.js';

/** Precedence constants — lower number = higher priority. */
const PRECEDENCE = {
  static_repo_rule: 1,
  learned_preference: 2,
  session_context: 3,
  task_context: 4,
} as const;

export interface AssemblePromptRulesOptions {
  readonly repoRules?: readonly string[] | undefined;
  readonly learnedRules?: readonly LearnedRuleInput[] | undefined;
  readonly sessionContext?: string | undefined;
  readonly taskContext?: string | undefined;
}

export interface LearnedRuleInput {
  readonly directive: ReviewGotchaEntry['directive'];
  readonly category: string;
  readonly title: string;
  readonly description: string;
  readonly filePattern?: string | undefined;
  readonly confidence?: number | undefined;
}

/**
 * Assemble prompt-rule packets from various sources.
 * Returns packets sorted by precedence (lower = higher priority).
 */
export function assemblePromptRules(options: AssemblePromptRulesOptions): PromptRulePacket[] {
  const packets: PromptRulePacket[] = [];

  // Static repo rules — highest priority
  if (options.repoRules) {
    for (const rule of options.repoRules) {
      const trimmed = rule.trim();
      if (trimmed.length === 0) continue;

      packets.push({
        source: 'static_repo_rule',
        precedence: PRECEDENCE.static_repo_rule,
        content: trimmed,
      });
    }
  }

  // Learned preferences from gotcha retrieval
  if (options.learnedRules) {
    for (const rule of options.learnedRules) {
      const content = `[${rule.directive}] ${rule.category}: ${rule.title}${rule.description ? ` — ${rule.description}` : ''}`;

      packets.push({
        source: 'learned_preference',
        precedence: PRECEDENCE.learned_preference,
        content,
        ...(rule.filePattern ? { scope: rule.filePattern } : {}),
        ...(typeof rule.confidence === 'number' ? { confidence: rule.confidence } : {}),
      });
    }
  }

  // Session context
  if (options.sessionContext) {
    const trimmed = options.sessionContext.trim();
    if (trimmed.length > 0) {
      packets.push({
        source: 'session_context',
        precedence: PRECEDENCE.session_context,
        content: trimmed,
      });
    }
  }

  // Task context
  if (options.taskContext) {
    const trimmed = options.taskContext.trim();
    if (trimmed.length > 0) {
      packets.push({
        source: 'task_context',
        precedence: PRECEDENCE.task_context,
        content: trimmed,
      });
    }
  }

  // Sort by precedence (lower = higher priority)
  packets.sort((a, b) => a.precedence - b.precedence);

  return packets;
}
