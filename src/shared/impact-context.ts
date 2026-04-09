import type { ImpactContext, ImpactContextSlice } from '../review/contracts.js';
import type { ImpactSlice } from './impact-slicing.js';

/**
 * Convert raw impact slices into a compact ImpactContext suitable for prompt rendering.
 * Deduplicates modules and dependency chains across all slices.
 */
export function buildImpactContextFromSlices(
  slices: readonly ImpactSlice[],
): ImpactContext | undefined {
  if (slices.length === 0) {
    return undefined;
  }

  const contextSlices: ImpactContextSlice[] = [];
  const moduleSet = new Set<string>();
  const chainSet = new Set<string>();

  for (const slice of slices) {
    const anchorName = slice.anchor?.name;

    contextSlices.push({
      path: slice.path,
      ...(anchorName ? { anchor: anchorName } : {}),
      callees: slice.callees.map((c) => c.name),
      callers: slice.callers.map((c) => c.name),
      types: slice.types.map((t) => t.name),
    });

    // Derive module from path (first meaningful directory)
    const moduleName = deriveModuleName(slice.path);
    if (moduleName) {
      moduleSet.add(moduleName);
    }

    // Build dependency chains: anchor -> callees, callers -> anchor
    if (anchorName) {
      for (const callee of slice.callees) {
        chainSet.add(`${anchorName} -> ${callee.name}`);
      }
      for (const caller of slice.callers) {
        chainSet.add(`${caller.name} -> ${anchorName}`);
      }
    }
  }

  const affectedModules = [...moduleSet];
  const dependencyChains = [...chainSet].slice(0, 20); // Cap chains

  if (contextSlices.length === 0 && affectedModules.length === 0) {
    return undefined;
  }

  return {
    slices: contextSlices,
    affectedModules,
    dependencyChains,
  };
}

function deriveModuleName(filePath: string): string | null {
  const segments = filePath.replace(/^b\//, '').split('/');
  // Skip common prefixes like src/, lib/, app/
  const commonPrefixes = new Set(['src', 'lib', 'app', 'packages']);
  let startIndex = 0;

  while (startIndex < segments.length - 1 && commonPrefixes.has(segments[startIndex]!)) {
    startIndex += 1;
  }

  // The first meaningful directory segment is the module
  if (startIndex < segments.length - 1) {
    return segments[startIndex]!;
  }

  return null;
}
