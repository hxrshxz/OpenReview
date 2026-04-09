import {
  extractSymbolName,
  findEnclosingScopeForLines,
  loadGetParserForFile,
  type GetParserForFile,
  type TSNode,
} from './context-expander.js';
import { collectChangedLineHunks, type ParsedDiffFile } from './diff-hunks.js';

export interface ImpactSliceSymbol {
  readonly kind: string;
  readonly name: string;
  readonly range: { start: number; end: number };
}

export interface ImpactSlice {
  readonly path: string;
  readonly changedRange: { start: number; end: number };
  readonly deletedRange?: { start: number; end: number };
  readonly degradedDeletion?: boolean;
  readonly anchor?: ImpactSliceSymbol;
  readonly callees: readonly ImpactSliceSymbol[];
  readonly callers: readonly ImpactSliceSymbol[];
  readonly types: readonly ImpactSliceSymbol[];
}

export interface BuildChangedLinesImpactSlicesOptions {
  readonly getParserForFile?: GetParserForFile | null;
}

const FUNCTION_DECLARATION_TYPES = new Set([
  'function_declaration',
  'function_definition',
  'method_definition',
  'method_declaration',
  'function_item',
]);

const TYPE_DECLARATION_KINDS = new Map<string, string>([
  ['type_alias_declaration', 'type'],
  ['interface_declaration', 'interface'],
  ['class_declaration', 'class'],
  ['class_definition', 'class'],
]);

const MAX_NEARBY_TYPE_DISTANCE = 20;

export async function buildChangedLinesImpactSlices(
  files: readonly ParsedDiffFile[],
  fileContents: ReadonlyMap<string, string>,
  options: BuildChangedLinesImpactSlicesOptions = {},
): Promise<ImpactSlice[]> {
  const changedHunks = collectChangedLineHunks(files);
  if (changedHunks.length === 0) {
    return [];
  }

  const getParserForFile =
    options.getParserForFile === undefined
      ? await loadGetParserForFile()
      : options.getParserForFile;

  const slices: ImpactSlice[] = [];

  for (const hunk of changedHunks) {
    const content = getFileContentForPath(fileContents, hunk.path);
    if (content === undefined || getParserForFile === null || hunk.deletedOnly === true) {
      slices.push(makeFallbackSlice(hunk.path, hunk.startLine, hunk.endLine, hunk.deletedOnly));
      continue;
    }

    let parser = null;
    try {
      parser = await getParserForFile(hunk.path);
    } catch {
      parser = null;
    }

    if (parser === null) {
      slices.push(makeFallbackSlice(hunk.path, hunk.startLine, hunk.endLine, hunk.deletedOnly));
      continue;
    }

    try {
      const tree = parser.parse(content);
      slices.push(buildSliceFromTree(hunk.path, hunk.startLine, hunk.endLine, tree.rootNode));
    } catch {
      slices.push(makeFallbackSlice(hunk.path, hunk.startLine, hunk.endLine, hunk.deletedOnly));
    }
  }

  return slices;
}

function getFileContentForPath(
  fileContents: ReadonlyMap<string, string>,
  diffPath: string,
): string | undefined {
  const directMatch = fileContents.get(diffPath);
  if (directMatch !== undefined) {
    return directMatch;
  }

  if (diffPath.startsWith('b/')) {
    const repoRelativePath = diffPath.slice(2);
    const repoRelativeMatch = fileContents.get(repoRelativePath);
    if (repoRelativeMatch !== undefined) {
      return repoRelativeMatch;
    }

    const renamedDestinationPath = resolveBraceExpandedRenamePath(repoRelativePath);
    if (renamedDestinationPath !== null) {
      return fileContents.get(renamedDestinationPath);
    }
  }

  return undefined;
}

function resolveBraceExpandedRenamePath(path: string): string | null {
  if (!path.includes('{') || !path.includes('=>')) {
    return null;
  }

  const normalized = path.replace(
    /\{([^{}]+?)\s*=>\s*([^{}]+?)\}/g,
    (_match, _oldPart, newPart: string) => newPart.trim(),
  );
  return normalized === path ? null : normalized;
}

