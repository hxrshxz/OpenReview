export function assertNever(value: never): never {
  throw new Error(`Unsupported review provider: ${String(value)}`);
}
