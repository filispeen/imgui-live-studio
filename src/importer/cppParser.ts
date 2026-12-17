import {
  canAcceptChild,
  createStylePreset,
  createWidgetNode,
  createWindowNode,
  DEFAULT_VIEWPORT,
  DEFAULT_WINDOW_FLAGS,
} from '../model/defaults';
import {
  type ImGuiWidgetNode,
  type ImGuiWidgetProps,
  type ImGuiWindowFlags,
  type ImGuiWindowNode,
  type ProjectState,
  type RgbaColor,
  type SceneNode,
  SCHEMA_VERSION,
  type Vec2,
  type WidgetType,
} from '../model/types';
import {
  type CppToken,
  extractCallArgs,
  findMatchingBrace,
  parseBoolExpr,
  parseImVec2Expr,
  parseImVec4Expr,
  parseNumericExpr,
  parseStringExpr,
  splitBraceElements,
  tokenizeCpp,
} from './cppLexer';
import { parseImGuiStyle } from './styleParser';

export const MAX_CPP_IMPORT_BYTES = 512 * 1024; // 512 KB

export type ImportWarningCode =
  | 'IMPLICIT_WINDOW'
  | 'UNBALANCED_CONTAINER'
  | 'UNMATCHED_END'
  | 'UNRECOGNIZED_IMGUI_CALL'
  | 'PRESERVED_CUSTOM_CODE'
  | 'BUTTON_BODY_PRESERVED'
  | 'UNSUPPORTED_STYLE_FIELD'
  | 'UNSUPPORTED_COLOR_SLOT'
  | 'LEXER_WARNING'
  | 'NESTING_ADJUSTED';

export interface ImportWarning {
  line: number;
  code: ImportWarningCode;
  message: string;
}

export interface ImportStats {
  windowsImported: number;
  widgetsImported: number;
  customCodeBlocks: number;
  styleFieldsImported: number;
  styleColorsImported: number;
  warningsCount: number;
  byteLength: number;
}

export interface ImportError {
  code: 'EMPTY_INPUT' | 'SIZE_LIMIT_EXCEEDED';
  message: string;
  actualBytes?: number;
  maxBytes?: number;
}

export type ImportCppResult =
  | {
      ok: true;
      project: ProjectState;
      warnings: ImportWarning[];
      stats: ImportStats;
      nodeLineRanges?: Record<string, { startLine: number; endLine: number }>;
      styleFound?: boolean;
    }
  | {
      ok: false;
      error: ImportError;
      warnings: ImportWarning[];
    };

interface ParsedVarInfo {
  name: string;
  boolVal?: boolean;
  numVal?: number;
  strVal?: string;
  maxLength?: number;
  colorVal?: RgbaColor;
  floatArray?: number[];
  stringArray?: string[];
  textureId?: string;
}

interface ContainerFrame {
  nodeId: string;
  type: SceneNode['type'];
  openLine: number;
  /** Expected ImGui::End* function name (null for CollapsingHeader which has no End call) */
  expectedEndFn: string | null;
  /** True when the End* call is expected inside the `{ ... }` block rather than outside */
  endInsideBlock: boolean;
  /** Whether the expected End* call was seen */
  endSeen: boolean;
  /** True if opened via `if (ImGui::Begin*...) {` */
  blockScoped: boolean;
}

interface PendingModifiers {
  nextWindowPos: Vec2 | null;
  nextWindowSize: Vec2 | null;
  nextWindowStartLine: number | null;
  nextItemFullWidth: boolean;
  disabledDepth: number;
  customCodeLabel: string | null;
}

function computeEndLine(startLine: number, rawSource: string): number {
  let newlines = 0;
  for (let i = 0; i < rawSource.length; i++) {
    if (rawSource[i] === '\n') newlines++;
  }
  return startLine + newlines;
}

function dedentSnippet(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  while (lines.length > 0 && lines[0].trim().length === 0) lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim().length === 0) lines.pop();
  if (lines.length === 0) return '';
  let minIndent = Infinity;
  for (const line of lines) {
    if (line.trim().length === 0) continue;
    const match = line.match(/^(\s*)/);
    const indent = match ? match[1].length : 0;
    if (indent < minIndent) minIndent = indent;
  }
  if (!Number.isFinite(minIndent) || minIndent === 0) {
    return lines.join('\n');
  }
  return lines.map((l) => (l.length >= minIndent ? l.slice(minIndent) : l.trimStart())).join('\n');
}

function nextCodeIdx(tokens: readonly CppToken[], from: number, endLimit: number): number {
  let i = from;
  while (i < endLimit && (tokens[i].kind === 'comment' || tokens[i].kind === 'preprocessor')) {
    i++;
  }
  return i;
}