function buildSliceFromTree(
  path: string,
  startLine: number,
  endLine: number,
  rootNode: TSNode,
): ImpactSlice {
  const enclosing = findEnclosingScopeForLines(rootNode, startLine, endLine);
  if (enclosing === null) {
    return makeFallbackSlice(path, startLine, endLine);
  }

  const declarations = collectDeclarations(rootNode);
  const anchorDeclaration = findDeclarationForAnchor(enclosing.node, declarations);
  const anchor = anchorDeclaration?.symbol ?? toImpactSliceSymbol(enclosing.node);
  const anchorName = anchorDeclaration?.simpleName ?? getIdentifierText(enclosing.node);

  return {
    path,
    changedRange: { start: startLine, end: endLine },
    ...(anchor === undefined ? {} : { anchor }),
    callees: resolveReferencesToSymbols(
      collectChangedLineReferences(enclosing.node, startLine, endLine, false),
      declarations.functions,
      anchorName,
      undefined,
      enclosing.node,
    ),
    callers: resolveCallers(
      anchorName,
      enclosing.node,
      declarations.functions,
      declarations.functions,
    ),
    types: resolveReferencesToSymbols(
      collectChangedLineReferences(enclosing.node, startLine, endLine, true),
      declarations.types,
      undefined,
      (declaration) => isNearbyTypeDeclaration(declaration.node, startLine, endLine),
    ),
  };
}

function makeFallbackSlice(
  path: string,
  startLine: number,
  endLine: number,
  deletedOnly = false,
): ImpactSlice {
  return {
    path,
    changedRange: { start: startLine, end: endLine },
    ...(deletedOnly
      ? {
          deletedRange: { start: startLine, end: endLine },
          degradedDeletion: true,
        }
      : {}),
    callees: [],
    callers: [],
    types: [],
  };
}

function collectDeclarations(rootNode: TSNode): {
  functions: Declaration[];
  types: Declaration[];
} {
  const functions: Declaration[] = [];
  const types: Declaration[] = [];

  walk(rootNode, (node) => {
    const arrowFunctionDeclaration = createArrowFunctionDeclaration(node);
    if (arrowFunctionDeclaration !== null) {
      functions.push(arrowFunctionDeclaration);
      return;
    }

    const name = extractSymbolName(node);
    if (name === null) {
      return;
    }

    const symbol = toImpactSliceSymbol(node);
    if (symbol === undefined) {
      return;
    }

    const declaration: Declaration = {
      node,
      anchorNode: node,
      simpleName: getIdentifierText(node),
      symbol,
    };

    if (FUNCTION_DECLARATION_TYPES.has(node.type)) {
      functions.push(declaration);
      return;
    }

    if (TYPE_DECLARATION_KINDS.has(node.type)) {
      types.push(declaration);
    }
  });

  return { functions, types };
}

interface Declaration {
  readonly node: TSNode;
  readonly anchorNode: TSNode;
  readonly simpleName: string | null;
  readonly symbol: ImpactSliceSymbol;
}

function findDeclarationForAnchor(
  node: TSNode,
  declarations: { functions: readonly Declaration[]; types: readonly Declaration[] },
): Declaration | undefined {
  return [...declarations.functions, ...declarations.types].find(
    (declaration) => declaration.anchorNode === node,
  );
}

function createArrowFunctionDeclaration(node: TSNode): Declaration | null {
  if (node.type !== 'variable_declarator') {
    return null;
  }

  const simpleName = getIdentifierText(node);
  const arrowFunction = findChildOfType(node, 'arrow_function');
  if (simpleName === null || arrowFunction === null) {
    return null;
  }

  return {
    node,
    anchorNode: arrowFunction,
    simpleName,
    symbol: {
      kind: 'function',
      name: `function ${simpleName}`,
      range: {
        start: arrowFunction.startPosition.row + 1,
        end: arrowFunction.endPosition.row + 1,
      },
    },
  };
}

function collectChangedLineReferences(
  node: TSNode,
  startLine: number,
  endLine: number,
  typeOnly: boolean,
): SymbolReference[] {
  const references: SymbolReference[] = [];
  const seen = new Set<string>();

  walk(node, (current) => {
    if (!intersectsChangedLines(current, startLine, endLine)) {
      return;
    }

    if (typeOnly) {
      if (
        current.type === 'type_identifier' ||
        current.type === 'identifier' ||
        current.type === 'property_identifier'
      ) {
        const text = extractNodeText(current);
        if (text !== null && isTypeReferenceNode(current)) {
          const key = `type:${text}`;
          if (!seen.has(key)) {
            seen.add(key);
            references.push({ name: text, viaThisMember: false });
          }
        }
      }
      return;
    }

    if (current.type === 'call_expression') {
      const target = describeCallTarget(current);
      if (target?.kind === 'bare') {
        const key = `bare:${target.name}`;
        if (!seen.has(key)) {
          seen.add(key);
          references.push({ name: target.name, viaThisMember: false });
        }
      }

      if (target?.kind === 'member' && target.directThisMember) {
        const key = `this:${target.property}`;
        if (!seen.has(key)) {
          seen.add(key);
          references.push({ name: target.property, viaThisMember: true });
        }
      }
    }
  });

  return references;
}

