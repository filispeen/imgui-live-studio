import type { ExportLanguage } from '../codegen';
import type { DiagnosticSeverity, LiveCodeDiagnostic } from '../codeSync/liveCodeSync';

export interface CodeToken {
  kind: 'plain' | 'comment' | 'preproc' | 'string' | 'keyword' | 'type' | 'func' | 'number';
  text: string;
}

const CPP_KEYWORDS = new Set([
  'inline',
  'void',
  'struct',
  'class',
  'namespace',
  'if',
  'else',
  'for',
  'while',
  'return',
  'static',
  'const',
  'constexpr',
  'true',
  'false',
  'nullptr',
  'sizeof',
  'static_cast',
  'bool',
  'int',
  'float',
  'double',
  'char',
  'auto',
]);

const CPP_TYPES = new Set([
  'ImGui',
  'ImGuiStyle',
  'ImVec2',
  'ImVec4',
  'ImTextureID',
  'AppState',
  'std',
  'array',
  'vector',
  'string',
]);

const RUST_KEYWORDS = new Set([
  'use',
  'pub',
  'struct',
  'impl',
  'for',
  'fn',
  'let',
  'mut',
  'if',
  'else',
  'true',
  'false',
  'as',
  'Self',
  'Some',
  'None',
]);

const RUST_TYPES = new Set([
  'AppState',
  'Default',
  'Style',
  'StyleColor',
  'Ui',
  'Condition',
  'TreeNodeFlags',
  'WindowFlags',
  'TableFlags',
  'TextureId',
  'ProgressBar',
  'Image',
  'String',
  'Vec',
  'bool',
  'i32',
  'f32',
  'usize',
]);

const PYTHON_KEYWORDS = new Set([
  'from',
  'import',
  'class',
  'def',
  'if',
  'else',
  'elif',
  'and',
  'or',
  'not',
  'pass',
  'lambda',
  'True',
  'False',
  'None',
  'return',
]);

const PYTHON_TYPES = new Set([
  'imgui',
  'ImVec2',
  'ImVec4',
  'AppState',
  'dataclass',
  'field',
  'bool',
  'int',
  'float',
  'str',
  'list',
  'WindowFlags_',
  'TableFlags_',
  'TreeNodeFlags_',
  'ChildFlags_',
  'Cond_',
  'Col_',
]);

export const TOKEN_COLOR: Record<CodeToken['kind'], string> = {
  plain: 'var(--studio-text-primary)',
  comment: 'var(--code-comment)',
  preproc: 'var(--code-preproc)',
  string: 'var(--code-string)',
  keyword: 'var(--code-keyword)',
  type: 'var(--code-type)',
  func: 'var(--code-func)',
  number: 'var(--code-number)',
};

/** Safe, zero-dependency C++17 line tokenizer (never uses dangerouslySetInnerHTML) */
export function tokenizeCppLine(line: string): CodeToken[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//')) {
    return [{ kind: 'comment', text: line }];
  }
  if (trimmed.startsWith('#')) {
    return [{ kind: 'preproc', text: line }];
  }

  const tokens: CodeToken[] = [];
  const regex =
    /(\/\/.*$|u8"(?:\\.|[^"\\])*"|"(?:\\.|[^"\\])*"|\b\d+(?:\.\d+)?f?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(line);
  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: line.slice(lastIndex, match.index) });
    }
    const text = match[0];
    if (text.startsWith('//')) {
      tokens.push({ kind: 'comment', text });
    } else if (text.startsWith('"') || text.startsWith('u8"')) {
      tokens.push({ kind: 'string', text });
    } else if (/^\d/.test(text)) {
      tokens.push({ kind: 'number', text });
    } else if (CPP_KEYWORDS.has(text)) {
      tokens.push({ kind: 'keyword', text });
    } else if (
      CPP_TYPES.has(text) ||
      text.startsWith('ImGuiCol_') ||
      text.startsWith('ImGuiWindowFlags_') ||
      text.startsWith('ImGuiTableFlags_') ||
      text.startsWith('ImGuiTreeNodeFlags_') ||
      text.startsWith('ImGuiChildFlags_') ||
      text.startsWith('ImGuiCond_')
    ) {
      tokens.push({ kind: 'type', text });
    } else {
      const nextChar = line[match.index + text.length];
      tokens.push({ kind: nextChar === '(' ? 'func' : 'plain', text });
    }
    lastIndex = match.index + text.length;
    match = regex.exec(line);
  }
  if (lastIndex < line.length) {
    tokens.push({ kind: 'plain', text: line.slice(lastIndex) });
  }
  return tokens;
}

