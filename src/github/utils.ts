export function splitRepository(repository: string): { owner: string; repo: string } {
  const [owner, repo] = repository.split('/');

  if (!owner || !repo) {
    throw new Error(`Invalid repository name: ${repository}`);
  }

  return { owner, repo };
}

export function normalizePrivateKey(value: string): string {
  return value.includes('\\n') ? value.replace(/\\n/g, '\n') : value;
}