function findStatementEnd(tokens: readonly CppToken[], from: number, endLimit: number): number {
  let parenDepth = 0;
  let braceDepth = 0;
  for (let i = from; i < endLimit; i++) {
    const tok = tokens[i];
    if (tok.kind !== 'punct') continue;
    if (tok.value === '(') parenDepth++;
    else if (tok.value === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (tok.value === '{') braceDepth++;
    else if (tok.value === '}') {
      if (braceDepth === 0) return i - 1;
      braceDepth--;
      if (braceDepth === 0 && parenDepth === 0) {
        const nextIdx = nextCodeIdx(tokens, i + 1, endLimit);
        if (nextIdx < endLimit && tokens[nextIdx].kind === 'punct' && tokens[nextIdx].value === ';') {
          return nextIdx;
        }
        return i;
      }
    } else if (tok.value === ';' && parenDepth === 0 && braceDepth === 0) {
      return i;
    }
  }
  return endLimit - 1;
}

function extractVarNameFromExpr(exprTokens: readonly CppToken[]): string | null {
  const clean = exprTokens.filter((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');
  if (clean.length === 0) return null;

  let idx = 0;
  if (clean[idx].kind === 'punct' && clean[idx].value === '&') {
    idx++;
  }

  // Handle `state.foo`, `state->foo`, `foo`, `state.foo.data()`, `foo.data()`, `foo.c_str()`
  const idents: string[] = [];
  for (let i = idx; i < clean.length; i++) {
    const t = clean[i];
    if (t.kind === 'ident') {
      if (t.value === 'data' || t.value === 'c_str' || t.value === 'size') {
        break;
      }
      idents.push(t.value);
    } else if (t.kind === 'punct' && (t.value === '.' || t.value === '->')) {
      continue;
    } else if (t.kind === 'punct' && (t.value === '(' || t.value === '[')) {
      break;
    } else {
      break;
    }
  }

  if (idents.length === 0) return null;
  return idents[idents.length - 1];
}

function parseFlagsSet(exprTokens: readonly CppToken[]): Set<string> {
  const flags = new Set<string>();
  for (const t of exprTokens) {
    if (t.kind === 'ident') {
      flags.add(t.value);
    }
  }
  return flags;
}

function parseWindowFlagsExpr(exprTokens: readonly CppToken[]): ImGuiWindowFlags {
  const flags = parseFlagsSet(exprTokens);
  return {
    noTitleBar: flags.has('ImGuiWindowFlags_NoTitleBar'),
    noResize: flags.has('ImGuiWindowFlags_NoResize'),
    noMove: flags.has('ImGuiWindowFlags_NoMove'),
    noCollapse: flags.has('ImGuiWindowFlags_NoCollapse'),
    noBackground: flags.has('ImGuiWindowFlags_NoBackground'),
    menuBar: flags.has('ImGuiWindowFlags_MenuBar'),
  };
}

/**
 * Attempts to parse a C++ variable declaration statement `[static] [const] <type> name[...] = <init>;`
 * Returns `true` if recognized as a declaration (and stores its initial value into `vars`).
 */
function tryParseVarDeclaration(
  tokens: readonly CppToken[],
  startIdx: number,
  endIdx: number,
  vars: Map<string, ParsedVarInfo>,
): boolean {
  const slice = tokens.slice(startIdx, endIdx + 1);
  const code = slice.filter((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');
  if (code.length < 2) return false;

  // Must end with ';' or be inside struct without trailing ';' handled cleanly
  const last = code[code.length - 1];
  const stmt = last.kind === 'punct' && last.value === ';' ? code.slice(0, -1) : code;
  if (stmt.length < 2) return false;

  // Check trailing comment on same line (e.g. `ImTextureID preview_tex = {}; // textureId: preview_tex`)
  let trailingTextureId: string | undefined;
  const endLine = tokens[endIdx]?.line ?? -1;
  for (let k = endIdx + 1; k < tokens.length && tokens[k].line === endLine; k++) {
    if (tokens[k].kind === 'comment') {
      const m = tokens[k].value.match(/^textureId\s*:\s*(.+)$/i);
      if (m) {
        trailingTextureId = m[1].trim();
      }
    }
  }
  // Also check comment inside slice
  for (const t of slice) {
    if (t.kind === 'comment') {
      const m = t.value.match(/^textureId\s*:\s*(.+)$/i);
      if (m) {
        trailingTextureId = m[1].trim();
      }
    }
  }

  let idx = 0;
  // Consume qualifiers: static, const, constexpr, inline, mutable, unsigned, signed
  while (
    idx < stmt.length &&
    stmt[idx].kind === 'ident' &&
    ['static', 'const', 'constexpr', 'inline', 'mutable', 'unsigned', 'signed'].includes(
      stmt[idx].value,
    )
  ) {
    idx++;
  }
  if (idx >= stmt.length) return false;

  const typeTok = stmt[idx];
  if (typeTok.kind !== 'ident') return false;

  // Recognized variable types
  let baseType = '';
  if (
    typeTok.value === 'bool' ||
    typeTok.value === 'int' ||
    typeTok.value === 'float' ||
    typeTok.value === 'double' ||
    typeTok.value === 'char' ||
    typeTok.value === 'ImTextureID' ||
    typeTok.value === 'ImVec4' ||
    typeTok.value === 'ImVec2'
  ) {
    baseType = typeTok.value;
    idx++;
  } else if (
    typeTok.value === 'std' &&
    stmt[idx + 1]?.value === '::' &&
    stmt[idx + 2]?.kind === 'ident'
  ) {
    const stdType = stmt[idx + 2].value;
    if (stdType === 'array' || stdType === 'vector' || stdType === 'string') {
      baseType = `std::${stdType}`;
      idx += 3;
      // Skip template args `<...>`
      if (stmt[idx]?.kind === 'punct' && stmt[idx].value === '<') {
        let angle = 0;
        while (idx < stmt.length) {
          if (stmt[idx].kind === 'punct' && stmt[idx].value === '<') angle++;
          else if (stmt[idx].kind === 'punct' && stmt[idx].value === '>') {
            angle--;
            if (angle === 0) {
              idx++;
              break;
            }
          }
          idx++;
        }
      }
    } else {
      return false;
    }
  } else {
    return false;
  }

  // Skip pointer/const qualifiers (`const char*`, `char * const`)
  let isPointer = false;
  while (
    idx < stmt.length &&
    ((stmt[idx].kind === 'punct' && (stmt[idx].value === '*' || stmt[idx].value === '&')) ||
      (stmt[idx].kind === 'ident' && stmt[idx].value === 'const'))
  ) {
    if (stmt[idx].value === '*') isPointer = true;
    idx++;
  }

  const nameTok = stmt[idx];
  if (!nameTok || nameTok.kind !== 'ident') return false;
  const varName = nameTok.value;
  idx++;

  // Optional array brackets `[N]` or `[]`
  let isArray = false;
  let arrayLen: number | null = null;
  if (stmt[idx]?.kind === 'punct' && stmt[idx].value === '[') {
    isArray = true;
    idx++;
    const sizeTokens: CppToken[] = [];
    while (idx < stmt.length && !(stmt[idx].kind === 'punct' && stmt[idx].value === ']')) {
      sizeTokens.push(stmt[idx]);
      idx++;
    }
    if (stmt[idx]?.value === ']') idx++;
    if (sizeTokens.length > 0) {
      arrayLen = parseNumericExpr(sizeTokens);
    }
  }

  // Must either end here (uninitialized declaration like `int x;`) or have `=` or `{`
  if (idx < stmt.length) {
    const nextTok = stmt[idx];
    if (nextTok.kind !== 'punct' || (nextTok.value !== '=' && nextTok.value !== '{')) {
      return false;
    }
  }

  const info: ParsedVarInfo = vars.get(varName) ?? { name: varName };
  if (trailingTextureId) {
    info.textureId = trailingTextureId;
  }

  let rhs: CppToken[] = [];
  if (idx < stmt.length) {
    if (stmt[idx].value === '=') {
      rhs = stmt.slice(idx + 1);
    } else if (stmt[idx].value === '{') {
      rhs = stmt.slice(idx);
    }
  }

  if (baseType === 'bool') {
    const b = parseBoolExpr(rhs);
    if (b !== null) info.boolVal = b;
  } else if ((baseType === 'int' || baseType === 'float' || baseType === 'double') && !isArray) {
    const n = parseNumericExpr(rhs);
    if (n !== null) info.numVal = n;
  } else if (baseType === 'char' && !isPointer && isArray) {
    const str = parseStringExpr(rhs);
    if (str !== null) info.strVal = str;
    if (arrayLen !== null && arrayLen > 0) info.maxLength = Math.round(arrayLen);
  } else if (baseType === 'std::string' || (baseType === 'char' && isPointer && !isArray)) {
    const str = parseStringExpr(rhs);
    if (str !== null) info.strVal = str;
  } else if (baseType === 'char' && isPointer && isArray) {
    // static const char* items[] = { "A", "B", ... };
    if (rhs[0]?.kind === 'punct' && rhs[0].value === '{') {
      const elems = splitBraceElements(rhs, 0);
      if (elems) {
        const strs: string[] = [];
        for (const el of elems) {
          const s = parseStringExpr(el);
          if (s !== null) strs.push(s);
        }
        if (strs.length > 0) info.stringArray = strs;
      }
    }
  } else if (
    ((baseType === 'float' || baseType === 'double') && isArray) ||
    baseType === 'std::array' ||
    baseType === 'std::vector'
  ) {
    const braceStart = rhs.findIndex((t) => t.kind === 'punct' && t.value === '{');
    if (braceStart >= 0) {
      const elems = splitBraceElements(rhs, braceStart);
      if (elems) {
        const nums: number[] = [];
        for (const el of elems) {
          const n = parseNumericExpr(el);
          if (n !== null) nums.push(n);
        }
        if (nums.length > 0) {
          info.floatArray = nums;
          if (nums.length === 4 || (nums.length === 3 && arrayLen === 3)) {
            info.colorVal = {
              r: Math.min(1, Math.max(0, nums[0])),
              g: Math.min(1, Math.max(0, nums[1])),
              b: Math.min(1, Math.max(0, nums[2])),
              a: nums.length >= 4 ? Math.min(1, Math.max(0, nums[3])) : 1,
            };
          }
        }
      }
    }
  } else if (baseType === 'ImVec4') {
    const c = parseImVec4Expr(rhs);
    if (c) info.colorVal = c;
  } else if (baseType === 'ImTextureID') {
    if (!info.textureId) {
      info.textureId = varName;
    }
  }

  vars.set(varName, info);
  return true;
}

/**
 * Parses `struct AppState { ... };` (or any struct/class holding state fields)
 * and returns token index ranges to skip in the UI pass.
 */
function parseStructDefinitions(
  tokens: readonly CppToken[],
  vars: Map<string, ParsedVarInfo>,
): Array<{ startIdx: number; endIdx: number }> {
  const skipped: Array<{ startIdx: number; endIdx: number }> = [];
  let i = 0;

  while (i < tokens.length) {
    const tok = tokens[i];
    if (tok.kind === 'ident' && (tok.value === 'struct' || tok.value === 'class')) {
      const nameIdx = nextCodeIdx(tokens, i + 1, tokens.length);
      const braceIdx = nextCodeIdx(tokens, nameIdx + 1, tokens.length);
      if (tokens[braceIdx]?.kind === 'punct' && tokens[braceIdx].value === '{') {
        const { closeBraceIndex } = findMatchingBrace(tokens, braceIdx);
        // Parse member declarations inside struct body
        let m = braceIdx + 1;
        while (m < closeBraceIndex) {
          if (tokens[m].kind === 'comment' || tokens[m].kind === 'preprocessor') {
            m++;
            continue;
          }
          // Skip `public:` / `private:` labels
          if (
            tokens[m].kind === 'ident' &&
            (tokens[m].value === 'public' ||
              tokens[m].value === 'private' ||
              tokens[m].value === 'protected') &&
            tokens[m + 1]?.value === ':'
          ) {
            m += 2;
            continue;
          }
          const stmtEnd = findStatementEnd(tokens, m, closeBraceIndex);
          tryParseVarDeclaration(tokens, m, stmtEnd, vars);
          m = stmtEnd + 1;
        }
        let endIdx = closeBraceIndex;
        const afterClose = nextCodeIdx(tokens, closeBraceIndex + 1, tokens.length);
        if (tokens[afterClose]?.kind === 'punct' && tokens[afterClose].value === ';') {
          endIdx = afterClose;
        }
        skipped.push({ startIdx: i, endIdx });
        i = endIdx + 1;
        continue;
      }
    }
    i++;
  }

  return skipped;
}

/**
 * Checks if `tokens[startIdx..]` starts a C++ function definition (e.g. `inline void RenderUI(AppState& state) {`).
 * Returns the opening brace index and closing brace index if so.
 */
function matchFunctionDefinition(
  tokens: readonly CppToken[],
  startIdx: number,
  endLimit: number,
): { name: string; openBraceIdx: number; closeBraceIdx: number; closed: boolean } | null {
  const first = tokens[startIdx];
  if (!first || first.kind !== 'ident') return null;

  // Exclude control-flow statements (`if`, `for`, `while`, `switch`, `else`, `catch`)
  if (
    ['if', 'else', 'for', 'while', 'switch', 'do', 'return', 'case', 'default', 'try', 'catch', 'namespace'].includes(
      first.value,
    )
  ) {
    return null;
  }

  // Exclude `ImGui::...` calls
  if (first.value === 'ImGui' && tokens[startIdx + 1]?.value === '::') {
    return null;
  }

  // Scan up to 24 code tokens to find `<ident> ( ... ) [const] [noexcept] {`
  let i = startIdx;
  let lastIdent = first.value;
  let steps = 0;

  while (i < endLimit && steps < 24) {
    const t = tokens[i];
    if (t.kind === 'comment' || t.kind === 'preprocessor') {
      i++;
      continue;
    }
    steps++;

    if (t.kind === 'punct' && (t.value === ';' || t.value === '=' || t.value === '{' || t.value === '}')) {
      return null;
    }

    if (t.kind === 'punct' && t.value === '(') {
      // If `(` is directly after `first`, this is a function call, not a definition (no return type)
      if (steps <= 2) return null;
      const { closeParenIndex, closed } = extractCallArgs(tokens, i);
      if (!closed) return null;

      let after = nextCodeIdx(tokens, closeParenIndex + 1, endLimit);
      while (
        after < endLimit &&
        tokens[after].kind === 'ident' &&
        ['const', 'noexcept', 'override', 'final'].includes(tokens[after].value)
      ) {
        after = nextCodeIdx(tokens, after + 1, endLimit);
      }

      if (tokens[after]?.kind === 'punct' && tokens[after].value === '{') {
        const braceRes = findMatchingBrace(tokens, after);
        return {
          name: lastIdent,
          openBraceIdx: after,
          closeBraceIdx: braceRes.closeBraceIndex,
          closed: braceRes.closed,
        };
      }
      return null;
    }

    if (t.kind === 'ident') {
      lastIdent = t.value;
    }
    i++;
  }

  return null;
}

function isTokenIndexInRanges(
  idx: number,
  ranges: ReadonlyArray<{ startIdx: number; endIdx: number }>,
): boolean {
  for (const r of ranges) {
    if (idx >= r.startIdx && idx <= r.endIdx) return true;
  }
  return false;
}

/**
 * Deterministic Dear ImGui C++17 importer (`C++ -> ProjectState`).
 * Never uses `eval` or network calls, enforces the 512 KB size limit, never throws on
 * malformed/incomplete C++, and preserves unrecognized code inside `CustomCode` + line-numbered `warnings`.
 */
export function importImGuiCpp(source: string): ImportCppResult {
  const warnings: ImportWarning[] = [];

  if (typeof source !== 'string' || source.trim().length === 0) {
    return {
      ok: false,
      error: {
        code: 'EMPTY_INPUT',
        message: 'Input C++ source is empty. Paste or upload Dear ImGui C++ code to import.',
      },
      warnings,
    };
  }

  const byteLength = new TextEncoder().encode(source).length;
  if (byteLength > MAX_CPP_IMPORT_BYTES) {
    return {
      ok: false,
      error: {
        code: 'SIZE_LIMIT_EXCEEDED',
        message: `C++ input exceeds the 512 KB limit (${(byteLength / 1024).toFixed(1)} KB provided).`,
        actualBytes: byteLength,
        maxBytes: MAX_CPP_IMPORT_BYTES,
      },
      warnings,
    };
  }

  // 1. Lex C++ source
  const lexResult = tokenizeCpp(source);
  const tokens = lexResult.tokens;
  for (const lw of lexResult.warnings) {
    warnings.push({
      line: lw.line,
      code: 'LEXER_WARNING',
      message: lw.message,
    });
  }

  // 2. Extract optional project name from `// Project: ...` header comment
  let projectName = 'Imported C++ Project';
  for (const tok of tokens) {
    if (tok.kind === 'comment') {
      const m = tok.value.match(/^Project\s*:\s*(.+)$/i);
      if (m && m[1].trim().length > 0) {
        projectName = m[1].trim();
        break;
      }
    }
  }

  // 3. Parse style settings (`StyleColors*`, `style.<Field>`, `style.Colors[ImGuiCol_*]`)
  const styleResult = parseImGuiStyle(tokens);
  for (const sw of styleResult.warnings) {
    warnings.push({
      line: sw.line,
      code: sw.code,
      message: sw.message,
    });
  }

  // 4. Parse struct definitions (`struct AppState { ... };`)
  const vars = new Map<string, ParsedVarInfo>();
  const structRanges = parseStructDefinitions(tokens, vars);
  const skipRanges = [...structRanges, ...styleResult.consumedTokenRanges];

  // 5. Scene building state
  const nodes: Record<string, SceneNode> = {};
  const rootWindowIds: string[] = [];
  const containerStack: ContainerFrame[] = [];
  const popupOpenVarByLabel = new Map<string, string>();
  const nodeLineRanges: Record<string, { startLine: number; endLine: number }> = {};

  const recordNodeRange = (nodeId: string, startLine: number, endLine: number): void => {
    const safeStart = Math.max(1, startLine);
    const safeEnd = Math.max(safeStart, endLine);
    const existing = nodeLineRanges[nodeId];
    if (existing) {
      nodeLineRanges[nodeId] = {
        startLine: Math.min(existing.startLine, safeStart),
        endLine: Math.max(existing.endLine, safeEnd),
      };
    } else {
      nodeLineRanges[nodeId] = { startLine: safeStart, endLine: safeEnd };
    }
  };

  let idSeq = 1;
  const nextId = (prefix: string): string => `imp_${prefix}_${idSeq++}`;

  let implicitWindowId: string | null = null;
  let windowsImported = 0;
  let widgetsImported = 0;
  let customCodeBlocks = 0;

  const pending: PendingModifiers = {
    nextWindowPos: null,
    nextWindowSize: null,
    nextWindowStartLine: null,
    nextItemFullWidth: false,
    disabledDepth: 0,
    customCodeLabel: null,
  };

  /**
   * Tracks a Window or Child whose `if (ImGui::Begin*()) { ... }` block just exited
   * and is expecting its trailing `ImGui::End()` / `ImGui::EndChild()` statement.
   */
  let awaitingOuterEnd: {
    nodeId: string;
    endFn: 'End' | 'EndChild';
    openLine: number;
    label: string;
  } | null = null;

  const flushAwaitingOuterEnd = (): void => {
    if (!awaitingOuterEnd) return;
    warnings.push({
      line: awaitingOuterEnd.openLine,
      code: 'UNBALANCED_CONTAINER',
      message: `Missing ImGui::${awaitingOuterEnd.endFn}() for "${awaitingOuterEnd.label}" opened at line ${awaitingOuterEnd.openLine}; closed automatically.`,
    });
    awaitingOuterEnd = null;
  };

  const ensureCurrentContainer = (line: number): SceneNode => {
    if (containerStack.length > 0) {
      return nodes[containerStack[containerStack.length - 1].nodeId];
    }
    if (implicitWindowId && nodes[implicitWindowId]) {
      recordNodeRange(implicitWindowId, line, line);
      return nodes[implicitWindowId];
    }
    const winId = nextId('win');
    const win = createWindowNode({
      id: winId,
      label: 'Imported Window',
      pos: { x: 40, y: 40 },
      size: { x: 420, y: 360 },
    });
    nodes[winId] = win;
    rootWindowIds.push(winId);
    implicitWindowId = winId;
    windowsImported++;
    recordNodeRange(winId, line, line);
    warnings.push({
      line,
      code: 'IMPLICIT_WINDOW',
      message: `ImGui calls found outside ImGui::Begin() at line ${line}; wrapped in "Imported Window".`,
    });
    return win;
  };

  const addCustomCodeNode = (
    rawCode: string,
    label: string,
    line: number,
    warningCode: ImportWarningCode | null,
    warningMsg?: string,
  ): void => {
    const cleaned = dedentSnippet(rawCode);
    if (cleaned.length === 0) return;

    const endLine = computeEndLine(line, rawCode);
    const parent = ensureCurrentContainer(line);
    const id = nextId('code');
    const node = createWidgetNode('CustomCode', parent.id, {
      id,
      label,
      props: {
        code: cleaned,
        ...(pending.disabledDepth > 0 ? { disabled: true } : {}),
      },
    });
    nodes[id] = node;
    parent.children.push(id);
    widgetsImported++;
    customCodeBlocks++;
    recordNodeRange(id, line, endLine);
    if (parent.id === implicitWindowId) {
      recordNodeRange(parent.id, line, endLine);
    }

    if (warningCode && warningMsg) {
      warnings.push({
        line,
        code: warningCode,
        message: warningMsg,
      });
    }
  };

  const attachWidget = (
    type: WidgetType,
    label: string,
    props: Partial<ImGuiWidgetProps>,
    line: number,
    rawSource: string,
    cppVarName?: string,
  ): ImGuiWidgetNode | null => {
    const endLine = computeEndLine(line, rawSource);

    // PopupModal can live at root level when no Window is open
    if (type === 'PopupModal' && containerStack.length === 0) {
      const id = nextId('popup');
      const finalProps: Partial<ImGuiWidgetProps> = {
        ...props,
        ...(pending.disabledDepth > 0 ? { disabled: true } : {}),
      };
      const modal = createWidgetNode('PopupModal', '', {
        id,
        label,
        props: finalProps,
        cppVarName,
      });
      nodes[id] = modal;
      rootWindowIds.push(id);
      widgetsImported++;
      recordNodeRange(id, line, endLine);
      return modal;
    }

    let parent = ensureCurrentContainer(line);

    // Handle nesting adjustments gracefully so output ProjectState is always valid
    if (!canAcceptChild(parent.type, type)) {
      // MenuItem directly inside MenuBar -> auto-create implicit Menu
      if (type === 'MenuItem' && parent.type === 'MenuBar') {
        const menuId = nextId('menu');
        const autoMenu = createWidgetNode('Menu', parent.id, {
          id: menuId,
          label: 'Menu',
        });
        nodes[menuId] = autoMenu;
        parent.children.push(menuId);
        widgetsImported++;
        recordNodeRange(menuId, line, endLine);
        warnings.push({
          line,
          code: 'NESTING_ADJUSTED',
          message: `MenuItem "${label}" at line ${line} was placed inside MenuBar without BeginMenu(); wrapped in an implicit "Menu".`,
        });
        parent = autoMenu;
      } else {
        // Walk up container stack to see if an ancestor can accept it (e.g. PopupModal inside CollapsingHeader -> lift to Window)
        let compatibleAncestor: SceneNode | null = null;
        for (let k = containerStack.length - 1; k >= 0; k--) {
          const cand = nodes[containerStack[k].nodeId];
          if (cand && canAcceptChild(cand.type, type)) {
            compatibleAncestor = cand;
            break;
          }
        }
        if (compatibleAncestor && (type === 'PopupModal' || type === 'MenuBar')) {
          warnings.push({
            line,
            code: 'NESTING_ADJUSTED',
            message: `${type} "${label}" at line ${line} is not valid directly inside ${parent.type}; attached to enclosing ${compatibleAncestor.type}.`,
          });
          parent = compatibleAncestor;
        } else {
          // Preserve verbatim as CustomCode so zero code is lost and tree stays schema-valid
          addCustomCodeNode(
            rawSource,
            `${type} (adjusted)`,
            line,
            'NESTING_ADJUSTED',
            `${type} "${label}" at line ${line} cannot be nested inside ${parent.type}; preserved in CustomCode.`,
          );
          return null;
        }
      }
    }

    const id = nextId(type.toLowerCase());
    const finalProps: Partial<ImGuiWidgetProps> = {
      ...props,
      ...(pending.disabledDepth > 0 ? { disabled: true } : {}),
      ...(pending.nextItemFullWidth && type !== 'Button' ? { fullWidth: true } : {}),
    };
    pending.nextItemFullWidth = false;

    const widget = createWidgetNode(type, parent.id, {
      id,
      label,
      props: finalProps,
      cppVarName,
    });
    nodes[id] = widget;
    parent.children.push(id);
    widgetsImported++;
    recordNodeRange(id, line, endLine);
    if (parent.id === implicitWindowId) {
      recordNodeRange(parent.id, line, endLine);
    }
    return widget;
  };

  const popContainerByEndFn = (endFn: string, line: number): boolean => {
    // First check if it satisfies an awaiting outer `End()` / `EndChild()`
    if (awaitingOuterEnd && awaitingOuterEnd.endFn === endFn) {
      recordNodeRange(awaitingOuterEnd.nodeId, awaitingOuterEnd.openLine, line);
      awaitingOuterEnd = null;
      return true;
    }

    // Look for matching open container from top of stack
    for (let k = containerStack.length - 1; k >= 0; k--) {
      const frame = containerStack[k];
      if (frame.expectedEndFn === endFn) {
        // Any inner unclosed containers above `k` get auto-closed with warnings
        while (containerStack.length - 1 > k) {
          const unclosed = containerStack.pop()!;
          if (unclosed.expectedEndFn && !unclosed.endSeen) {
            warnings.push({
              line: unclosed.openLine,
              code: 'UNBALANCED_CONTAINER',
              message: `Unclosed ${unclosed.type} opened at line ${unclosed.openLine} before ImGui::${endFn}() at line ${line}; closed automatically.`,
            });
          }
        }
        frame.endSeen = true;
        recordNodeRange(frame.nodeId, frame.openLine, line);
        if (!frame.blockScoped) {
          containerStack.pop();
        }
        return true;
      }
    }

    warnings.push({
      line,
      code: 'UNMATCHED_END',
      message: `Unmatched ImGui::${endFn}() at line ${line} with no corresponding open container.`,
    });
    return false;
  };

  /**
   * Extracts text argument from Dear ImGui text functions:
   * - `ImGui::TextUnformatted("abc")` -> `"abc"`
   * - `ImGui::Text("%s", "abc")` -> `"abc"`
   * - `ImGui::Text("Hello world")` -> `"Hello world"`
   * Returns `{ text, hasDynamicFormatArgs }`.
   */
  const parseImGuiTextArgs = (
    args: CppToken[][],
    startArgIdx: number,
  ): { text: string; hasDynamicFormatArgs: boolean } | null => {
    if (args.length <= startArgIdx) return null;
    const fmt = parseStringExpr(args[startArgIdx]);
    if (fmt === null) return null;

    if (fmt === '%s' && args.length === startArgIdx + 2) {
      const second = parseStringExpr(args[startArgIdx + 1]);
      if (second !== null) {
        return { text: second, hasDynamicFormatArgs: false };
      }
    }

    return {
      text: fmt,
      hasDynamicFormatArgs: args.length > startArgIdx + 1,
    };
  };

  /**
   * Handles a recognized `ImGui::<fnName>(args)` call (either standalone or as an `if (...)` condition).
   * Returns `true` if handled as a known Dear ImGui call, or `false` if unrecognized.
   */
  const handleImGuiCall = (
    fnName: string,
    args: CppToken[][],
    line: number,
    rawSource: string,
    ifBodyRange: { openBraceIdx: number; closeBraceIdx: number; closed: boolean } | null,
  ): boolean => {
    // 1. Modifier / Layout prefix calls
    if (fnName === 'SetNextWindowPos') {
      const vec = args[0] ? parseImVec2Expr(args[0]) : null;
      if (vec) {
        pending.nextWindowPos = vec;
        if (pending.nextWindowStartLine === null) {
          pending.nextWindowStartLine = line;
        }
      }
      return true;
    }

    if (fnName === 'SetNextWindowSize') {
      const vec = args[0] ? parseImVec2Expr(args[0]) : null;
      if (vec) {
        pending.nextWindowSize = vec;
        if (pending.nextWindowStartLine === null) {
          pending.nextWindowStartLine = line;
        }
      }
      return true;
    }

    if (fnName === 'SetNextItemWidth' || fnName === 'PushItemWidth') {
      const w = args[0] ? parseNumericExpr(args[0]) : null;
      if (w !== null && w < 0) {
        pending.nextItemFullWidth = true;
      }
      return true;
    }

    if (fnName === 'PopItemWidth') {
      return true;
    }

    if (fnName === 'BeginDisabled') {
      const disabledFlag = args[0] ? parseBoolExpr(args[0]) : true;
      if (disabledFlag !== false) {
        pending.disabledDepth++;
      }
      return true;
    }

    if (fnName === 'EndDisabled') {
      pending.disabledDepth = Math.max(0, pending.disabledDepth - 1);
      return true;
    }

    // 2. End* calls
    if (
      fnName === 'End' ||
      fnName === 'EndChild' ||
      fnName === 'EndGroup' ||
      fnName === 'EndTabBar' ||
      fnName === 'EndTabItem' ||
      fnName === 'EndTable' ||
      fnName === 'EndMenuBar' ||
      fnName === 'EndMainMenuBar' ||
      fnName === 'EndMenu' ||
      fnName === 'EndPopup' ||
      fnName === 'TreePop'
    ) {
      const normalizedEnd = fnName === 'EndMainMenuBar' ? 'EndMenuBar' : fnName;
      popContainerByEndFn(normalizedEnd, line);
      return true;
    }

    // Any new call other than `End`/`EndChild` means a previously exited `if (Begin*)` lacked its outer End
    flushAwaitingOuterEnd();

    // 3. Table metadata helpers (consumed cleanly inside Table)
    if (
      fnName === 'TableSetupColumn' ||
      fnName === 'TableHeadersRow' ||
      fnName === 'TableNextRow' ||
      fnName === 'TableSetColumnIndex' ||
      fnName === 'TableNextColumn'
    ) {
      const topFrame = containerStack[containerStack.length - 1];
      const topNode = topFrame ? nodes[topFrame.nodeId] : null;
      if (topNode && topNode.type === 'Table') {
        if (fnName === 'TableSetupColumn') {
          const colName = args[0] ? parseStringExpr(args[0]) : null;
          if (colName !== null) {
            const existing = topNode.props.columns ?? [];
            topNode.props.columns = [...existing, colName];
          }
        }
        return true;
      }
      // Outside a table, treat as unrecognized so nothing is lost
      return false;
    }

    // 4. OpenPopup standalone (when not inside a recognized guard)
    if (fnName === 'OpenPopup') {
      const popupName = args[0] ? parseStringExpr(args[0]) : null;
      if (popupName) {
        // Standalone OpenPopup outside our generated guard — preserve in CustomCode if inside a container
        return false;
      }
      return false;
    }

    // 5. Window: ImGui::Begin(label, p_open?, flags?)
    if (fnName === 'Begin') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Imported Window';
      const flags = args[2] ? parseWindowFlagsExpr(args[2]) : { ...DEFAULT_WINDOW_FLAGS };
      const pos = pending.nextWindowPos ?? { x: 32 + windowsImported * 36, y: 28 + windowsImported * 28 };
      const size = pending.nextWindowSize ?? { x: 380, y: 340 };
      const winStartLine = pending.nextWindowStartLine ?? line;
      pending.nextWindowPos = null;
      pending.nextWindowSize = null;
      pending.nextWindowStartLine = null;

      const winId = nextId('win');
      const win = createWindowNode({
        id: winId,
        label,
        pos,
        size,
        flags,
      });
      nodes[winId] = win;
      rootWindowIds.push(winId);
      windowsImported++;
      const winEndLine = ifBodyRange
        ? tokens[Math.min(ifBodyRange.closeBraceIdx, tokens.length - 1)].line
        : computeEndLine(line, rawSource);
      recordNodeRange(winId, winStartLine, winEndLine);

      const frame: ContainerFrame = {
        nodeId: winId,
        type: 'Window',
        openLine: winStartLine,
        expectedEndFn: 'End',
        endInsideBlock: false,
        endSeen: false,
        blockScoped: Boolean(ifBodyRange),
      };
      containerStack.push(frame);

      if (ifBodyRange) {
        parseBlockStatements(ifBodyRange.openBraceIdx + 1, ifBodyRange.closeBraceIdx);
        // Pop window frame from active children stack; expect `ImGui::End();` right after `}`
        const popped = containerStack.pop();
        if (!ifBodyRange.closed) {
          warnings.push({
            line,
            code: 'UNBALANCED_CONTAINER',
            message: `Unclosed block for Window "${label}" opened at line ${line}; closed automatically.`,
          });
        } else if (popped && !popped.endSeen) {
          awaitingOuterEnd = { nodeId: winId, endFn: 'End', openLine: winStartLine, label };
        }
      }
      return true;
    }

    // 6. Containers
    if (fnName === 'CollapsingHeader') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Section';
      const flagArg = args.length >= 3 ? args[2] : args[1];
      const flagSet = flagArg ? parseFlagsSet(flagArg) : new Set<string>();
      const defaultOpen = flagSet.has('ImGuiTreeNodeFlags_DefaultOpen');

      const node = attachWidget('CollapsingHeader', label, { defaultOpen }, line, rawSource);
      if (node && ifBodyRange) {
        containerStack.push({
          nodeId: node.id,
          type: 'CollapsingHeader',
          openLine: line,
          expectedEndFn: null,
          endInsideBlock: false,
          endSeen: true,
          blockScoped: true,
        });
        parseBlockStatements(ifBodyRange.openBraceIdx + 1, ifBodyRange.closeBraceIdx);
        containerStack.pop();
        if (!ifBodyRange.closed) {
          warnings.push({
            line,
            code: 'UNBALANCED_CONTAINER',
            message: `Unclosed block for CollapsingHeader "${label}" opened at line ${line}; closed automatically.`,
          });
        }
      }
      return true;
    }

    if (fnName === 'TreeNode' || fnName === 'TreeNodeEx') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Tree Node';
      const flagSet = fnName === 'TreeNodeEx' && args[1] ? parseFlagsSet(args[1]) : new Set<string>();
      const defaultOpen = flagSet.has('ImGuiTreeNodeFlags_DefaultOpen');

      const node = attachWidget('TreeNode', label, { defaultOpen }, line, rawSource);
      if (node) {
        const frame: ContainerFrame = {
          nodeId: node.id,
          type: 'TreeNode',
          openLine: line,
          expectedEndFn: 'TreePop',
          endInsideBlock: true,
          endSeen: false,
          blockScoped: Boolean(ifBodyRange),
        };
        containerStack.push(frame);
        if (ifBodyRange) {
          parseBlockStatements(ifBodyRange.openBraceIdx + 1, ifBodyRange.closeBraceIdx);
          const popped = containerStack.pop();
          if (!ifBodyRange.closed || (popped && !popped.endSeen)) {
            warnings.push({
              line,
              code: 'UNBALANCED_CONTAINER',
              message: `Missing ImGui::TreePop() for TreeNode "${label}" opened at line ${line}; closed automatically.`,
            });
          }
        }
      }
      return true;
    }

    if (fnName === 'BeginChild') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'ChildRegion';
      const size = (args[1] ? parseImVec2Expr(args[1]) : null) ?? { x: 0, y: 120 };
      let border = true;
      if (args[2]) {
        const boolBorder = parseBoolExpr(args[2]);
        if (boolBorder !== null) {
          border = boolBorder;
        } else {
          const flags = parseFlagsSet(args[2]);
          if (flags.has('ImGuiChildFlags_None') && !flags.has('ImGuiChildFlags_Border') && !flags.has('ImGuiChildFlags_Borders')) {
            border = false;
          } else if (flags.has('ImGuiChildFlags_Border') || flags.has('ImGuiChildFlags_Borders')) {
            border = true;
          }
        }
      }

      const node = attachWidget('Child', label, { size, border }, line, rawSource);
      if (node) {
        const frame: ContainerFrame = {
          nodeId: node.id,
          type: 'Child',
          openLine: line,
          expectedEndFn: 'EndChild',
          endInsideBlock: false,
          endSeen: false,
          blockScoped: Boolean(ifBodyRange),
        };
        containerStack.push(frame);
        if (ifBodyRange) {
          parseBlockStatements(ifBodyRange.openBraceIdx + 1, ifBodyRange.closeBraceIdx);
          const popped = containerStack.pop();
          if (!ifBodyRange.closed) {
            warnings.push({
              line,
              code: 'UNBALANCED_CONTAINER',
              message: `Unclosed block for Child "${label}" opened at line ${line}; closed automatically.`,
            });
          } else if (popped && !popped.endSeen) {
            awaitingOuterEnd = { nodeId: node.id, endFn: 'EndChild', openLine: line, label };
          }
        }
      }
      return true;
    }

    if (fnName === 'BeginGroup') {
      const node = attachWidget('Group', 'Group', {}, line, rawSource);
      if (node) {
        containerStack.push({
          nodeId: node.id,
          type: 'Group',
          openLine: line,
          expectedEndFn: 'EndGroup',
          endInsideBlock: false,
          endSeen: false,
          blockScoped: false,
        });
      }
      return true;
    }

    if (fnName === 'BeginTabBar') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Tabs';
      const node = attachWidget('TabBar', label, {}, line, rawSource);
      if (node) {
        const frame: ContainerFrame = {
          nodeId: node.id,
          type: 'TabBar',
          openLine: line,
          expectedEndFn: 'EndTabBar',
          endInsideBlock: true,
          endSeen: false,
          blockScoped: Boolean(ifBodyRange),
        };
        containerStack.push(frame);
        if (ifBodyRange) {
          parseBlockStatements(ifBodyRange.openBraceIdx + 1, ifBodyRange.closeBraceIdx);
          const popped = containerStack.pop();
          if (!ifBodyRange.closed || (popped && !popped.endSeen)) {
            warnings.push({
              line,
              code: 'UNBALANCED_CONTAINER',
              message: `Missing ImGui::EndTabBar() for TabBar "${label}" opened at line ${line}; closed automatically.`,
            });
          }
        }
      }
      return true;
    }

    if (fnName === 'BeginTabItem') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Tab';
      const node = attachWidget('TabItem', label, {}, line, rawSource);
      if (node) {
        const frame: ContainerFrame = {
          nodeId: node.id,
          type: 'TabItem',
          openLine: line,
          expectedEndFn: 'EndTabItem',
          endInsideBlock: true,
          endSeen: false,
          blockScoped: Boolean(ifBodyRange),
        };
        containerStack.push(frame);
        if (ifBodyRange) {
          parseBlockStatements(ifBodyRange.openBraceIdx + 1, ifBodyRange.closeBraceIdx);
          const popped = containerStack.pop();
          if (!ifBodyRange.closed || (popped && !popped.endSeen)) {
            warnings.push({
              line,
              code: 'UNBALANCED_CONTAINER',
              message: `Missing ImGui::EndTabItem() for TabItem "${label}" opened at line ${line}; closed automatically.`,
            });
          }
        }
      }
      return true;
    }

    if (fnName === 'BeginTable') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'DataTable';
      const colCount = Math.max(1, Math.round((args[1] ? parseNumericExpr(args[1]) : null) ?? 2));
      const flags = args[2] ? parseFlagsSet(args[2]) : new Set<string>();
      const tableBorders =
        flags.has('ImGuiTableFlags_Borders') ||
        flags.has('ImGuiTableFlags_BordersInner') ||
        flags.has('ImGuiTableFlags_BordersOuter');
      const tableRowBg = flags.has('ImGuiTableFlags_RowBg');
      const tableResizable = flags.has('ImGuiTableFlags_Resizable');

      const node = attachWidget(
        'Table',
        label,
        {
          columns: [],
          tableBorders,
          tableRowBg,
          tableResizable,
        },
        line,
        rawSource,
      );
      if (node) {
        const frame: ContainerFrame = {
          nodeId: node.id,
          type: 'Table',
          openLine: line,
          expectedEndFn: 'EndTable',
          endInsideBlock: true,
          endSeen: false,
          blockScoped: Boolean(ifBodyRange),
        };
        containerStack.push(frame);
        if (ifBodyRange) {
          parseBlockStatements(ifBodyRange.openBraceIdx + 1, ifBodyRange.closeBraceIdx);
          const popped = containerStack.pop();
          if (!ifBodyRange.closed || (popped && !popped.endSeen)) {
            warnings.push({
              line,
              code: 'UNBALANCED_CONTAINER',
              message: `Missing ImGui::EndTable() for Table "${label}" opened at line ${line}; closed automatically.`,
            });
          }
        }
        // Populate fallback column headers if TableSetupColumn wasn't called
        if (!node.props.columns || node.props.columns.length === 0) {
          node.props.columns = Array.from({ length: colCount }, (_, idx) => `Col ${idx + 1}`);
        }
      }
      return true;
    }

    if (fnName === 'BeginMenuBar' || fnName === 'BeginMainMenuBar') {
      const node = attachWidget('MenuBar', 'MenuBar', {}, line, rawSource);
      if (node) {
        const frame: ContainerFrame = {
          nodeId: node.id,
          type: 'MenuBar',
          openLine: line,
          expectedEndFn: 'EndMenuBar',
          endInsideBlock: true,
          endSeen: false,
          blockScoped: Boolean(ifBodyRange),
        };
        containerStack.push(frame);
        if (ifBodyRange) {
          parseBlockStatements(ifBodyRange.openBraceIdx + 1, ifBodyRange.closeBraceIdx);
          const popped = containerStack.pop();
          if (!ifBodyRange.closed || (popped && !popped.endSeen)) {
            warnings.push({
              line,
              code: 'UNBALANCED_CONTAINER',
              message: `Missing ImGui::EndMenuBar() for MenuBar opened at line ${line}; closed automatically.`,
            });
          }
        }
      }
      return true;
    }

    if (fnName === 'BeginMenu') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Menu';
      const enabled = args[1] ? parseBoolExpr(args[1]) : true;
      const node = attachWidget(
        'Menu',
        label,
        enabled === false ? { disabled: true } : {},
        line,
        rawSource,
      );
      if (node) {
        const frame: ContainerFrame = {
          nodeId: node.id,
          type: 'Menu',
          openLine: line,
          expectedEndFn: 'EndMenu',
          endInsideBlock: true,
          endSeen: false,
          blockScoped: Boolean(ifBodyRange),
        };
        containerStack.push(frame);
        if (ifBodyRange) {
          parseBlockStatements(ifBodyRange.openBraceIdx + 1, ifBodyRange.closeBraceIdx);
          const popped = containerStack.pop();
          if (!ifBodyRange.closed || (popped && !popped.endSeen)) {
            warnings.push({
              line,
              code: 'UNBALANCED_CONTAINER',
              message: `Missing ImGui::EndMenu() for Menu "${label}" opened at line ${line}; closed automatically.`,
            });
          }
        }
      }
      return true;
    }

    if (fnName === 'BeginPopupModal') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Confirm Action';
      const openVarName =
        (args[1] ? extractVarNameFromExpr(args[1]) : null) ??
        popupOpenVarByLabel.get(label) ??
        undefined;
      const openVarInfo = openVarName ? vars.get(openVarName) : undefined;
      const openByDefault = openVarInfo?.boolVal ?? false;
      const size = pending.nextWindowSize ?? { x: 0, y: 0 };
      pending.nextWindowSize = null;
      pending.nextWindowStartLine = null;

      const node = attachWidget(
        'PopupModal',
        label,
        { openByDefault, size },
        line,
        rawSource,
        openVarName,
      );
      if (node) {
        const frame: ContainerFrame = {
          nodeId: node.id,
          type: 'PopupModal',
          openLine: line,
          expectedEndFn: 'EndPopup',
          endInsideBlock: true,
          endSeen: false,
          blockScoped: Boolean(ifBodyRange),
        };
        containerStack.push(frame);
        if (ifBodyRange) {
          parseBlockStatements(ifBodyRange.openBraceIdx + 1, ifBodyRange.closeBraceIdx);
          const popped = containerStack.pop();
          if (!ifBodyRange.closed || (popped && !popped.endSeen)) {
            warnings.push({
              line,
              code: 'UNBALANCED_CONTAINER',
              message: `Missing ImGui::EndPopup() for PopupModal "${label}" opened at line ${line}; closed automatically.`,
            });
          }
        }
      }
      return true;
    }

    // 7. Leaf widgets
    if (fnName === 'MenuItem') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Menu Item';
      const shortcut = args[1] ? parseStringExpr(args[1]) ?? '' : '';
      let selected = false;
      let varName: string | undefined;
      if (args[2]) {
        const b = parseBoolExpr(args[2]);
        if (b !== null) {
          selected = b;
        } else {
          const vn = extractVarNameFromExpr(args[2]);
          if (vn) {
            varName = vn;
            selected = vars.get(vn)?.boolVal ?? false;
          }
        }
      }
      const enabled = args[3] ? (parseBoolExpr(args[3]) ?? true) : true;

      attachWidget('MenuItem', label, { shortcut, selected, enabled }, line, rawSource, varName);

      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `MenuItem Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'TextUnformatted' || fnName === 'Text') {
      const parsed = parseImGuiTextArgs(args, 0);
      if (!parsed) return false;
      if (parsed.hasDynamicFormatArgs) {
        // Dynamic printf formatting — preserve exact call in CustomCode so no runtime variables are lost
        addCustomCodeNode(
          rawSource,
          'Formatted Text',
          line,
          'PRESERVED_CUSTOM_CODE',
          `ImGui::Text() with dynamic format arguments at line ${line} preserved in CustomCode.`,
        );
        return true;
      }
      attachWidget('Text', parsed.text.slice(0, 32) || 'Text', { text: parsed.text }, line, rawSource);
      return true;
    }

    if (fnName === 'TextColored') {
      const color = (args[0] ? parseImVec4Expr(args[0]) : null) ?? { r: 0.38, g: 0.78, b: 0.98, a: 1 };
      const parsed = parseImGuiTextArgs(args, 1);
      if (!parsed) return false;
      if (parsed.hasDynamicFormatArgs) {
        addCustomCodeNode(
          rawSource,
          'Formatted TextColored',
          line,
          'PRESERVED_CUSTOM_CODE',
          `ImGui::TextColored() with dynamic format arguments at line ${line} preserved in CustomCode.`,
        );
        return true;
      }
      attachWidget(
        'TextColored',
        parsed.text.slice(0, 32) || 'TextColored',
        { text: parsed.text, color },
        line,
        rawSource,
      );
      return true;
    }

    if (fnName === 'TextWrapped') {
      const parsed = parseImGuiTextArgs(args, 0);
      if (!parsed) return false;
      if (parsed.hasDynamicFormatArgs) {
        addCustomCodeNode(
          rawSource,
          'Formatted TextWrapped',
          line,
          'PRESERVED_CUSTOM_CODE',
          `ImGui::TextWrapped() with dynamic format arguments at line ${line} preserved in CustomCode.`,
        );
        return true;
      }
      attachWidget('TextWrapped', 'TextWrapped', { text: parsed.text }, line, rawSource);
      return true;
    }

    if (fnName === 'BulletText') {
      const parsed = parseImGuiTextArgs(args, 0);
      if (!parsed) return false;
      if (parsed.hasDynamicFormatArgs) {
        addCustomCodeNode(
          rawSource,
          'Formatted BulletText',
          line,
          'PRESERVED_CUSTOM_CODE',
          `ImGui::BulletText() with dynamic format arguments at line ${line} preserved in CustomCode.`,
        );
        return true;
      }
      attachWidget('BulletText', 'BulletText', { text: parsed.text }, line, rawSource);
      return true;
    }

    if (fnName === 'Button' || fnName === 'SmallButton') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Button';
      const size = fnName === 'Button' && args[1] ? parseImVec2Expr(args[1]) : null;
      const fullWidth = Boolean((size && size.x < 0) || pending.nextItemFullWidth);
      const finalSize = size
        ? { x: size.x < 0 ? 0 : size.x, y: Math.max(0, size.y) }
        : { x: 0, y: 0 };

      attachWidget('Button', label, { size: finalSize, fullWidth }, line, rawSource);

      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `Button Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'Checkbox') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Checkbox';
      const varName = args[1] ? extractVarNameFromExpr(args[1]) ?? undefined : undefined;
      const checked = varName ? (vars.get(varName)?.boolVal ?? false) : false;
      attachWidget('Checkbox', label, { checked }, line, rawSource, varName);
      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `Checkbox Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'RadioButton') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Option';
      const varName = args[1] ? extractVarNameFromExpr(args[1]) ?? undefined : undefined;
      const radioValue = args[2] ? Math.round(parseNumericExpr(args[2]) ?? 0) : 0;
      const radioGroup = varName ? varName.replace(/^radio_/, '') : 'group';
      const varNum = varName ? vars.get(varName)?.numVal : undefined;
      const checked = varNum !== undefined ? Math.round(varNum) === radioValue : radioValue === 0;
      attachWidget('RadioButton', label, { radioGroup, radioValue, checked }, line, rawSource);
      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `RadioButton Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'SliderFloat') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Slider';
      const varName = args[1] ? extractVarNameFromExpr(args[1]) ?? undefined : undefined;
      const min = (args[2] ? parseNumericExpr(args[2]) : null) ?? 0;
      const max = (args[3] ? parseNumericExpr(args[3]) : null) ?? 1;
      const format = (args[4] ? parseStringExpr(args[4]) : null) ?? '%.2f';
      const value = varName && vars.get(varName)?.numVal !== undefined ? vars.get(varName)!.numVal! : min;
      attachWidget('SliderFloat', label, { value, min, max, format }, line, rawSource, varName);
      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `SliderFloat Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'SliderInt') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Int Slider';
      const varName = args[1] ? extractVarNameFromExpr(args[1]) ?? undefined : undefined;
      const min = Math.round((args[2] ? parseNumericExpr(args[2]) : null) ?? 0);
      const max = Math.round((args[3] ? parseNumericExpr(args[3]) : null) ?? 100);
      const format = (args[4] ? parseStringExpr(args[4]) : null) ?? '%d';
      const value = Math.round(
        varName && vars.get(varName)?.numVal !== undefined ? vars.get(varName)!.numVal! : min,
      );
      attachWidget('SliderInt', label, { value, min, max, format }, line, rawSource, varName);
      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `SliderInt Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'DragFloat') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Drag Float';
      const varName = args[1] ? extractVarNameFromExpr(args[1]) ?? undefined : undefined;
      const speed = (args[2] ? parseNumericExpr(args[2]) : null) ?? 0.05;
      const min = (args[3] ? parseNumericExpr(args[3]) : null) ?? -100;
      const max = (args[4] ? parseNumericExpr(args[4]) : null) ?? 100;
      const format = (args[5] ? parseStringExpr(args[5]) : null) ?? '%.2f';
      const value = varName && vars.get(varName)?.numVal !== undefined ? vars.get(varName)!.numVal! : 0;
      attachWidget('DragFloat', label, { value, speed, min, max, format }, line, rawSource, varName);
      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `DragFloat Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'InputText' || fnName === 'InputTextWithHint') {
      const isHint = fnName === 'InputTextWithHint';
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Input';
      const hint = isHint && args[1] ? (parseStringExpr(args[1]) ?? '') : '';
      const bufArg = isHint ? args[2] : args[1];
      const varName = bufArg ? extractVarNameFromExpr(bufArg) ?? undefined : undefined;
      const varInfo = varName ? vars.get(varName) : undefined;
      const inputValue = varInfo?.strVal ?? '';
      const maxLength = varInfo?.maxLength ?? 256;
      attachWidget('InputText', label, { inputValue, hint, maxLength }, line, rawSource, varName);
      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `InputText Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'InputTextMultiline') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Notes';
      const varName = args[1] ? extractVarNameFromExpr(args[1]) ?? undefined : undefined;
      const size = (args[3] ? parseImVec2Expr(args[3]) : null) ?? { x: 0, y: 72 };
      const varInfo = varName ? vars.get(varName) : undefined;
      const inputValue = varInfo?.strVal ?? '';
      const maxLength = varInfo?.maxLength ?? 512;
      attachWidget(
        'InputTextMultiline',
        label,
        { inputValue, maxLength, size },
        line,
        rawSource,
        varName,
      );
      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `InputTextMultiline Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'Combo') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Combo';
      const varName = args[1] ? extractVarNameFromExpr(args[1]) ?? undefined : undefined;
      const selectedIndex = Math.max(0, Math.round(varName ? (vars.get(varName)?.numVal ?? 0) : 0));
      let items: string[] = ['Option A', 'Option B'];

      if (args[2]) {
        const nullSep = parseStringExpr(args[2]);
        if (nullSep !== null) {
          const split = nullSep.split('\0').filter((s) => s.length > 0);
          if (split.length > 0) items = split;
        } else {
          const arrName = extractVarNameFromExpr(args[2]);
          const arrItems = arrName ? vars.get(arrName)?.stringArray : undefined;
          if (arrItems && arrItems.length > 0) {
            items = [...arrItems];
          }
        }
      }

      attachWidget('Combo', label, { items, selectedIndex }, line, rawSource, varName);
      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `Combo Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'ColorEdit4' || fnName === 'ColorEdit3') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Color';
      const varName = args[1] ? extractVarNameFromExpr(args[1]) ?? undefined : undefined;
      const color = (varName ? vars.get(varName)?.colorVal : undefined) ?? {
        r: 0.26,
        g: 0.59,
        b: 0.98,
        a: 1,
      };
      attachWidget('ColorEdit4', label, { color }, line, rawSource, varName);
      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `ColorEdit Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'ProgressBar') {
      const fraction = Math.min(1, Math.max(0, (args[0] ? parseNumericExpr(args[0]) : null) ?? 0.5));
      const size = (args[1] ? parseImVec2Expr(args[1]) : null) ?? { x: -1, y: 0 };
      const overlay = args[2] ? (parseStringExpr(args[2]) ?? '') : '';
      attachWidget('ProgressBar', 'ProgressBar', { fraction, size, overlay }, line, rawSource);
      return true;
    }

    if (fnName === 'PlotLines') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'PlotLines';
      const varName = args[1] ? extractVarNameFromExpr(args[1]) ?? undefined : undefined;
      const plotValues = (varName ? vars.get(varName)?.floatArray : undefined) ?? [
        0.2, 0.5, 0.8,
      ];
      const overlay = args[4] ? (parseStringExpr(args[4]) ?? '') : '';
      const scaleMin = (args[5] ? parseNumericExpr(args[5]) : null) ?? 0;
      const scaleMax = (args[6] ? parseNumericExpr(args[6]) : null) ?? 1;
      const size = (args[7] ? parseImVec2Expr(args[7]) : null) ?? { x: 0, y: 56 };
      attachWidget(
        'PlotLines',
        label,
        { plotValues: [...plotValues], overlay, scaleMin, scaleMax, size },
        line,
        rawSource,
        varName,
      );
      return true;
    }

    if (fnName === 'Selectable') {
      const label = (args[0] ? parseStringExpr(args[0]) : null) ?? 'Selectable';
      let checked = false;
      let varName: string | undefined;
      if (args[1]) {
        const b = parseBoolExpr(args[1]);
        if (b !== null) {
          checked = b;
        } else {
          const vn = extractVarNameFromExpr(args[1]);
          if (vn) {
            varName = vn;
            checked = vars.get(vn)?.boolVal ?? false;
          }
        }
      }
      attachWidget('Selectable', label, { checked }, line, rawSource, varName);
      if (ifBodyRange) {
        preserveNonEmptyActionBody(ifBodyRange, `Selectable Action: ${label}`, line);
      }
      return true;
    }

    if (fnName === 'Image') {
      const varName = args[0] ? extractVarNameFromExpr(args[0]) ?? undefined : undefined;
      const varInfo = varName ? vars.get(varName) : undefined;
      const rawTexExpr = args[0]
        ? args[0].map((t) => t.raw).join('').trim()
        : 'preview_tex';
      const textureId = varInfo?.textureId ?? varName ?? (rawTexExpr || 'preview_tex');
      const size = args[1] ? parseImVec2Expr(args[1]) : null;
      const width = Math.max(1, Math.min(4096, Math.round(size?.x ?? 160)));
      const height = Math.max(1, Math.min(4096, Math.round(size?.y ?? 96)));
      const uv0 = (args[2] ? parseImVec2Expr(args[2]) : null) ?? { x: 0, y: 0 };
      const uv1 = (args[3] ? parseImVec2Expr(args[3]) : null) ?? { x: 1, y: 1 };
      attachWidget(
        'Image',
        textureId,
        { textureId, width, height, uv0, uv1 },
        line,
        rawSource,
        varName,
      );
      return true;
    }

    // 8. Layout primitives
    if (fnName === 'SameLine') {
      const offsetFromStartX = (args[0] ? parseNumericExpr(args[0]) : null) ?? 0;
      const spacing = (args[1] ? parseNumericExpr(args[1]) : null) ?? -1;
      attachWidget('SameLine', 'SameLine', { offsetFromStartX, spacing }, line, rawSource);
      return true;
    }

    if (fnName === 'Separator') {
      attachWidget('Separator', 'Separator', {}, line, rawSource);
      return true;
    }

    if (fnName === 'Spacing') {
      attachWidget('Spacing', 'Spacing', {}, line, rawSource);
      return true;
    }

    if (fnName === 'Dummy') {
      const size = (args[0] ? parseImVec2Expr(args[0]) : null) ?? { x: 0, y: 8 };
      attachWidget('Dummy', 'Dummy', { size }, line, rawSource);
      return true;
    }

    return false;
  };

  /**
   * Checks if an `if (ImGui::Button/MenuItem/...) { ... }` body contains real C++ statements
   * (beyond comments like `// Handle button action`). If so, preserves the body in `CustomCode` + warning.
   */
  const preserveNonEmptyActionBody = (
    bodyRange: { openBraceIdx: number; closeBraceIdx: number; closed: boolean },
    label: string,
    line: number,
  ): void => {
    const innerTokens = tokens.slice(bodyRange.openBraceIdx + 1, bodyRange.closeBraceIdx);
    const hasCode = innerTokens.some((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');
    if (!hasCode) return;

    const startOff = tokens[bodyRange.openBraceIdx].end;
    const endOff = bodyRange.closed
      ? tokens[bodyRange.closeBraceIdx].start
      : source.length;
    const bodyText = source.slice(startOff, endOff);
    addCustomCodeNode(
      bodyText,
      label,
      line,
      'BUTTON_BODY_PRESERVED',
      `Action handler body for "${label}" at line ${line} preserved in CustomCode.`,
    );
  };

  /**
   * Recognizes the generated PopupModal open-guard pattern:
   * `if (state.open_var && !ImGui::IsPopupOpen("Label")) { ImGui::OpenPopup("Label"); }`
   */
  const tryMatchPopupOpenGuard = (
    condTokens: readonly CppToken[],
    bodyStartIdx: number,
    bodyEndIdx: number,
  ): boolean => {
    const bodyCode = tokens
      .slice(bodyStartIdx, bodyEndIdx)
      .filter((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');

    // Body must be a single `ImGui::OpenPopup("Label");` call
    if (
      bodyCode.length >= 6 &&
      bodyCode[0].value === 'ImGui' &&
      bodyCode[1].value === '::' &&
      bodyCode[2].value === 'OpenPopup' &&
      bodyCode[3].value === '('
    ) {
      const openCall = extractCallArgs(bodyCode, 3);
      const afterClose = openCall.closeParenIndex + 1;
      const isOnlyStatement =
        openCall.closed &&
        (afterClose === bodyCode.length ||
          (afterClose === bodyCode.length - 1 && bodyCode[afterClose].value === ';'));

      if (isOnlyStatement && openCall.args[0]) {
        const popupLabel = parseStringExpr(openCall.args[0]);
        const condVar = extractVarNameFromExpr(condTokens);
        if (popupLabel && condVar) {
          popupOpenVarByLabel.set(popupLabel, condVar);
          return true;
        }
      }
    }
    return false;
  };

  /**
   * Parses a sequence of statements in `tokens[startIdx .. endLimit)`.
   */
  const parseBlockStatements = (startIdx: number, endLimit: number): void => {
    let i = startIdx;

    while (i < endLimit) {
      const tok = tokens[i];

      // Skip ranges already consumed by struct AppState or styleParser
      if (isTokenIndexInRanges(i, skipRanges)) {
        i++;
        continue;
      }

      // Comments: check for explicit `// CustomCode` marker
      if (tok.kind === 'comment') {
        const ccMatch = tok.value.match(/^CustomCode(?:\s*:\s*(.*))?$/i);
        if (ccMatch) {
          pending.customCodeLabel = ccMatch[1]?.trim() || 'Custom Code';
        }
        i++;
        continue;
      }

      // Preprocessor directives (#include, #pragma, etc.) — ignore cleanly
      if (tok.kind === 'preprocessor') {
        i++;
        continue;
      }

      // Stray semicolons
      if (tok.kind === 'punct' && tok.value === ';') {
        i++;
        continue;
      }

      // If an explicit `// CustomCode` marker precedes this statement, capture this statement verbatim!
      if (pending.customCodeLabel !== null) {
        const ccLabel = pending.customCodeLabel;
        pending.customCodeLabel = null;
        const stmtEnd = findStatementEnd(tokens, i, endLimit);
        const rawSlice = source.slice(tok.start, tokens[stmtEnd].end);
        addCustomCodeNode(rawSlice, ccLabel, tok.line, null);
        i = stmtEnd + 1;
        continue;
      }

      // Ignore `(void)state;` / `(void)anything;` unused-param casts
      if (
        tok.kind === 'punct' &&
        tok.value === '(' &&
        tokens[i + 1]?.kind === 'ident' &&
        tokens[i + 1].value === 'void' &&
        tokens[i + 2]?.kind === 'punct' &&
        tokens[i + 2].value === ')'
      ) {
        const stmtEnd = findStatementEnd(tokens, i, endLimit);
        i = stmtEnd + 1;
        continue;
      }

      // `namespace ... { ... }` — unwrap body
      if (tok.kind === 'ident' && tok.value === 'namespace') {
        const braceIdx = tokens.findIndex(
          (t, idx) => idx > i && idx < endLimit && t.kind === 'punct' && t.value === '{',
        );
        if (braceIdx >= 0) {
          const { closeBraceIndex } = findMatchingBrace(tokens, braceIdx);
          parseBlockStatements(braceIdx + 1, Math.min(closeBraceIndex, endLimit));
          i = closeBraceIndex + 1;
          continue;
        }
      }

      // Top-level function definition (e.g. `inline void ApplyCustomStyle() { ... }`, `inline void RenderUI(AppState& state) { ... }`)
      if (containerStack.length === 0) {
        const fnDef = matchFunctionDefinition(tokens, i, endLimit);
        if (fnDef) {
          const bodyEnd = Math.min(fnDef.closeBraceIdx, endLimit);
          // Check if function body has any non-skipped code tokens
          let hasUnconsumedCode = false;
          for (let k = fnDef.openBraceIdx + 1; k < bodyEnd; k++) {
            const bt = tokens[k];
            if (bt.kind === 'comment' || bt.kind === 'preprocessor') continue;
            if (isTokenIndexInRanges(k, skipRanges)) continue;
            hasUnconsumedCode = true;
            break;
          }
          if (hasUnconsumedCode) {
            parseBlockStatements(fnDef.openBraceIdx + 1, bodyEnd);
          }
          i = fnDef.closeBraceIdx + 1;
          continue;
        }
      }

      // Variable declarations (`static const char* items[] = ...;`, `static float x = 0.5f;`, etc.)
      {
        const stmtEnd = findStatementEnd(tokens, i, endLimit);
        // Only test statements that don't start with `if` or `ImGui::`
        if (
          tok.kind === 'ident' &&
          tok.value !== 'if' &&
          !(tok.value === 'ImGui' && tokens[i + 1]?.value === '::')
        ) {
          if (tryParseVarDeclaration(tokens, i, stmtEnd, vars)) {
            i = stmtEnd + 1;
            continue;
          }
        }
      }

      // `if (...) { ... }` statement
      if (tok.kind === 'ident' && tok.value === 'if') {
        const openParen = nextCodeIdx(tokens, i + 1, endLimit);
        if (tokens[openParen]?.kind === 'punct' && tokens[openParen].value === '(') {
          const condRes = extractCallArgs(tokens, openParen);
          const condTokens = tokens
            .slice(openParen + 1, condRes.closeParenIndex)
            .filter((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');
          const afterCond = nextCodeIdx(tokens, condRes.closeParenIndex + 1, endLimit);

          let bodyRange: { openBraceIdx: number; closeBraceIdx: number; closed: boolean } | null = null;
          let nextIdx = afterCond;

          if (tokens[afterCond]?.kind === 'punct' && tokens[afterCond].value === '{') {
            const braceRes = findMatchingBrace(tokens, afterCond);
            bodyRange = {
              openBraceIdx: afterCond,
              closeBraceIdx: Math.min(braceRes.closeBraceIndex, endLimit),
              closed: braceRes.closed && braceRes.closeBraceIndex < endLimit,
            };
            nextIdx = braceRes.closeBraceIndex + 1;
          }

          // Check if this is the PopupModal open guard
          if (
            bodyRange &&
            tryMatchPopupOpenGuard(condTokens, bodyRange.openBraceIdx + 1, bodyRange.closeBraceIdx)
          ) {
            i = nextIdx;
            continue;
          }

          // Check if condition is `ImGui::<Fn>(...)`
          if (
            condTokens.length >= 4 &&
            condTokens[0].kind === 'ident' &&
            condTokens[0].value === 'ImGui' &&
            condTokens[1].kind === 'punct' &&
            condTokens[1].value === '::' &&
            condTokens[2].kind === 'ident' &&
            condTokens[3].kind === 'punct' &&
            condTokens[3].value === '('
          ) {
            const fnName = condTokens[2].value;
            const callRes = extractCallArgs(condTokens, 3);
            const rawEnd = bodyRange
              ? tokens[Math.min(bodyRange.closeBraceIdx, tokens.length - 1)].end
              : tokens[Math.min(condRes.closeParenIndex, tokens.length - 1)].end;
            const rawSlice = source.slice(tok.start, rawEnd);

            // Handle single-statement body without braces (e.g. `if (ImGui::Button("Ok")) doOk();`)
            if (!bodyRange && afterCond < endLimit) {
              const singleEnd = findStatementEnd(tokens, afterCond, endLimit);
              const singleRaw = source.slice(tok.start, tokens[singleEnd].end);
              const handled = handleImGuiCall(fnName, callRes.args, tok.line, singleRaw, null);
              if (handled) {
                const bodyRaw = source.slice(tokens[afterCond].start, tokens[singleEnd].end);
                if (bodyRaw.trim().length > 0 && fnName !== 'Begin' && fnName !== 'CollapsingHeader') {
                  addCustomCodeNode(
                    bodyRaw,
                    `${fnName} Action`,
                    tok.line,
                    'BUTTON_BODY_PRESERVED',
                    `Single-line body for if (ImGui::${fnName}) at line ${tok.line} preserved in CustomCode.`,
                  );
                }
                i = singleEnd + 1;
                continue;
              }
            } else if (bodyRange) {
              const handled = handleImGuiCall(fnName, callRes.args, tok.line, rawSlice, bodyRange);
              if (handled) {
                i = nextIdx;
                continue;
              }
            }
          }

          // Unrecognized `if (...) { ... }` — preserve verbatim in CustomCode + warning
          const endOfIf = bodyRange
            ? bodyRange.closeBraceIdx
            : findStatementEnd(tokens, afterCond, endLimit);
          const rawIf = source.slice(tok.start, tokens[Math.min(endOfIf, tokens.length - 1)].end);
          const hasImGuiCall = condTokens.some((t) => t.value === 'ImGui');
          addCustomCodeNode(
            rawIf,
            hasImGuiCall ? 'Unrecognized ImGui Block' : 'Custom C++ Block',
            tok.line,
            hasImGuiCall ? 'UNRECOGNIZED_IMGUI_CALL' : 'PRESERVED_CUSTOM_CODE',
            hasImGuiCall
              ? `Unrecognized ImGui conditional block at line ${tok.line} preserved in CustomCode.`
              : `Custom C++ block at line ${tok.line} preserved in CustomCode.`,
          );
          i = endOfIf + 1;
          continue;
        }
      }

      // Standalone `ImGui::<Fn>(...);` call
      if (
        tok.kind === 'ident' &&
        tok.value === 'ImGui' &&
        tokens[i + 1]?.kind === 'punct' &&
        tokens[i + 1].value === '::' &&
        tokens[i + 2]?.kind === 'ident'
      ) {
        const fnName = tokens[i + 2].value;
        const openParen = nextCodeIdx(tokens, i + 3, endLimit);
        if (tokens[openParen]?.kind === 'punct' && tokens[openParen].value === '(') {
          const callRes = extractCallArgs(tokens, openParen);
          let endStmt = callRes.closeParenIndex;
          const afterParen = nextCodeIdx(tokens, callRes.closeParenIndex + 1, endLimit);
          if (tokens[afterParen]?.kind === 'punct' && tokens[afterParen].value === ';') {
            endStmt = afterParen;
          }
          const rawSlice = source.slice(tok.start, tokens[Math.min(endStmt, tokens.length - 1)].end);
          const handled = handleImGuiCall(fnName, callRes.args, tok.line, rawSlice, null);
          if (handled) {
            i = endStmt + 1;
            continue;
          }
          // Unrecognized ImGui::* call -> preserve in CustomCode + warning!
          addCustomCodeNode(
            rawSlice,
            `ImGui::${fnName}`,
            tok.line,
            'UNRECOGNIZED_IMGUI_CALL',
            `Unrecognized ImGui call "ImGui::${fnName}()" at line ${tok.line} preserved in CustomCode.`,
          );
          i = endStmt + 1;
          continue;
        }
      }

      // Bare `{ ... }` block: unwrap cleanly if inside a container, or preserve
      if (tok.kind === 'punct' && tok.value === '{') {
        const braceRes = findMatchingBrace(tokens, i);
        parseBlockStatements(i + 1, Math.min(braceRes.closeBraceIndex, endLimit));
        i = braceRes.closeBraceIndex + 1;
        continue;
      }

      // Stray `}` (from broken/unbalanced input): skip safely with warning
      if (tok.kind === 'punct' && tok.value === '}') {
        warnings.push({
          line: tok.line,
          code: 'UNBALANCED_CONTAINER',
          message: `Unexpected closing brace "}" at line ${tok.line} ignored.`,
        });
        i++;
        continue;
      }

      // Any other arbitrary C++ statement: preserve verbatim in CustomCode + warning (zero silent code loss!)
      const stmtEnd = findStatementEnd(tokens, i, endLimit);
      const rawStmt = source.slice(tok.start, tokens[Math.min(stmtEnd, tokens.length - 1)].end);
      addCustomCodeNode(
        rawStmt,
        'Custom C++',
        tok.line,
        'PRESERVED_CUSTOM_CODE',
        `Custom C++ statement at line ${tok.line} preserved in CustomCode.`,
      );
      i = stmtEnd + 1;
    }
  };

  // Run Pass 2 across all tokens
  parseBlockStatements(0, tokens.length);

  // Flush any trailing awaiting outer End() / EndChild()
  flushAwaitingOuterEnd();

  // Auto-close any remaining unbalanced containers left open on the stack at EOF
  while (containerStack.length > 0) {
    const unclosed = containerStack.pop()!;
    if (unclosed.expectedEndFn && !unclosed.endSeen) {
      warnings.push({
        line: unclosed.openLine,
        code: 'UNBALANCED_CONTAINER',
        message: `Unclosed ${unclosed.type} (missing ImGui::${unclosed.expectedEndFn}()) opened at line ${unclosed.openLine}; closed automatically.`,
      });
    }
  }

  // If only style code (or comments/includes) was provided with zero windows/modals, create one empty window
  if (rootWindowIds.length === 0) {
    const winId = nextId('win');
    const win = createWindowNode({
      id: winId,
      label: 'Imported Window',
      pos: { x: 40, y: 40 },
      size: { x: 420, y: 340 },
    });
    nodes[winId] = win;
    rootWindowIds.push(winId);
    windowsImported++;
    if (!styleResult.styleFound) {
      warnings.push({
        line: 1,
        code: 'IMPLICIT_WINDOW',
        message: 'No ImGui::Begin() windows found; created an empty "Imported Window".',
      });
    }
  }

  const project: ProjectState = {
    schemaVersion: SCHEMA_VERSION,
    name: projectName,
    rootWindowIds,
    nodes,
    selectedId: rootWindowIds[0] ?? null,
    style: styleResult.styleFound ? styleResult.style : createStylePreset('Dark'),
    viewport: { ...DEFAULT_VIEWPORT, pan: { ...DEFAULT_VIEWPORT.pan } },
  };

  return {
    ok: true,
    project,
    warnings,
    stats: {
      windowsImported,
      widgetsImported,
      customCodeBlocks,
      styleFieldsImported: styleResult.fieldsImported,
      styleColorsImported: styleResult.colorsImported,
      warningsCount: warnings.length,
      byteLength,
    },
    nodeLineRanges,
    styleFound: styleResult.styleFound,
  };
}