/** Safe, zero-dependency Rust line tokenizer (never uses dangerouslySetInnerHTML) */
export function tokenizeRustLine(line: string): CodeToken[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//')) {
    return [{ kind: 'comment', text: line }];
  }
  if (trimmed.startsWith('#[')) {
    return [{ kind: 'preproc', text: line }];
  }

  const tokens: CodeToken[] = [];
  const regex =
    /(\/\/.*$|"(?:\\.|[^"\\])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*!?\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(line);
  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: line.slice(lastIndex, match.index) });
    }
    const text = match[0];
    if (text.startsWith('//')) {
      tokens.push({ kind: 'comment', text });
    } else if (text.startsWith('"')) {
      tokens.push({ kind: 'string', text });
    } else if (/^\d/.test(text)) {
      tokens.push({ kind: 'number', text });
    } else if (text.endsWith('!')) {
      tokens.push({ kind: 'func', text });
    } else if (RUST_KEYWORDS.has(text)) {
      tokens.push({ kind: 'keyword', text });
    } else if (RUST_TYPES.has(text)) {
      tokens.push({ kind: 'type', text });
    } else {
      const nextChar = line[match.index + text.length];
      tokens.push({ kind: nextChar === '(' ? 'func' : 'plain', text });
    }
    lastIndex = match.index + text.length;
    match = regex.exec(line);
  }
  if (lastIndex < line.length) {
    tokens.push({ kind: 'plain', text: line.slice(lastIndex) });
  }
  return tokens;
}

/** Safe, zero-dependency Python line tokenizer (never uses dangerouslySetInnerHTML) */
export function tokenizePythonLine(line: string): CodeToken[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('#')) {
    return [{ kind: 'comment', text: line }];
  }
  if (trimmed.startsWith('@')) {
    return [{ kind: 'preproc', text: line }];
  }

  const tokens: CodeToken[] = [];
  const regex =
    /(#.*$|"(?:\\.|[^"\\])*"|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(line);
  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: 'plain', text: line.slice(lastIndex, match.index) });
    }
    const text = match[0];
    if (text.startsWith('#')) {
      tokens.push({ kind: 'comment', text });
    } else if (text.startsWith('"')) {
      tokens.push({ kind: 'string', text });
    } else if (/^\d/.test(text)) {
      tokens.push({ kind: 'number', text });
    } else if (PYTHON_KEYWORDS.has(text)) {
      tokens.push({ kind: 'keyword', text });
    } else if (PYTHON_TYPES.has(text)) {
      tokens.push({ kind: 'type', text });
    } else {
      const nextChar = line[match.index + text.length];
      tokens.push({ kind: nextChar === '(' ? 'func' : 'plain', text });
    }
    lastIndex = match.index + text.length;
    match = regex.exec(line);
  }
  if (lastIndex < line.length) {
    tokens.push({ kind: 'plain', text: line.slice(lastIndex) });
  }
  return tokens;
}

export function tokenizeLine(line: string, language: ExportLanguage): CodeToken[] {
  switch (language) {
    case 'rust':
      return tokenizeRustLine(line);
    case 'python':
      return tokenizePythonLine(line);
    case 'cpp':
    default:
      return tokenizeCppLine(line);
  }
}

/**
 * Computes 1-indexed line number from a character offset (`selectionStart`).
 */
export function getLineFromOffset(text: string, offset: number): number {
  const clamped = Math.max(0, Math.min(text.length, offset));
  let line = 1;
  for (let i = 0; i < clamped; i++) {
    if (text[i] === '\n') line++;
  }
  return line;
}

/**
 * Computes the 0-indexed character offset of the start of a 1-indexed line number.
 */
export function getOffsetForLine(text: string, targetLine: number): number {
  if (targetLine <= 1 || text.length === 0) return 0;
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      line++;
      if (line === targetLine) {
        return i + 1;
      }
    }
  }
  return text.length;
}

