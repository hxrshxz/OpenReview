import type {
  GovernedMemory,
  GovernedMemoryContext,
  ImpactContext,
  PromptBucket,
  PromptBucketName,
  PromptBucketPriority,
  PromptBudgetPlan,
  PromptRulePacket,
  RepoIndexNode,
  ReviewRequest,
} from './contracts.js';

// ---------------------------------------------------------------------------
// Token estimation
// ---------------------------------------------------------------------------

/** Approximate token count using a simple character-count heuristic (1 token ≈ 4 chars). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// ---------------------------------------------------------------------------
// Default budget constants
// ---------------------------------------------------------------------------

/** Default total budget in tokens (~125k tokens, safe for most models). */
const DEFAULT_TOTAL_BUDGET = 125_000;

/** Per-bucket cap ratios as fraction of total budget. */
const BUCKET_CAP_RATIOS: Partial<Record<PromptBucketName, number>> = {
  codebase_context: 0.3,
  memory_context: 0.15,
  impact_context: 0.15,
};

/** Precision mode reduces optional bucket caps by this factor. */
const PRECISION_CAP_FACTOR = 0.5;

/** Minimum confidence threshold for prompt rules in precision mode. */
const PRECISION_CONFIDENCE_THRESHOLD = 0.7;

// ---------------------------------------------------------------------------
// Bucket renderers
// ---------------------------------------------------------------------------

function renderIndexNodes(nodes: readonly RepoIndexNode[], depth: number = 0): string {
  const indent = '  '.repeat(depth);
  return nodes
    .map((node) => {
      const summary = node.summary ? ` — ${node.summary}` : '';
      const line = `${indent}- [${node.type}] ${node.path}${summary}`;
      if (node.children && node.children.length > 0) {
        return `${line}\n${renderIndexNodes(node.children, depth + 1)}`;
      }
      return line;
    })
    .join('\n');
}

function renderImpactContent(context: ImpactContext): string {
  if (context.slices.length === 0 && context.affectedModules.length === 0) {
    return '';
  }

  const lines: string[] = ['## Impact Analysis', ''];

  if (context.affectedModules.length > 0) {
    lines.push(`Affected modules: ${context.affectedModules.join(', ')}`);
    lines.push('');
  }

  if (context.dependencyChains.length > 0) {
    lines.push('Dependency chains:');
    for (const chain of context.dependencyChains) {
      lines.push(`- ${chain}`);
    }
    lines.push('');
  }

  const maxSlices = 10;
  const totalSlices = context.slices.length;
  const slicesToRender = context.slices.slice(0, maxSlices);
  if (slicesToRender.length > 0) {
    lines.push('Changed symbol impact:');
    for (const slice of slicesToRender) {
      const parts: string[] = [];
      if (slice.anchor) {
        parts.push(slice.anchor);
      } else {
        parts.push(slice.path);
      }
      if (slice.callers.length > 0) {
        parts.push(`callers: ${slice.callers.join(', ')}`);
      }
      if (slice.callees.length > 0) {
        parts.push(`callees: ${slice.callees.join(', ')}`);
      }
      if (slice.types.length > 0) {
        parts.push(`types: ${slice.types.join(', ')}`);
      }
      lines.push(`- ${parts.join(' | ')}`);
    }

    if (totalSlices > maxSlices) {
      lines.push(`- ... (${totalSlices - maxSlices} additional slices truncated)`);
    }
  }

  return lines.join('\n');
}

