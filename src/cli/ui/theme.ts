import pc from 'picocolors';
import type { ReviewSeverity } from '../../review/contracts.js';

// ── Symbols (Unicode) ────────────────────────────
export const SYM = {
  bullet:       '●',
  diamondFill:  '◆',
  diamondOpen:  '◇',
  triangle:     '▲',
  square:       '■',
  guide:        '│',
  start:        '┌',
  end:          '└',
  hRule:        '─',
  boxTopLeft:   '╭',
  boxTopRight:  '╮',
  boxBotLeft:   '╰',
  boxBotRight:  '╯',
  arrow:        '→',
} as const;

// ── Severity styling ─────────────────────────────
const severityConfig: Record<ReviewSeverity, {
  color: (s: string) => string;
  icon: string;
  label: string;
}> = {
  critical: { color: pc.red,    icon: SYM.square,       label: 'CRITICAL' },
  high:     { color: pc.red,    icon: SYM.triangle,     label: 'HIGH' },
  medium:   { color: pc.yellow, icon: SYM.triangle,     label: 'MEDIUM' },
  low:      { color: pc.blue,   icon: SYM.bullet,       label: 'LOW' },
  nit:      { color: pc.gray,   icon: SYM.diamondOpen,  label: 'NIT' },
};

export function severityBadge(severity: ReviewSeverity): string {
  const cfg = severityConfig[severity];
  return cfg.color(`${cfg.icon} ${cfg.label}`);
}

export function severityColor(severity: ReviewSeverity): (s: string) => string {
  return severityConfig[severity].color;
}

// ── Outcome styling ──────────────────────────────
export function outcomeLabel(outcome: string): string {
  switch (outcome) {
    case 'success': return pc.green(pc.bold('passed'));
    case 'failure': return pc.red(pc.bold('failed'));
    default:        return pc.yellow(pc.bold(outcome));
  }
}

// ── Generic helpers ──────────────────────────────
export function dim(s: string): string {
  return pc.dim(s);
}

export function bold(s: string): string {
  return pc.bold(s);
}

export function heading(s: string): string {
  return pc.bold(pc.cyan(s));
}

export function location(file: string, line?: number): string {
  return pc.dim(`${file}${line != null ? `:${line}` : ''}`);
}

// ── Box builder (picocolors, returns string) ─────
export function styledBox(content: string, title?: string): string {
  const lines = content.split('\n');
  const maxLen = Math.max(...lines.map(l => stripAnsiLength(l)));
  const innerWidth = Math.max(maxLen, (title?.length ?? 0) + 2, 40);

  const titleBar = title
    ? `${SYM.boxTopLeft}${SYM.hRule} ${pc.bold(title)} ${SYM.hRule.repeat(Math.max(0, innerWidth - title.length - 3))}${SYM.boxTopRight}`
    : `${SYM.boxTopLeft}${SYM.hRule.repeat(innerWidth + 2)}${SYM.boxTopRight}`;

  const bottom = `${SYM.boxBotLeft}${SYM.hRule.repeat(innerWidth + 2)}${SYM.boxBotRight}`;

  const body = lines.map(l => {
    const padding = innerWidth - stripAnsiLength(l);
    return `${SYM.guide} ${l}${' '.repeat(Math.max(0, padding))} ${SYM.guide}`;
  });

  return [titleBar, ...body, bottom].join('\n');
}

// ── ANSI-aware string length ─────────────────────
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*m/g;
function stripAnsiLength(s: string): number {
  return s.replace(ANSI_RE, '').length;
}