export interface TextEditResult {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

/**
 * Applies Tab / Shift+Tab indentation (2 spaces by default) for a single cursor or multi-line selection.
 */
export function applyTabIndent(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  shiftKey: boolean,
  indentSize = 2,
): TextEditResult {
  const start = Math.max(0, Math.min(text.length, selectionStart));
  const end = Math.max(start, Math.min(text.length, selectionEnd));
  const indentUnit = ' '.repeat(indentSize);

  // Single caret without Shift -> insert spaces at caret
  if (!shiftKey && start === end) {
    const nextValue = text.slice(0, start) + indentUnit + text.slice(end);
    return {
      value: nextValue,
      selectionStart: start + indentSize,
      selectionEnd: start + indentSize,
    };
  }

  // Find full line boundaries covering [start, end]
  const blockStart = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  // If selection ends cleanly at start of a line (after a '\n'), don't indent that trailing line
  const effectiveEnd = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const nextNewline = text.indexOf('\n', effectiveEnd);
  const blockEnd = nextNewline === -1 ? text.length : nextNewline;

  const selectedBlock = text.slice(blockStart, blockEnd);
  const blockLines = selectedBlock.split('\n');

  let firstLineDelta = 0;
  let totalDelta = 0;

  const updatedLines = blockLines.map((line, idx) => {
    if (!shiftKey) {
      if (idx === 0) firstLineDelta = indentSize;
      totalDelta += indentSize;
      return indentUnit + line;
    }

    // Shift+Tab: remove up to `indentSize` leading spaces or 1 leading tab
    let removed = 0;
    if (line.startsWith('\t')) {
      removed = 1;
    } else {
      while (removed < indentSize && removed < line.length && line[removed] === ' ') {
        removed++;
      }
    }
    if (idx === 0) firstLineDelta = -removed;
    totalDelta -= removed;
    return line.slice(removed);
  });

  const replacement = updatedLines.join('\n');
  const nextValue = text.slice(0, blockStart) + replacement + text.slice(blockEnd);

  const nextStart = Math.max(blockStart, start + firstLineDelta);
  const nextEnd = Math.max(nextStart, end + totalDelta);

  return {
    value: nextValue,
    selectionStart: nextStart,
    selectionEnd: nextEnd,
  };
}

/**
 * Applies Enter with automatic preservation of the current line's leading indentation.
 */
export function applyEnterAutoIndent(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): TextEditResult {
  const start = Math.max(0, Math.min(text.length, selectionStart));
  const end = Math.max(start, Math.min(text.length, selectionEnd));

  const lineStart = text.lastIndexOf('\n', Math.max(0, start - 1)) + 1;
  const linePrefix = text.slice(lineStart, start);
  const match = linePrefix.match(/^([ \t]*)/);
  const indent = match ? match[1] : '';

  const insertion = `\n${indent}`;
  const nextValue = text.slice(0, start) + insertion + text.slice(end);
  const nextPos = start + insertion.length;

  return {
    value: nextValue,
    selectionStart: nextPos,
    selectionEnd: nextPos,
  };
}

export interface LineDiagnosticGroup {
  severity: DiagnosticSeverity;
  items: LiveCodeDiagnostic[];
}

/**
 * Maps diagnostics onto clamped 1-indexed line numbers (`[1, max(1, totalLines)]`).
 * If a line has both errors and warnings, `'error'` takes precedence.
 */
export function groupDiagnosticsByLine(
  diagnostics: readonly LiveCodeDiagnostic[],
  totalLines: number,
): Map<number, LineDiagnosticGroup> {
  const safeMax = Math.max(1, totalLines);
  const map = new Map<number, LineDiagnosticGroup>();

  for (const diag of diagnostics) {
    const rawLine = Number.isFinite(diag.line) ? Math.round(diag.line) : 1;
    const clampedLine = Math.max(1, Math.min(safeMax, rawLine));
    const existing = map.get(clampedLine);
    if (!existing) {
      map.set(clampedLine, {
        severity: diag.severity,
        items: [diag],
      });
    } else {
      existing.items.push(diag);
      if (diag.severity === 'error') {
        existing.severity = 'error';
      }
    }
  }

  return map;
}
