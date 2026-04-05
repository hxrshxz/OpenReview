function shieldsEncode(text: string): string {
  return text
    .replace(/-/g, '--')
    .replace(/_/g, '__')
    .replace(/ /g, '_');
}

export function severityBadge(severity: string): string {
  const colors: Record<string, string> = {
    critical: 'b31a1a',
    high: 'db6d28',
    medium: 'dbab09',
    low: '1a7f37',
    nit: '656d76',
  };
  const color = colors[severity.toLowerCase()] ?? '656d76';
  return `![${severity.toLowerCase()}](https://img.shields.io/badge/-${shieldsEncode(severity.toUpperCase())}-${color}?style=flat-square)`;
}
