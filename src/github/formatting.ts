function shieldsEncode(text: string): string {
  return text.replace(/-/g, '--').replace(/_/g, '__').replace(/ /g, '_');
}

export function severityBadge(severity: string): string {
  const colors: Record<string, string> = {
    critical: 'b31a1a',
    high: 'ffb347',
    medium: 'ffd33d',
    low: '1a7f37',
    nit: '656d76',
  };
  const color = colors[severity.toLowerCase()] ?? '656d76';
  return `![${severity.toLowerCase()}](https://img.shields.io/badge/-${shieldsEncode(severity.toUpperCase())}-${color}?style=flat-square)`;
}

export function priorityLabel(severity: string): string {
  const labels: Record<string, string> = {
    critical: '🔴 Critical priority',
    high: '🔴 High priority',
    medium: '🟠 Medium priority',
    low: '🟡 Low priority',
    nit: '⚪ Suggestion',
  };
  return labels[severity.toLowerCase()] ?? '⚪ Review note';
}
