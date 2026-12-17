import {
  importImGuiCpp,
  MAX_CPP_IMPORT_BYTES,
  tokenizeCpp,
  type CppToken,
  type ImportWarning,
} from '../importer';
import type { ProjectState, SceneNode } from '../model/types';
import {
  type CodeSourceMap,
  createSourceMapFromRecord,
  remapSourceMapNodeIds,
} from './sourceMap';

export type DiagnosticSeverity = 'error' | 'warning';

export interface LiveCodeDiagnostic {
  line: number;
  severity: DiagnosticSeverity;
  code: string;
  message: string;
}

export type LiveCppEvalResult =
  | {
      status: 'ok';
      project: ProjectState;
      sourceMap: CodeSourceMap;
      diagnostics: LiveCodeDiagnostic[];
      byteLength: number;
      sizeExceeded: false;
    }
  | {
      status: 'error';
      project: null;
      sourceMap: CodeSourceMap;
      diagnostics: LiveCodeDiagnostic[];
      byteLength: number;
      sizeExceeded: boolean;
    };

const FATAL_IMPORT_WARNING_CODES = new Set<ImportWarning['code']>([
  'UNBALANCED_CONTAINER',
  'UNMATCHED_END',
  'LEXER_WARNING',
]);

const OPEN_TO_CLOSE: Record<string, string> = {
  '(': ')',
  '{': '}',
  '[': ']',
};

const CLOSE_TO_OPEN: Record<string, string> = {
  ')': '(',
  '}': '{',
  ']': '[',
};

/**
 * Performs fast deterministic syntax validation on tokenized C++17 code:
 * - balanced (), {}, []
 * - no dangling `ImGui::` or `ImGui::Ident` missing `(`
 */
function validateLiveSyntax(tokens: readonly CppToken[]): LiveCodeDiagnostic[] {
  const errors: LiveCodeDiagnostic[] = [];
  const stack: Array<{ ch: string; line: number }> = [];
  const codeTokens = tokens.filter(
    (t) => t.kind !== 'comment' && t.kind !== 'preprocessor',
  );

  for (let i = 0; i < codeTokens.length; i++) {
    const tok = codeTokens[i];

    if (tok.kind === 'punct') {
      if (tok.value in OPEN_TO_CLOSE) {
        stack.push({ ch: tok.value, line: tok.line });
      } else if (tok.value in CLOSE_TO_OPEN) {
        const expectedOpen = CLOSE_TO_OPEN[tok.value];
        const top = stack[stack.length - 1];
        if (!top) {
          errors.push({
            line: tok.line,
            severity: 'error',
            code: 'UNEXPECTED_DELIMITER',
            message: `Unexpected '${tok.value}' with no matching '${expectedOpen}' at line ${tok.line}.`,
          });
        } else if (top.ch !== expectedOpen) {
          // Check if an outer delimiter matches this closer (e.g. unclosed '(' before '}')
          let matchIdx = -1;
          for (let k = stack.length - 1; k >= 0; k--) {
            if (stack[k].ch === expectedOpen) {
              matchIdx = k;
              break;
            }
          }
          if (matchIdx >= 0) {
            for (let k = stack.length - 1; k > matchIdx; k--) {
              const skipped = stack[k];
              errors.push({
                line: skipped.line,
                severity: 'error',
                code: 'UNCLOSED_DELIMITER',
                message: `Unclosed '${skipped.ch}' opened at line ${skipped.line} (missing '${OPEN_TO_CLOSE[skipped.ch]}').`,
              });
            }
            stack.splice(matchIdx);
          } else {
            errors.push({
              line: tok.line,
              severity: 'error',
              code: 'MISMATCHED_DELIMITER',
              message: `Mismatched '${tok.value}' at line ${tok.line} (expected '${OPEN_TO_CLOSE[top.ch]}' for '${top.ch}' opened at line ${top.line}).`,
            });
          }
        } else {
          stack.pop();
        }
      }
    }

    // Check incomplete `ImGui::` calls
    if (
      tok.kind === 'ident' &&
      tok.value === 'ImGui' &&
      codeTokens[i + 1]?.kind === 'punct' &&
      codeTokens[i + 1].value === '::'
    ) {
      const memberTok = codeTokens[i + 2];
      if (!memberTok || memberTok.kind !== 'ident') {
        errors.push({
          line: tok.line,
          severity: 'error',
          code: 'INCOMPLETE_IMGUI_CALL',
          message: `Incomplete ImGui:: expression at line ${tok.line}.`,
        });
      } else {
        const afterMember = codeTokens[i + 3];
        if (
          !afterMember ||
          afterMember.kind !== 'punct' ||
          afterMember.value !== '('
        ) {
          errors.push({
            line: memberTok.line,
            severity: 'error',
            code: 'INCOMPLETE_IMGUI_CALL',
            message: `Incomplete call ImGui::${memberTok.value} at line ${memberTok.line} (expected '(').`,
          });
        }
      }
    }
  }

  // Remaining unclosed openers
  for (let i = stack.length - 1; i >= 0; i--) {
    const unclosed = stack[i];
    errors.push({
      line: unclosed.line,
      severity: 'error',
      code: 'UNCLOSED_DELIMITER',
      message: `Unclosed '${unclosed.ch}' opened at line ${unclosed.line} (missing '${OPEN_TO_CLOSE[unclosed.ch]}').`,
    });
  }

  return errors;
}