interface SymbolReference {
  readonly name: string;
  readonly viaThisMember: boolean;
}

function resolveReferencesToSymbols(
  references: readonly SymbolReference[],
  declarations: readonly Declaration[],
  excludeName?: string | null,
  includeDeclaration: (declaration: Declaration) => boolean = () => true,
  anchorNode?: TSNode,
): ImpactSliceSymbol[] {
  const symbols: ImpactSliceSymbol[] = [];
  const seen = new Set<string>();

  for (const reference of references) {
    const name = reference.name;
    if (excludeName !== undefined && name === excludeName) {
      continue;
    }

    const declaration = selectDeclarationForReference(
      reference,
      declarations,
      includeDeclaration,
      anchorNode,
    );
    if (declaration === undefined || !includeDeclaration(declaration)) {
      continue;
    }

    if (
      reference.viaThisMember === true &&
      anchorNode !== undefined &&
      !sharesClassScope(anchorNode, declaration.node)
    ) {
      continue;
    }

    const key = `${declaration.symbol.kind}:${declaration.symbol.name}:${declaration.symbol.range.start}`;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    symbols.push(declaration.symbol);
  }

  return symbols;
}

function resolveCallers(
  anchorName: string | null,
  anchorNode: TSNode,
  declarations: readonly Declaration[],
  allFunctionDeclarations: readonly Declaration[],
): ImpactSliceSymbol[] {
  if (anchorName === null) {
    return [];
  }

  const callers: Array<{ symbol: ImpactSliceSymbol; direct: boolean }> = [];

  for (const declaration of declarations) {
    if (declaration.anchorNode === anchorNode) {
      continue;
    }

    const directCall = declarationCallsAnchorDirectly(
      declaration,
      anchorName,
      anchorNode,
      allFunctionDeclarations,
    );
    const nestedCall = declarationContainsNestedCaller(
      declaration,
      anchorName,
      anchorNode,
      allFunctionDeclarations,
    );

    if (directCall || nestedCall) {
      callers.push({ symbol: declaration.symbol, direct: directCall });
    }
  }

  return compactNestedCallers(callers);
}

function compactNestedCallers(
  callers: ReadonlyArray<{ symbol: ImpactSliceSymbol; direct: boolean }>,
): ImpactSliceSymbol[] {
  return callers
    .filter((caller, index) => {
      return !callers.some((other, otherIndex) => {
        if (index === otherIndex) {
          return false;
        }

        return (
          caller.direct === false &&
          caller.symbol.range.start <= other.symbol.range.start &&
          caller.symbol.range.end >= other.symbol.range.end &&
          (caller.symbol.range.start !== other.symbol.range.start ||
            caller.symbol.range.end !== other.symbol.range.end)
        );
      });
    })
    .map((caller) => caller.symbol);
}

function isSameOrNestedScope(candidateNode: TSNode, anchorNode: TSNode): boolean {
  if (candidateNode === anchorNode) {
    return false;
  }

  return (
    candidateNode.startPosition.row >= anchorNode.startPosition.row &&
    candidateNode.endPosition.row <= anchorNode.endPosition.row
  );
}

function compareByNarrowerRange(left: Declaration, right: Declaration): number {
  const leftSize = left.node.endPosition.row - left.node.startPosition.row;
  const rightSize = right.node.endPosition.row - right.node.startPosition.row;
  return leftSize - rightSize;
}

function toImpactSliceSymbol(node: TSNode): ImpactSliceSymbol | undefined {
  const kind = symbolKindForNode(node.type);
  const simpleName = getIdentifierText(node);
  const name = extractSymbolName(node);
  if (kind === null) {
    return undefined;
  }

  const label =
    kind === 'function'
      ? (name ?? (simpleName !== null ? `${kind} ${simpleName}` : null))
      : simpleName !== null
        ? `${kind} ${simpleName}`
        : name;
  if (label === null) {
    return undefined;
  }

  return {
    kind,
    name: label,
    range: {
      start: node.startPosition.row + 1,
      end: node.endPosition.row + 1,
    },
  };
}