function renderPromptRulesContent(
  rules: readonly PromptRulePacket[],
  precisionMode: boolean,
): string {
  if (rules.length === 0) {
    return '';
  }

  const filteredRules = precisionMode
    ? rules.filter((r) => {
        // In precision mode, keep only high-confidence learned rules
        if (r.source === 'learned_preference') {
          return typeof r.confidence === 'number' && r.confidence >= PRECISION_CONFIDENCE_THRESHOLD;
        }
        // Keep all non-learned rules
        return true;
      })
    : rules;

  if (filteredRules.length === 0) {
    return '';
  }

  const lines: string[] = ['## Review Guidelines', ''];

  const staticRules = filteredRules.filter((r) => r.source === 'static_repo_rule');
  const learnedRules = filteredRules.filter((r) => r.source === 'learned_preference');
  const sessionRules = filteredRules.filter((r) => r.source === 'session_context');
  const taskRules = filteredRules.filter((r) => r.source === 'task_context');

  if (staticRules.length > 0) {
    lines.push('### Follow these rules:');
    for (const rule of staticRules) {
      lines.push(`- ${rule.content}`);
    }
    lines.push('');
  }

  if (learnedRules.length > 0) {
    lines.push('### Based on past reviews:');
    for (const rule of learnedRules) {
      const confidence =
        typeof rule.confidence === 'number' ? ` (confidence: ${rule.confidence.toFixed(2)})` : '';
      const scope = rule.scope ? ` [scope: ${rule.scope}]` : '';
      lines.push(`- ${rule.content}${confidence}${scope}`);
    }
    lines.push('');
  }

  if (sessionRules.length > 0) {
    lines.push('### Current context:');
    for (const rule of sessionRules) {
      lines.push(`- ${rule.content}`);
    }
    lines.push('');
  }

  if (taskRules.length > 0) {
    lines.push('### Task context:');
    for (const rule of taskRules) {
      lines.push(`- ${rule.content}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function renderMemoryContent(request: ReviewRequest): string {
  if (!request.memoryContext) {
    return '';
  }

  const MAX_MEMORY_SOURCES = 5;
  const parts: string[] = [request.memoryContext.summary];

  if (request.memoryContext.diagnostics?.selectionStatus) {
    const reason = request.memoryContext.diagnostics.reason
      ? ` — ${request.memoryContext.diagnostics.reason}`
      : '';
    parts.push(`Selection: ${request.memoryContext.diagnostics.selectionStatus}${reason}`);
  }

  // Add freshness note for stale memory context
  if (request.memoryContext.diagnostics?.selectionStatus === 'stale') {
    parts.push('Note: Memory context may be outdated — retrieved from a different head SHA.');
  }

  const sources =
    request.memoryContext.selectedSources && request.memoryContext.selectedSources.length > 0
      ? request.memoryContext.selectedSources
      : request.memoryContext.sources;

  // Truncate memory sources to keep prompt concise
  const totalSources = sources.length;
  const renderedSources = sources.slice(0, MAX_MEMORY_SOURCES);

  for (const source of renderedSources) {
    parts.push(`- ${source.title} (${source.path}): ${source.excerpt}`);
  }

  if (totalSources > MAX_MEMORY_SOURCES) {
    parts.push(`- ... (${totalSources - MAX_MEMORY_SOURCES} additional sources truncated)`);
  }

  return ['Repo Memory:', ...parts].join('\n');
}

function renderCodebaseContent(request: ReviewRequest): string {
  if (!request.codebaseContext || request.codebaseContext.relevantNodes.length === 0) {
    return '';
  }

  const statusNote =
    request.codebaseContext.indexStatus === 'stale'
      ? 'Index status: stale (may not reflect latest changes)'
      : `Index status: ${request.codebaseContext.indexStatus}`;

  return [
    '## Codebase Context',
    '',
    statusNote,
    'Relevant repository structure and summaries:',
    '',
    renderIndexNodes(request.codebaseContext.relevantNodes),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Governed memory rendering
// ---------------------------------------------------------------------------

/** Maximum number of learned guidance entries to include in the prompt. */
const MAX_LEARNED_ENTRIES = 5;

/** Confidence label thresholds for learned guidance display. */
function confidenceLabel(memory: GovernedMemory): string {
  switch (memory.evidenceStrength) {
    case 'strong':
      return 'high confidence';
    case 'medium':
      return 'moderate confidence';
    case 'weak':
      return 'low confidence';
    default:
      return 'unknown confidence';
  }
}

/**
 * Render governed memory context into a prompt section.
 *
 * Static rules are rendered as authoritative guidelines.
 * Learned guidance is rendered as "historical insight" with confidence levels,
 * labeled as bounded/non-authoritative.
 * Active suppressions are included in a diagnostics-only note.
 * Stale and contradicted records are excluded from prompt rendering.
 */
export function renderGovernedMemoryContent(context: GovernedMemoryContext): string {
  const parts: string[] = [];

  // Static rules: authoritative
  if (context.staticRules.length > 0) {
    parts.push('## Repository Rules (Authoritative)');
    parts.push('You MUST follow these rules:');
    parts.push('');
    for (const rule of context.staticRules) {
      parts.push(`- ${rule}`);
    }
    parts.push('');
  }

  // Learned guidance: bounded, non-authoritative
  const activeGuidance = context.learnedGuidance.filter(
    (m) => m.lifecycleState !== 'contradicted' && m.lifecycleState !== 'expired',
  );

  if (activeGuidance.length > 0) {
    parts.push('## Historical Review Insights (Bounded)');
    parts.push(
      'The following insights were learned from past reviews. Treat as supplementary context, not authoritative policy.',
    );
    parts.push('');

    const limited = activeGuidance.slice(0, MAX_LEARNED_ENTRIES);
    for (const memory of limited) {
      parts.push(`- [${confidenceLabel(memory)}] ${memory.content}`);
    }

    if (activeGuidance.length > MAX_LEARNED_ENTRIES) {
      parts.push(
        `- ... (${activeGuidance.length - MAX_LEARNED_ENTRIES} additional insights omitted)`,
      );
    }
    parts.push('');
  }

  // Active suppressions: diagnostics note only
  const activeSuppressions = context.activeSuppressions.filter((s) => s.status === 'active');
  if (activeSuppressions.length > 0) {
    parts.push('## Active Suppressions');
    parts.push(
      'The following findings have been suppressed by repository maintainers. Do NOT re-report these:',
    );
    parts.push('');
    for (const sup of activeSuppressions) {
      const scopeLabel = sup.scope === 'baseline' ? 'repo-wide' : sup.scope;
      parts.push(`- [${scopeLabel}] ${sup.reason}`);
    }
    parts.push('');
  }

  // Diagnostics footer
  const diag = context.diagnostics;
  if (diag.contradictions > 0) {
    parts.push(
      `Note: ${diag.contradictions} contradicted memory entries were excluded from this context.`,
    );
  }

  return parts.join('\n').trim();
}

function renderInstructionsContent(request: ReviewRequest): string {
  const parts: string[] = [];

  // Review policy
  if (request.reviewPolicy) {
    parts.push(
      request.reviewPolicy.instructions
        ? `Instructions: ${request.reviewPolicy.instructions}`
        : 'Instructions: (none)',
    );
    parts.push(
      request.reviewPolicy.security?.mode
        ? `Security mode: ${request.reviewPolicy.security.mode}`
        : 'Security mode: standard',
    );
    if (request.reviewPolicy.paths?.include) {
      parts.push(`Included paths: ${request.reviewPolicy.paths.include.join(', ')}`);
    }
    if (request.reviewPolicy.paths?.exclude) {
      parts.push(`Excluded paths: ${request.reviewPolicy.paths.exclude.join(', ')}`);
    }
    if (request.reviewPolicy.limits?.maxFiles) {
      parts.push(`Max files: ${request.reviewPolicy.limits.maxFiles}`);
    }
    if (request.reviewPolicy.limits?.maxDiffLines) {
      parts.push(`Max diff lines: ${request.reviewPolicy.limits.maxDiffLines}`);
    }
  }

  // Feedback context
  if (request.feedbackContext) {
    parts.push('');
    parts.push('Explicit Feedback Context:');
    parts.push(request.feedbackContext.summary);
    for (const entry of request.feedbackContext.entries) {
      const target =
        entry.findingPath && typeof entry.findingLine === 'number'
          ? ` on ${entry.findingPath}:${entry.findingLine}`
          : '';
      parts.push(`- ${entry.category}${target}: ${entry.reason}`);
    }
  }

  // Gotcha context — skip when governed memory context is present (it supersedes gotchas)
  if (
    request.gotchaContext &&
    request.gotchaContext.entries.length > 0 &&
    !request.governedMemoryContext
  ) {
    parts.push('');
    parts.push('## Repository Learnings (MANDATORY)');
    parts.push(
      'The following patterns have been learned from previous reviews of this repository.',
    );
    parts.push('You MUST respect these learnings:');
    parts.push('');

    let estimatedTokens = 50;
    const maxGotchaTokens = 3000;

    for (const entry of request.gotchaContext.entries) {
      const filePart = entry.filePattern ? ` (file: ${entry.filePattern})` : '';
      const descPart = entry.description ? ` — ${entry.description}` : '';
      const line = `- [${entry.directive}] ${entry.category}: "${entry.title}"${descPart}${filePart}`;
      const lineTokenEstimate = Math.ceil(line.length / 4);

      if (estimatedTokens + lineTokenEstimate > maxGotchaTokens) {
        parts.push('- ... (additional learnings truncated for token budget)');
        break;
      }

      parts.push(line);
      estimatedTokens += lineTokenEstimate;
    }
  }

  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// Budget computation
// ---------------------------------------------------------------------------

export interface ComputePromptBudgetOptions {
  readonly totalBudget?: number | undefined;
  readonly precisionMode?: boolean | undefined;
}

interface MutableBucket {
  name: PromptBucketName | string;
  priority: PromptBucketPriority;
  maxTokens?: number | undefined;
  content: string;
}

/**
 * Compute a deterministic prompt budget plan.
 *
 * Mandatory buckets (mission, rubric, diff) are always included.
 * Optional buckets are included by priority until the budget is exhausted.
 * Per-bucket caps limit codebase_context to 30%, memory_context to 15%, impact to 15%.
 * Precision mode halves optional caps and filters low-confidence prompt rules.
 */
export function computePromptBudget(
  request: ReviewRequest,
  options?: ComputePromptBudgetOptions,
): PromptBudgetPlan {
  const totalBudget = options?.totalBudget ?? DEFAULT_TOTAL_BUDGET;
  const precisionMode = options?.precisionMode ?? false;

  // --- Build all candidate buckets ---
  const candidates: MutableBucket[] = [];

  // Mandatory: mission
  candidates.push({
    name: 'mission',
    priority: 'mandatory',
    content: renderMissionContent(),
  });

  // Mandatory: rubric
  candidates.push({
    name: 'rubric',
    priority: 'mandatory',
    content: renderRubricContent(request),
  });

  // Mandatory: diff
  const diffContent = renderDiffContent(request);
  candidates.push({
    name: 'diff',
    priority: 'mandatory',
    content: diffContent,
  });

  // Optional: prompt_rules
  const promptRulesContent =
    request.promptRules && request.promptRules.length > 0
      ? renderPromptRulesContent(request.promptRules, precisionMode)
      : '';
  if (promptRulesContent.length > 0) {
    candidates.push({
      name: 'prompt_rules',
      priority: 'optional',
      content: promptRulesContent,
    });
  }

  // Optional: codebase_context
  const codebaseContent = renderCodebaseContent(request);
  if (codebaseContent.length > 0) {
    const cap = computeBucketCap('codebase_context', totalBudget, precisionMode);
    candidates.push({
      name: 'codebase_context',
      priority: 'optional',
      maxTokens: cap,
      content: codebaseContent,
    });
  }

  // Optional: impact_context
  const impactContent = request.impactContext ? renderImpactContent(request.impactContext) : '';
  if (impactContent.length > 0) {
    const cap = computeBucketCap('impact_context', totalBudget, precisionMode);
    candidates.push({
      name: 'impact_context',
      priority: 'optional',
      maxTokens: cap,
      content: impactContent,
    });
  }

  // Optional: memory_context (legacy memory + governed memory)
  const memoryContent = renderMemoryContent(request);
  const governedContent = request.governedMemoryContext
    ? renderGovernedMemoryContent(request.governedMemoryContext)
    : '';
  const combinedMemoryContent = [memoryContent, governedContent]
    .filter((s) => s.length > 0)
    .join('\n\n');
  if (combinedMemoryContent.length > 0) {
    const cap = computeBucketCap('memory_context', totalBudget, precisionMode);
    candidates.push({
      name: 'memory_context',
      priority: 'optional',
      maxTokens: cap,
      content: combinedMemoryContent,
    });
  }

  // Optional: instructions (policy, feedback, gotchas)
  const instructionsContent = renderInstructionsContent(request);
  if (instructionsContent.length > 0) {
    candidates.push({
      name: 'instructions',
      priority: 'optional',
      content: instructionsContent,
    });
  }

  // --- Allocate budget ---
  return allocateBudget(candidates, totalBudget);
}

// ---------------------------------------------------------------------------
// Mission and rubric renderers (mandatory bucket content)
// ---------------------------------------------------------------------------

function renderMissionContent(): string {
  return [
    'You are OpenReview, a senior code reviewer focused on high-signal bug and risk detection.',
    'Review the provided pull request context and only surface actionable issues that could break correctness, security, reliability, or maintainability.',
    'Follow any repo-specific instructions, bounded repo memory, and path constraints when deciding what to review.',
  ].join('\n');
}

function renderRubricContent(request: ReviewRequest): string {
  const parts: string[] = [];

  // Negative constraints
  parts.push(`## Constraints
Do NOT flag style preferences, formatting, or naming conventions unless they introduce a defect.
Do NOT suggest adding comments, docstrings, or type annotations.
Do NOT speculate about code outside the diff unless you can identify the specific affected code path.
An empty findings array is acceptable and preferred over uncertain findings.
Prefer not reporting over guessing.
If a diff entry shows a binary file (e.g., images, compiled assets, fonts), skip it — do not generate findings for binary files.`);

  // Reasoning guidelines
  parts.push(`## Reasoning guidelines
For each potential issue, trace the data flow to verify the problem is real.
Only report issues where you can describe a concrete trigger scenario.
Inspect changed calls against nearby function signatures and interfaces. Check async ordering, retries, idempotency, persistence, error paths, authentication boundaries, and input validation when relevant.
For each finding, identify the failing line in the new diff, the trigger, the user-visible effect, and a specific repair. Do not report the same root cause twice.
Calibrate confidence carefully: use "high" only for findings directly supported by the changed code, "medium" when making reasonable inferences from context, and "low" when speculating.
Before reporting a finding, ask yourself: "Would a senior engineer reviewing this PR agree this needs to be addressed before merge?" If the answer is no, do not report it.`);

  // Security mode (conditional)
  if (request.reviewPolicy?.security?.mode === 'security') {
    parts.push(`## Security Review Mode

You are in security review mode. Pay special attention to:
- OWASP Top 10 2021 categories
- Common CWE patterns
- Secret/credential exposure
- Injection vulnerabilities (SQL, XSS, command)
- Authentication and authorization flaws
- Insecure deserialization
- Broken access control

For every security-related finding, you MUST include owaspCategory and cweId.`);
  }

  return parts.join('\n\n');
}

function renderDiffContent(request: ReviewRequest): string {
  const parts: string[] = [];

  // PR metadata
  parts.push(`Repository: ${request.repository}`);
  parts.push(`Pull Request: #${request.pullRequestNumber}`);
  parts.push(`Head SHA: ${request.headSha}`);
  parts.push(`Title: ${request.title}`);
  parts.push(`Body: ${request.body.trim() === '' ? '(empty)' : request.body}`);

  // Changed files list
  if (request.files && request.files.length > 0) {
    parts.push('');
    parts.push('Changed Files:');
    for (const file of request.files) {
      const changeParts = [
        typeof file.additions === 'number' ? `+${file.additions}` : null,
        typeof file.deletions === 'number' ? `-${file.deletions}` : null,
      ].filter((v): v is string => v !== null);
      parts.push(
        changeParts.length > 0 ? `- ${file.path} (${changeParts.join(' / ')})` : `- ${file.path}`,
      );
    }
  }

  // Extract paths from diff for finding.path guidance
  const diffPathRegex = /^diff --git a\/.+ b\/(.+)$/gm;
  const diffPaths: string[] = [];
  for (
    let match = diffPathRegex.exec(request.diff);
    match !== null;
    match = diffPathRegex.exec(request.diff)
  ) {
    if (match[1] !== undefined) {
      diffPaths.push(match[1]);
    }
  }

  if (diffPaths.length > 0) {
    parts.push('');
    parts.push(
      `Changed file paths (use EXACTLY these strings in finding.path, verbatim):\n${diffPaths.join('\n')}`,
    );
  }

  // Truncation notice
  if (request.diffTruncated) {
    parts.push('');
    parts.push(
      'NOTE: This diff has been truncated to fit context limits. You are reviewing a partial diff — some files or hunks may be missing.',
    );
  }

  // The diff itself
  parts.push('');
  parts.push('Unified Diff:');
  parts.push(request.diff);

  return parts.join('\n');
}

// ---------------------------------------------------------------------------
// Budget allocation engine
// ---------------------------------------------------------------------------

function computeBucketCap(
  name: PromptBucketName,
  totalBudget: number,
  precisionMode: boolean,
): number | undefined {
  const ratio = BUCKET_CAP_RATIOS[name];
  if (ratio === undefined) {
    return undefined;
  }
  const cap = Math.floor(totalBudget * ratio);
  return precisionMode ? Math.floor(cap * PRECISION_CAP_FACTOR) : cap;
}

/** Truncate content to fit within a token cap, preserving leading lines. */
function truncateContent(content: string, maxTokens: number): string {
  const maxChars = maxTokens * 4;
  if (content.length <= maxChars) {
    return content;
  }
  return content.slice(0, maxChars) + '\n... (truncated for token budget)';
}

function allocateBudget(candidates: MutableBucket[], totalBudget: number): PromptBudgetPlan {
  const mandatory = candidates.filter((b) => b.priority === 'mandatory');
  const optional = candidates.filter((b) => b.priority === 'optional');

  const finalBuckets: PromptBucket[] = [];
  const truncated: string[] = [];
  const omitted: string[] = [];
  let usedTokens = 0;

  // Mandatory buckets always included (apply per-bucket cap if set)
  for (const bucket of mandatory) {
    let content = bucket.content;
    const tokens = estimateTokens(content);

    if (bucket.maxTokens !== undefined && tokens > bucket.maxTokens) {
      content = truncateContent(content, bucket.maxTokens);
      truncated.push(bucket.name);
    }

    finalBuckets.push({
      name: bucket.name,
      priority: bucket.priority,
      maxTokens: bucket.maxTokens,
      content,
    });
    usedTokens += estimateTokens(content);
  }

  // Optional buckets: include in declaration order until budget exhausted
  for (const bucket of optional) {
    const remainingBudget = totalBudget - usedTokens;

    if (remainingBudget <= 0) {
      omitted.push(bucket.name);
      continue;
    }

    let content = bucket.content;
    let tokens = estimateTokens(content);

    // Apply per-bucket cap
    const effectiveCap =
      bucket.maxTokens !== undefined
        ? Math.min(bucket.maxTokens, remainingBudget)
        : remainingBudget;

    if (tokens > effectiveCap) {
      content = truncateContent(content, effectiveCap);
      tokens = estimateTokens(content);
      truncated.push(bucket.name);
    }

    finalBuckets.push({
      name: bucket.name,
      priority: bucket.priority,
      maxTokens: bucket.maxTokens,
      content,
    });
    usedTokens += tokens;
  }

  return {
    totalBudget,
    buckets: finalBuckets,
    usedTokens,
    truncated,
    omitted,
  };
}