function getExactMatchKey(node: SceneNode): string {
  if (node.type === 'Window') {
    return `Window::${node.label}`;
  }
  const textPart =
    node.type === 'Text' ||
    node.type === 'TextColored' ||
    node.type === 'TextWrapped' ||
    node.type === 'BulletText'
      ? `::${node.props.text ?? ''}`
      : '';
  return `${node.type}::${node.label}${textPart}`;
}

/**
 * Reconciles imported node IDs against `currentProject` so `selectedId`, `LeftSidebar`,
 * `RightInspector`, and `runtimeState` remain stable during live C++ editing.
 */
function reconcileProjectIds(
  imported: ProjectState,
  current: ProjectState,
): { project: ProjectState; idMap: Map<string, string> } {
  const idMap = new Map<string, string>();
  const claimedOldIds = new Set<string>();
  const usedFinalIds = new Set<string>();

  const claimUniqueId = (preferred: string): string => {
    if (!usedFinalIds.has(preferred)) {
      usedFinalIds.add(preferred);
      return preferred;
    }
    let suffix = 2;
    while (usedFinalIds.has(`${preferred}_${suffix}`)) {
      suffix++;
    }
    const unique = `${preferred}_${suffix}`;
    usedFinalIds.add(unique);
    return unique;
  };

  const matchSiblings = (newIds: readonly string[], oldIds: readonly string[]): void => {
    const unmatchedNew = new Set<string>(newIds);
    const availableOld = oldIds.filter((id) => !claimedOldIds.has(id) && Boolean(current.nodes[id]));

    // Pass 1: exact (type + label [+ text]) match in sibling order
    for (const newId of newIds) {
      if (!unmatchedNew.has(newId)) continue;
      const newNode = imported.nodes[newId];
      if (!newNode) continue;
      const targetKey = getExactMatchKey(newNode);
      const matchIdx = availableOld.findIndex((oldId) => {
        if (claimedOldIds.has(oldId)) return false;
        const oldNode = current.nodes[oldId];
        return Boolean(oldNode && getExactMatchKey(oldNode) === targetKey);
      });
      if (matchIdx >= 0) {
        const oldId = availableOld[matchIdx];
        claimedOldIds.add(oldId);
        idMap.set(newId, claimUniqueId(oldId));
        unmatchedNew.delete(newId);
      }
    }

    // Pass 2: same type + same cppVarName (survives renaming label while keeping variable)
    for (const newId of newIds) {
      if (!unmatchedNew.has(newId)) continue;
      const newNode = imported.nodes[newId];
      if (!newNode || !newNode.cppVarName) continue;
      const matchIdx = availableOld.findIndex((oldId) => {
        if (claimedOldIds.has(oldId)) return false;
        const oldNode = current.nodes[oldId];
        return Boolean(
          oldNode &&
            oldNode.type === newNode.type &&
            oldNode.cppVarName &&
            oldNode.cppVarName === newNode.cppVarName,
        );
      });
      if (matchIdx >= 0) {
        const oldId = availableOld[matchIdx];
        claimedOldIds.add(oldId);
        idMap.set(newId, claimUniqueId(oldId));
        unmatchedNew.delete(newId);
      }
    }

    // Pass 3: same type at matching sibling index (survives editing a window title or button label)
    for (let idx = 0; idx < newIds.length; idx++) {
      const newId = newIds[idx];
      if (!unmatchedNew.has(newId)) continue;
      const newNode = imported.nodes[newId];
      if (!newNode) continue;
      const samePosOldId = oldIds[idx];
      if (
        samePosOldId &&
        !claimedOldIds.has(samePosOldId) &&
        current.nodes[samePosOldId]?.type === newNode.type
      ) {
        claimedOldIds.add(samePosOldId);
        idMap.set(newId, claimUniqueId(samePosOldId));
        unmatchedNew.delete(newId);
        continue;
      }
      // Fallback: first remaining unmatched sibling of the same type
      const fallbackIdx = availableOld.findIndex((oldId) => {
        if (claimedOldIds.has(oldId)) return false;
        return current.nodes[oldId]?.type === newNode.type;
      });
      if (fallbackIdx >= 0) {
        const oldId = availableOld[fallbackIdx];
        claimedOldIds.add(oldId);
        idMap.set(newId, claimUniqueId(oldId));
        unmatchedNew.delete(newId);
      }
    }

    // Pass 4: keep freshly generated unique ID for genuinely new nodes
    for (const newId of newIds) {
      if (!idMap.has(newId)) {
        idMap.set(newId, claimUniqueId(newId));
      }
    }

    // Recurse into children of matched pairs
    for (const newId of newIds) {
      const newNode = imported.nodes[newId];
      if (!newNode || newNode.children.length === 0) continue;
      const reconciledId = idMap.get(newId);
      const oldParent = reconciledId ? current.nodes[reconciledId] : undefined;
      matchSiblings(newNode.children, oldParent ? oldParent.children : []);
    }
  };

  matchSiblings(imported.rootWindowIds, current.rootWindowIds);

  // Rewrite all nodes and references using idMap
  const reconciledNodes: Record<string, SceneNode> = {};
  for (const [origId, node] of Object.entries(imported.nodes)) {
    const mappedId = idMap.get(origId) ?? claimUniqueId(origId);
    const mappedChildren = node.children.map((cid) => idMap.get(cid) ?? cid);
    if (node.type === 'Window') {
      reconciledNodes[mappedId] = {
        ...node,
        id: mappedId,
        children: mappedChildren,
      };
    } else {
      const mappedParentId =
        node.parentId === '' ? '' : (idMap.get(node.parentId) ?? node.parentId);
      reconciledNodes[mappedId] = {
        ...node,
        id: mappedId,
        parentId: mappedParentId,
        children: mappedChildren,
      };
    }
  }

  const reconciledRootIds = imported.rootWindowIds.map((rid) => idMap.get(rid) ?? rid);
  const preservedSelectedId =
    current.selectedId && reconciledNodes[current.selectedId]
      ? current.selectedId
      : (reconciledRootIds[0] ?? null);

  return {
    idMap,
    project: {
      ...imported,
      rootWindowIds: reconciledRootIds,
      nodes: reconciledNodes,
      selectedId: preservedSelectedId,
    },
  };
}