function symbolKindForNode(nodeType: string): string | null {
  if (FUNCTION_DECLARATION_TYPES.has(nodeType)) {
    return 'function';
  }

  return TYPE_DECLARATION_KINDS.get(nodeType) ?? null;
}

function getIdentifierText(node: TSNode): string | null {
  for (let index = 0; index < node.namedChildCount; index += 1) {
    const child = node.namedChild(index);
    if (child === null) {
      continue;
    }

    if (child.type === 'identifier' || child.type === 'property_identifier') {
      return extractNodeText(child);
    }
  }

  return null;
}

function findChildOfType(node: TSNode, type: string): TSNode | null {
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    if (child === null) {
      continue;
    }

    if (child.type === type) {
      return child;
    }
  }

  return null;
}

function findFirstIdentifier(node: TSNode): string | null {
  if (node.type === 'identifier' || node.type === 'property_identifier') {
    return extractNodeText(node);
  }

  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    if (child === null) {
      continue;
    }

    const identifier = findFirstIdentifier(child);
    if (identifier !== null) {
      return identifier;
    }
  }

  return null;
}

function describeCallTarget(
  node: TSNode,
):
  | { kind: 'bare'; name: string }
  | { kind: 'member'; receiver: string | null; property: string; directThisMember: boolean }
  | null {
  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    if (child === null) {
      continue;
    }

    if (child.type === 'member_expression') {
      let receiver: TSNode | null = null;
      let property: TSNode | null = null;

      for (let memberIndex = 0; memberIndex < child.childCount; memberIndex += 1) {
        const memberChild = child.child(memberIndex);
        if (memberChild === null) {
          continue;
        }

        if (receiver === null && memberChild.type !== '.' && memberChild.type !== '?.') {
          receiver = memberChild;
        }

        if (memberChild.type === 'property_identifier') {
          property = memberChild;
        }
      }

      const propertyName =
        property !== null && property.type === 'property_identifier'
          ? extractNodeText(property)
          : null;
      if (propertyName !== null) {
        const receiverName = receiver === null ? null : findFirstIdentifier(receiver);
        return {
          kind: 'member',
          receiver: receiverName,
          property: propertyName,
          directThisMember:
            receiver !== null &&
            (receiver.type === 'identifier' || receiver.type === 'this') &&
            extractNodeText(receiver) === 'this',
        };
      }
    }

    const identifier = findFirstIdentifier(child);
    if (identifier !== null) {
      return { kind: 'bare', name: identifier };
    }
  }

  return null;
}

function sharesClassScope(left: TSNode, right: TSNode): boolean {
  const leftClass = findNearestAncestorOfType(left, ['class_declaration', 'class_definition']);
  const rightClass = findNearestAncestorOfType(right, ['class_declaration', 'class_definition']);
  return leftClass !== null && leftClass === rightClass;
}

function findNearestAncestorOfType(node: TSNode, types: readonly string[]): TSNode | null {
  let current: TSNode | null = node;

  while (current !== null) {
    if (types.includes(current.type)) {
      return current;
    }

    const withParent = current as TSNode & { parent?: TSNode | null };
    current = withParent.parent ?? null;
  }

  return null;
}

function selectDeclarationForReference(
  reference: SymbolReference,
  declarations: readonly Declaration[],
  includeDeclaration: (declaration: Declaration) => boolean,
  anchorNode?: TSNode,
): Declaration | undefined {
  const matches = declarations.filter(
    (candidate) => candidate.simpleName === reference.name && includeDeclaration(candidate),
  );

  if (reference.viaThisMember === true && anchorNode !== undefined) {
    return matches.find((candidate) => sharesClassScope(anchorNode, candidate.node));
  }

  if (anchorNode !== undefined) {
    const narrowestScopedMatch = [...matches]
      .filter((candidate) => isSameOrNestedScope(candidate.node, anchorNode))
      .sort(compareByNarrowerRange)[0];
    if (narrowestScopedMatch !== undefined) {
      return narrowestScopedMatch;
    }
  }

  return matches[0];
}

function declarationCallsAnchorDirectly(
  declaration: Declaration,
  anchorName: string,
  anchorNode: TSNode,
  allFunctionDeclarations: readonly Declaration[],
): boolean {
  const directChildren = getDirectCallContainers(declaration.node);

  for (const child of directChildren) {
    if (
      containsDirectCallToAnchor(
        child,
        anchorName,
        declaration.node,
        anchorNode,
        allFunctionDeclarations,
        true,
      )
    ) {
      return true;
    }
  }

  return false;
}

