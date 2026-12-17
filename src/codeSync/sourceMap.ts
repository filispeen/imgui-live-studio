export interface LineRange {
  /** 1-indexed inclusive start line */
  startLine: number;
  /** 1-indexed inclusive end line */
  endLine: number;
}

export interface SourceMapEntry extends LineRange {
  nodeId: string;
}

export type CodeSourceMap = SourceMapEntry[];

/**
 * Builds a deterministic CodeSourceMap array from a `nodeId -> LineRange` record.
 */
export function createSourceMapFromRecord(
  ranges: Record<string, LineRange>,
): CodeSourceMap {
  const entries: SourceMapEntry[] = [];
  for (const [nodeId, range] of Object.entries(ranges)) {
    if (
      Number.isFinite(range.startLine) &&
      Number.isFinite(range.endLine) &&
      range.startLine >= 1 &&
      range.endLine >= range.startLine
    ) {
      entries.push({
        nodeId,
        startLine: range.startLine,
        endLine: range.endLine,
      });
    }
  }
  return entries;
}

/**
 * Finds the deepest nested node whose line range contains `line` (1-indexed).
 * Priority goes to the narrowest span (`endLine - startLine`); ties prefer the later entry
 * because child nodes are emitted/parsed after their parent containers.
 */
export function findNodeIdByLine(
  map: readonly SourceMapEntry[],
  line: number,
): string | null {
  if (!Number.isFinite(line) || line < 1) return null;

  let bestNodeId: string | null = null;
  let bestSpan = Infinity;

  for (let i = 0; i < map.length; i++) {
    const entry = map[i];
    if (line >= entry.startLine && line <= entry.endLine) {
      const span = entry.endLine - entry.startLine;
      if (span <= bestSpan) {
        bestSpan = span;
        bestNodeId = entry.nodeId;
      }
    }
  }

  return bestNodeId;
}

/**
 * Finds the 1-indexed line range corresponding to `nodeId`, or `null` if not mapped.
 */
export function findLineRangeByNodeId(
  map: readonly SourceMapEntry[],
  nodeId: string | null,
): LineRange | null {
  if (!nodeId) return null;
  for (let i = 0; i < map.length; i++) {
    const entry = map[i];
    if (entry.nodeId === nodeId) {
      return { startLine: entry.startLine, endLine: entry.endLine };
    }
  }
  return null;
}

/**
 * Remaps nodeIds in a source map after ID reconciliation.
 */
export function remapSourceMapNodeIds(
  map: readonly SourceMapEntry[],
  idMap: ReadonlyMap<string, string>,
): CodeSourceMap {
  return map.map((entry) => ({
    nodeId: idMap.get(entry.nodeId) ?? entry.nodeId,
    startLine: entry.startLine,
    endLine: entry.endLine,
  }));
}