/**
 * Pure, deterministic evaluator for live C++17 code edits.
 * Enforces the 512 KB size cap, validates syntax & container balance so broken drafts
 * never overwrite the canvas (Last-Good-State invariant), reconciles node IDs and `selectedId`,
 * preserves `viewport` settings, and returns a reconciled `CodeSourceMap`.
 */
export function evaluateLiveCppDraft(
  source: string,
  currentProject: ProjectState,
): LiveCppEvalResult {
  const byteLength = new TextEncoder().encode(source).length;

  if (byteLength > MAX_CPP_IMPORT_BYTES) {
    return {
      status: 'error',
      project: null,
      sourceMap: [],
      diagnostics: [
        {
          line: 1,
          severity: 'error',
          code: 'SIZE_LIMIT_EXCEEDED',
          message: `Code buffer exceeds the 512 KB live-sync limit (${(byteLength / 1024).toFixed(1)} KB). Live sync is paused — use manual apply after trimming.`,
        },
      ],
      byteLength,
      sizeExceeded: true,
    };
  }

  if (source.trim().length === 0) {
    return {
      status: 'error',
      project: null,
      sourceMap: [],
      diagnostics: [
        {
          line: 1,
          severity: 'error',
          code: 'EMPTY_INPUT',
          message: 'C++ buffer is empty. Add Dear ImGui calls to update the canvas.',
        },
      ],
      byteLength,
      sizeExceeded: false,
    };
  }

  // Step 1: Fast lexer + balanced delimiter + incomplete ImGui:: check
  const lexResult = tokenizeCpp(source);
  const syntaxErrors: LiveCodeDiagnostic[] = [];

  for (const lw of lexResult.warnings) {
    syntaxErrors.push({
      line: lw.line,
      severity: 'error',
      code: 'LEXER_ERROR',
      message: lw.message,
    });
  }

  syntaxErrors.push(...validateLiveSyntax(lexResult.tokens));

  if (syntaxErrors.length > 0) {
    return {
      status: 'error',
      project: null,
      sourceMap: [],
      diagnostics: syntaxErrors,
      byteLength,
      sizeExceeded: false,
    };
  }

  // Step 2: Run deterministic Dear ImGui C++ importer
  const imported = importImGuiCpp(source);
  if (!imported.ok) {
    return {
      status: 'error',
      project: null,
      sourceMap: [],
      diagnostics: [
        {
          line: 1,
          severity: 'error',
          code: imported.error.code,
          message: imported.error.message,
        },
      ],
      byteLength,
      sizeExceeded: imported.error.code === 'SIZE_LIMIT_EXCEEDED',
    };
  }

  const diagnostics: LiveCodeDiagnostic[] = imported.warnings.map((w) => ({
    line: w.line,
    severity: FATAL_IMPORT_WARNING_CODES.has(w.code) ? 'error' : 'warning',
    code: w.code,
    message: w.message,
  }));

  const hasFatalDiagnostics = diagnostics.some((d) => d.severity === 'error');
  if (hasFatalDiagnostics) {
    return {
      status: 'error',
      project: null,
      sourceMap: [],
      diagnostics,
      byteLength,
      sizeExceeded: false,
    };
  }

  // Guard: if non-empty code produced no recognized ImGui windows, widgets, or style changes
  // (e.g. half-typed gibberish outside any Begin/End), do not wipe out the user's canvas.
  const hasRealContent =
    imported.stats.widgetsImported > 0 ||
    imported.stats.styleFieldsImported > 0 ||
    imported.stats.styleColorsImported > 0 ||
    Boolean(imported.styleFound) ||
    !imported.warnings.some((w) => w.code === 'IMPLICIT_WINDOW');

  if (!hasRealContent) {
    return {
      status: 'error',
      project: null,
      sourceMap: [],
      diagnostics: [
        ...diagnostics,
        {
          line: 1,
          severity: 'error',
          code: 'NO_IMGUI_CONTENT',
          message: 'No valid Dear ImGui window or style statements found in C++ draft.',
        },
      ],
      byteLength,
      sizeExceeded: false,
    };
  }

  // Step 3: Reconcile node IDs, selectedId, viewport, project name, and style
  const { project: reconciled, idMap } = reconcileProjectIds(imported.project, currentProject);

  const hasProjectHeaderComment = /\/\/\s*Project\s*:\s*\S/i.test(source);
  const mergedProject: ProjectState = {
    ...reconciled,
    name: hasProjectHeaderComment ? reconciled.name : currentProject.name,
    style: imported.styleFound ? reconciled.style : currentProject.style,
    viewport: {
      ...currentProject.viewport,
      pan: { ...currentProject.viewport.pan },
    },
  };

  const rawSourceMap = createSourceMapFromRecord(imported.nodeLineRanges ?? {});
  const sourceMap = remapSourceMapNodeIds(rawSourceMap, idMap);

  return {
    status: 'ok',
    project: mergedProject,
    sourceMap,
    diagnostics,
    byteLength,
    sizeExceeded: false,
  };
}