function declarationContainsNestedCaller(
  declaration: Declaration,
  anchorName: string,
  anchorNode: TSNode,
  allFunctionDeclarations: readonly Declaration[],
): boolean {
  let found = false;

  walk(declaration.node, (node) => {
    if (found || node === declaration.node || !isNestedFunctionLike(node)) {
      return;
    }

    if (
      containsDirectCallToAnchor(
        node,
        anchorName,
        declaration.node,
        anchorNode,
        allFunctionDeclarations,
        true,
      )
    ) {
      found = true;
    }
  });

  return found;
}

function getDirectCallContainers(node: TSNode): TSNode[] {
  const containers: TSNode[] = [];

  if (node.type === 'variable_declarator') {
    const arrowFunction = findChildOfType(node, 'arrow_function');
    const statementBlock =
      arrowFunction === null ? null : findChildOfType(arrowFunction, 'statement_block');
    if (statementBlock !== null) {
      return [statementBlock];
    }

    if (arrowFunction !== null) {
      return [arrowFunction];
    }
  }

  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    if (child === null) {
      continue;
    }

    if (child.type === 'statement_block' || child.type === 'expression_statement') {
      containers.push(child);
    }
  }

  return containers.length > 0 ? containers : [node];
}

function containsDirectCallToAnchor(
  node: TSNode,
  anchorName: string,
  declarationNode: TSNode,
  anchorNode: TSNode,
  allFunctionDeclarations: readonly Declaration[],
  isTraversalRoot = false,
): boolean {
  if (!isTraversalRoot && isNestedFunctionLike(node)) {
    return false;
  }

  if (node.type === 'call_expression') {
    const target = describeCallTarget(node);
    if (target?.kind === 'bare' && target.name === anchorName) {
      const resolvedDeclaration = selectDeclarationForReference(
        { name: target.name, viaThisMember: false },
        allFunctionDeclarations,
        () => true,
        declarationNode,
      );

      if (resolvedDeclaration?.anchorNode === anchorNode) {
        return true;
      }
    }

    if (
      target?.kind === 'member' &&
      target.directThisMember &&
      target.property === anchorName &&
      sharesClassScope(declarationNode, anchorNode)
    ) {
      return true;
    }
  }

  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    if (
      child !== null &&
      containsDirectCallToAnchor(
        child,
        anchorName,
        declarationNode,
        anchorNode,
        allFunctionDeclarations,
      )
    ) {
      return true;
    }
  }

  return false;
}

function isNestedFunctionLike(node: TSNode): boolean {
  return (
    FUNCTION_DECLARATION_TYPES.has(node.type) ||
    node.type === 'arrow_function' ||
    node.type === 'function_expression' ||
    node.type === 'generator_function'
  );
}

function isNearbyTypeDeclaration(node: TSNode, startLine: number, endLine: number): boolean {
  const declarationStart = node.startPosition.row + 1;
  const declarationEnd = node.endPosition.row + 1;

  if (declarationStart <= endLine && declarationEnd >= startLine) {
    return true;
  }

  const distance =
    declarationEnd < startLine ? startLine - declarationEnd : declarationStart - endLine;
  return distance <= MAX_NEARBY_TYPE_DISTANCE;
}

function isTypeReferenceNode(node: TSNode): boolean {
  const parentType = getParentType(node);
  return (
    node.type === 'type_identifier' ||
    parentType === 'new_expression' ||
    parentType === 'type_annotation' ||
    parentType === 'implements_clause' ||
    parentType === 'extends_type_clause'
  );
}

function getParentType(node: TSNode): string | null {
  const withParent = node as TSNode & { parent?: TSNode | null };
  return withParent.parent?.type ?? null;
}

function extractNodeText(node: TSNode): string | null {
  const maybeText = node as TSNode & { text?: string };
  return typeof maybeText.text === 'string' && maybeText.text.length > 0 ? maybeText.text : null;
}

function intersectsChangedLines(node: TSNode, startLine: number, endLine: number): boolean {
  const nodeStartLine = node.startPosition.row + 1;
  const nodeEndLine = node.endPosition.row + 1;
  return nodeStartLine <= endLine && nodeEndLine >= startLine;
}

function walk(node: TSNode, visit: (node: TSNode) => void): void {
  visit(node);

  for (let index = 0; index < node.childCount; index += 1) {
    const child = node.child(index);
    if (child !== null) {
      walk(child, visit);
    }
  }
}
