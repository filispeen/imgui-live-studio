export type CppTokenKind =
  | 'ident'
  | 'string'
  | 'char'
  | 'number'
  | 'punct'
  | 'comment'
  | 'preprocessor';

export interface CppToken {
  kind: CppTokenKind;
  /** Raw source text of the token */
  raw: string;
  /** Decoded value (for string/char literals, unescaped string; otherwise same as raw) */
  value: string;
  /** 1-indexed starting line number */
  line: number;
  /** 1-indexed starting column number */
  col: number;
  /** Inclusive character offset in source */
  start: number;
  /** Exclusive character offset in source */
  end: number;
}

export interface LexerWarning {
  line: number;
  message: string;
}

export interface LexResult {
  tokens: CppToken[];
  warnings: LexerWarning[];
}

const TWO_CHAR_PUNCTS = new Set([
  '::',
  '->',
  '&&',
  '||',
  '==',
  '!=',
  '<=',
  '>=',
  '<<',
  '>>',
  '+=',
  '-=',
  '*=',
  '/=',
  '|=',
  '&=',
  '++',
  '--',
]);

function isIdentStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code >= 128
  );
}

function isIdentPart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return isIdentStart(ch) || (code >= 48 && code <= 57);
}

function isDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return code >= 48 && code <= 57;
}

function isHexDigit(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 70) ||
    (code >= 97 && code <= 102)
  );
}

export function unescapeCppString(rawInner: string): string {
  let out = '';
  for (let i = 0; i < rawInner.length; i++) {
    const ch = rawInner[i];
    if (ch !== '\\' || i + 1 >= rawInner.length) {
      out += ch;
      continue;
    }
    const next = rawInner[i + 1];
    switch (next) {
      case 'n':
        out += '\n';
        i++;
        break;
      case 'r':
        out += '\r';
        i++;
        break;
      case 't':
        out += '\t';
        i++;
        break;
      case '\\':
        out += '\\';
        i++;
        break;
      case '"':
        out += '"';
        i++;
        break;
      case "'":
        out += "'";
        i++;
        break;
      case '0':
        out += '\0';
        i++;
        break;
      case 'x': {
        let hex = '';
        let j = i + 2;
        while (j < rawInner.length && hex.length < 2 && isHexDigit(rawInner[j])) {
          hex += rawInner[j];
          j++;
        }
        if (hex.length > 0) {
          out += String.fromCharCode(parseInt(hex, 16));
          i = j - 1;
        } else {
          out += 'x';
          i++;
        }
        break;
      }
      case 'u': {
        const hex = rawInner.slice(i + 2, i + 6);
        if (hex.length === 4 && /^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 5;
        } else {
          out += 'u';
          i++;
        }
        break;
      }
      default:
        out += next;
        i++;
        break;
    }
  }
  return out;
}

/**
 * Deterministic, non-throwing C++ lexer for Dear ImGui code.
 * Preserves comments and preprocessor directives as tokens so higher-level parsers
 * can inspect markers (e.g. `// CustomCode: ...`, `// textureId: ...`) and reconstruct exact slices.
 */
export function tokenizeCpp(source: string): LexResult {
  const tokens: CppToken[] = [];
  const warnings: LexerWarning[] = [];

  const len = source.length;
  let pos = 0;
  let line = 1;
  let col = 1;

  const advance = (count = 1): void => {
    for (let k = 0; k < count && pos < len; k++) {
      if (source[pos] === '\n') {
        line++;
        col = 1;
      } else {
        col++;
      }
      pos++;
    }
  };

  while (pos < len) {
    const ch = source[pos];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') {
      advance(1);
      continue;
    }

    const start = pos;
    const startLine = line;
    const startCol = col;

    // Preprocessor directive (#include, #define, #pragma, etc.)
    if (ch === '#') {
      while (pos < len) {
        if (source[pos] === '\\' && pos + 1 < len && source[pos + 1] === '\n') {
          advance(2);
          continue;
        }
        if (source[pos] === '\\' && pos + 2 < len && source[pos + 1] === '\r' && source[pos + 2] === '\n') {
          advance(3);
          continue;
        }
        if (source[pos] === '\n') {
          break;
        }
        advance(1);
      }
      const raw = source.slice(start, pos);
      tokens.push({
        kind: 'preprocessor',
        raw,
        value: raw,
        line: startLine,
        col: startCol,
        start,
        end: pos,
      });
      continue;
    }

    // Single-line comment // ...
    if (ch === '/' && pos + 1 < len && source[pos + 1] === '/') {
      advance(2);
      while (pos < len && source[pos] !== '\n') {
        advance(1);
      }
      const raw = source.slice(start, pos);
      tokens.push({
        kind: 'comment',
        raw,
        value: raw.slice(2).trim(),
        line: startLine,
        col: startCol,
        start,
        end: pos,
      });
      continue;
    }

    // Multi-line comment /* ... */
    if (ch === '/' && pos + 1 < len && source[pos + 1] === '*') {
      advance(2);
      let closed = false;
      while (pos < len) {
        if (source[pos] === '*' && pos + 1 < len && source[pos + 1] === '/') {
          advance(2);
          closed = true;
          break;
        }
        advance(1);
      }
      if (!closed) {
        warnings.push({
          line: startLine,
          message: 'Unterminated multi-line comment /* ... */',
        });
      }
      const raw = source.slice(start, pos);
      const inner = closed ? raw.slice(2, -2).trim() : raw.slice(2).trim();
      tokens.push({
        kind: 'comment',
        raw,
        value: inner,
        line: startLine,
        col: startCol,
        start,
        end: pos,
      });
      continue;
    }

    // String literal (including u8"...", L"...", u"...", U"...", and raw R"delim(...)delim")
    let stringPrefixLen = 0;
    let isRawString = false;
    if (ch === '"') {
      stringPrefixLen = 0;
    } else if (
      source.startsWith('u8R"', pos)
    ) {
      stringPrefixLen = 3;
      isRawString = true;
    } else if (
      (ch === 'L' || ch === 'u' || ch === 'U') &&
      source[pos + 1] === 'R' &&
      source[pos + 2] === '"'
    ) {
      stringPrefixLen = 2;
      isRawString = true;
    } else if (ch === 'R' && source[pos + 1] === '"') {
      stringPrefixLen = 1;
      isRawString = true;
    } else if (source.startsWith('u8"', pos)) {
      stringPrefixLen = 2;
    } else if ((ch === 'L' || ch === 'u' || ch === 'U') && source[pos + 1] === '"') {
      stringPrefixLen = 1;
    }

    if (ch === '"' || stringPrefixLen > 0) {
      advance(stringPrefixLen + 1); // skip prefix and opening "
      if (isRawString) {
        const delimStart = pos;
        while (pos < len && source[pos] !== '(' && source[pos] !== '\n') {
          advance(1);
        }
        const delim = source.slice(delimStart, pos);
        if (pos < len && source[pos] === '(') {
          advance(1);
          const contentStart = pos;
          const endSeq = `)${delim}"`;
          const endIdx = source.indexOf(endSeq, pos);
          if (endIdx >= 0) {
            const inner = source.slice(contentStart, endIdx);
            advance(endIdx - pos + endSeq.length);
            tokens.push({
              kind: 'string',
              raw: source.slice(start, pos),
              value: inner,
              line: startLine,
              col: startCol,
              start,
              end: pos,
            });
          } else {
            const inner = source.slice(contentStart);
            advance(len - pos);
            warnings.push({
              line: startLine,
              message: 'Unterminated raw string literal',
            });
            tokens.push({
              kind: 'string',
              raw: source.slice(start, pos),
              value: inner,
              line: startLine,
              col: startCol,
              start,
              end: pos,
            });
          }
          continue;
        }
      } else {
        const innerStart = pos;
        let closed = false;
        while (pos < len) {
          const c = source[pos];
          if (c === '\\' && pos + 1 < len) {
            advance(2);
            continue;
          }
          if (c === '"') {
            closed = true;
            break;
          }
          if (c === '\n') {
            break;
          }
          advance(1);
        }
        const inner = source.slice(innerStart, pos);
        if (closed) {
          advance(1); // consume closing "
        } else {
          warnings.push({
            line: startLine,
            message: 'Unterminated string literal',
          });
        }
        tokens.push({
          kind: 'string',
          raw: source.slice(start, pos),
          value: unescapeCppString(inner),
          line: startLine,
          col: startCol,
          start,
          end: pos,
        });
        continue;
      }
    }

    // Character literal '...'
    if (ch === "'") {
      advance(1);
      const innerStart = pos;
      let closed = false;
      while (pos < len) {
        if (source[pos] === '\\' && pos + 1 < len) {
          advance(2);
          continue;
        }
        if (source[pos] === "'") {
          closed = true;
          break;
        }
        if (source[pos] === '\n') {
          break;
        }
        advance(1);
      }
      const inner = source.slice(innerStart, pos);
      if (closed) {
        advance(1);
      } else {
        warnings.push({
          line: startLine,
          message: 'Unterminated character literal',
        });
      }
      tokens.push({
        kind: 'char',
        raw: source.slice(start, pos),
        value: unescapeCppString(inner),
        line: startLine,
        col: startCol,
        start,
        end: pos,
      });
      continue;
    }

    // Numeric literal (decimal, float, scientific, hex)
    if (isDigit(ch) || (ch === '.' && pos + 1 < len && isDigit(source[pos + 1]))) {
      if (ch === '0' && pos + 1 < len && (source[pos + 1] === 'x' || source[pos + 1] === 'X')) {
        advance(2);
        while (pos < len && (isHexDigit(source[pos]) || source[pos] === "'")) {
          advance(1);
        }
      } else {
        while (pos < len && (isDigit(source[pos]) || source[pos] === "'")) {
          advance(1);
        }
        if (pos < len && source[pos] === '.') {
          advance(1);
          while (pos < len && (isDigit(source[pos]) || source[pos] === "'")) {
            advance(1);
          }
        }
        if (pos < len && (source[pos] === 'e' || source[pos] === 'E')) {
          advance(1);
          if (pos < len && (source[pos] === '+' || source[pos] === '-')) {
            advance(1);
          }
          while (pos < len && isDigit(source[pos])) {
            advance(1);
          }
        }
      }
      // Consume suffixes like f, F, u, U, l, L
      while (pos < len && /[fFuUlL]/.test(source[pos])) {
        advance(1);
      }
      const raw = source.slice(start, pos);
      tokens.push({
        kind: 'number',
        raw,
        value: raw,
        line: startLine,
        col: startCol,
        start,
        end: pos,
      });
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      advance(1);
      while (pos < len && isIdentPart(source[pos])) {
        advance(1);
      }
      const raw = source.slice(start, pos);
      tokens.push({
        kind: 'ident',
        raw,
        value: raw,
        line: startLine,
        col: startCol,
        start,
        end: pos,
      });
      continue;
    }

    // Two-character punctuators
    if (pos + 1 < len) {
      const pair = source.slice(pos, pos + 2);
      if (TWO_CHAR_PUNCTS.has(pair)) {
        advance(2);
        tokens.push({
          kind: 'punct',
          raw: pair,
          value: pair,
          line: startLine,
          col: startCol,
          start,
          end: pos,
        });
        continue;
      }
    }

    // Single-character punctuator / fallback
    advance(1);
    tokens.push({
      kind: 'punct',
      raw: ch,
      value: ch,
      line: startLine,
      col: startCol,
      start,
      end: pos,
    });
  }

  return { tokens, warnings };
}

/**
 * Splits tokens inside `(...)` starting at `openParenIndex` into comma-separated argument slices,
 * ignoring comments and preprocessor tokens inside the argument list.
 */
export function extractCallArgs(
  tokens: readonly CppToken[],
  openParenIndex: number,
): { args: CppToken[][]; closeParenIndex: number; closed: boolean } {
  const args: CppToken[][] = [];
  let current: CppToken[] = [];
  let parenDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;

  for (let i = openParenIndex; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.kind === 'comment' || tok.kind === 'preprocessor') {
      continue;
    }

    if (tok.kind === 'punct') {
      if (tok.value === '(') {
        if (parenDepth === 0) {
          parenDepth = 1;
          continue;
        }
        parenDepth++;
      } else if (tok.value === ')') {
        parenDepth--;
        if (parenDepth === 0) {
          if (current.length > 0 || args.length > 0) {
            args.push(current);
          }
          return { args, closeParenIndex: i, closed: true };
        }
      } else if (tok.value === '{') {
        braceDepth++;
      } else if (tok.value === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (tok.value === '[') {
        bracketDepth++;
      } else if (tok.value === ']') {
        bracketDepth = Math.max(0, bracketDepth - 1);
      } else if (tok.value === ',' && parenDepth === 1 && braceDepth === 0 && bracketDepth === 0) {
        args.push(current);
        current = [];
        continue;
      }
    }

    current.push(tok);
  }

  if (current.length > 0) {
    args.push(current);
  }
  return { args, closeParenIndex: tokens.length - 1, closed: false };
}

/**
 * Finds the matching `}` for a `{` at `openBraceIndex`.
 */
export function findMatchingBrace(
  tokens: readonly CppToken[],
  openBraceIndex: number,
): { closeBraceIndex: number; closed: boolean } {
  let depth = 0;
  for (let i = openBraceIndex; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.kind !== 'punct') continue;
    if (tok.value === '{') {
      depth++;
    } else if (tok.value === '}') {
      depth--;
      if (depth === 0) {
        return { closeBraceIndex: i, closed: true };
      }
    }
  }
  return { closeBraceIndex: tokens.length - 1, closed: false };
}

/**
 * Evaluates a numeric literal token slice (handles optional unary +/-, float suffixes, hex, FLT_MIN).
 */
export function parseNumericExpr(exprTokens: readonly CppToken[]): number | null {
  const clean = exprTokens.filter((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');
  if (clean.length === 0) return null;

  let sign = 1;
  let idx = 0;
  while (idx < clean.length && clean[idx].kind === 'punct' && (clean[idx].value === '+' || clean[idx].value === '-')) {
    if (clean[idx].value === '-') sign = -sign;
    idx++;
  }

  // Handle parenthesized number e.g. (-1.0f)
  if (
    idx < clean.length &&
    clean[idx].kind === 'punct' &&
    clean[idx].value === '(' &&
    clean[clean.length - 1].kind === 'punct' &&
    clean[clean.length - 1].value === ')'
  ) {
    const inner = parseNumericExpr(clean.slice(idx + 1, clean.length - 1));
    return inner === null ? null : sign * inner;
  }

  if (idx !== clean.length - 1) return null;
  const tok = clean[idx];

  if (tok.kind === 'ident') {
    if (tok.value === 'FLT_MIN') return sign * 1.17549435e-38;
    if (tok.value === 'FLT_MAX') return sign * 3.40282347e38;
    return null;
  }

  if (tok.kind !== 'number') return null;

  const rawNoSep = tok.raw.replace(/'/g, '');
  if (/^0[xX]/.test(rawNoSep)) {
    const strippedHex = rawNoSep.replace(/[uUlL]+$/, '');
    const parsed = parseInt(strippedHex, 16);
    return Number.isFinite(parsed) ? sign * parsed : null;
  }

  const stripped = rawNoSep.replace(/[fFuUlL]+$/, '');
  const parsed = Number(stripped);
  return Number.isFinite(parsed) ? sign * parsed : null;
}

/**
 * Evaluates a boolean expression (`true`, `false`, `1`, `0`).
 */
export function parseBoolExpr(exprTokens: readonly CppToken[]): boolean | null {
  const clean = exprTokens.filter((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');
  if (clean.length === 1) {
    if (clean[0].kind === 'ident') {
      if (clean[0].value === 'true') return true;
      if (clean[0].value === 'false') return false;
    }
    if (clean[0].kind === 'number') {
      const n = parseNumericExpr(clean);
      if (n !== null) return n !== 0;
    }
  }
  return null;
}

/**
 * Evaluates one or more adjacent C++ string literals (e.g. `"foo" "bar"` -> `"foobar"`).
 * Returns `null` if the expression is `nullptr`/`NULL`/`0` or not a string literal.
 */
export function parseStringExpr(exprTokens: readonly CppToken[]): string | null {
  const clean = exprTokens.filter((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');
  if (clean.length === 0) return null;
  if (clean.every((t) => t.kind === 'string')) {
    return clean.map((t) => t.value).join('');
  }
  return null;
}

/**
 * Parses `ImVec2(x, y)` or `{ x, y }`.
 */
export function parseImVec2Expr(exprTokens: readonly CppToken[]): { x: number; y: number } | null {
  const clean = exprTokens.filter((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');
  if (clean.length === 0) return null;

  let innerArgs: CppToken[][] | null = null;
  if (
    clean[0].kind === 'ident' &&
    clean[0].value === 'ImVec2' &&
    clean[1]?.kind === 'punct' &&
    clean[1].value === '('
  ) {
    const res = extractCallArgs(clean, 1);
    if (res.closed) innerArgs = res.args;
  } else if (
    clean[0].kind === 'ident' &&
    clean[0].value === 'ImVec2' &&
    clean[1]?.kind === 'punct' &&
    clean[1].value === '{'
  ) {
    innerArgs = splitBraceElements(clean, 1);
  } else if (clean[0].kind === 'punct' && clean[0].value === '{') {
    innerArgs = splitBraceElements(clean, 0);
  }

  if (!innerArgs || innerArgs.length < 2) return null;
  const x = parseNumericExpr(innerArgs[0]);
  const y = parseNumericExpr(innerArgs[1]);
  if (x === null || y === null) return null;
  return { x, y };
}

/**
 * Parses `ImVec4(r, g, b, a)`, `ImColor(r, g, b, a)`, `{ r, g, b, a }`, or `IM_COL32(r, g, b, a)`.
 */
export function parseImVec4Expr(
  exprTokens: readonly CppToken[],
): { r: number; g: number; b: number; a: number } | null {
  const clean = exprTokens.filter((t) => t.kind !== 'comment' && t.kind !== 'preprocessor');
  if (clean.length === 0) return null;

  const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

  if (
    clean[0].kind === 'ident' &&
    clean[0].value === 'IM_COL32' &&
    clean[1]?.kind === 'punct' &&
    clean[1].value === '('
  ) {
    const res = extractCallArgs(clean, 1);
    if (!res.closed || res.args.length < 4) return null;
    const r = parseNumericExpr(res.args[0]);
    const g = parseNumericExpr(res.args[1]);
    const b = parseNumericExpr(res.args[2]);
    const a = parseNumericExpr(res.args[3]);
    if (r === null || g === null || b === null || a === null) return null;
    return {
      r: clamp01(r / 255),
      g: clamp01(g / 255),
      b: clamp01(b / 255),
      a: clamp01(a / 255),
    };
  }

  let innerArgs: CppToken[][] | null = null;
  if (
    clean[0].kind === 'ident' &&
    (clean[0].value === 'ImVec4' || clean[0].value === 'ImColor') &&
    clean[1]?.kind === 'punct' &&
    clean[1].value === '('
  ) {
    const res = extractCallArgs(clean, 1);
    if (res.closed) innerArgs = res.args;
  } else if (
    clean[0].kind === 'ident' &&
    (clean[0].value === 'ImVec4' || clean[0].value === 'ImColor') &&
    clean[1]?.kind === 'punct' &&
    clean[1].value === '{'
  ) {
    innerArgs = splitBraceElements(clean, 1);
  } else if (clean[0].kind === 'punct' && clean[0].value === '{') {
    innerArgs = splitBraceElements(clean, 0);
  }

  if (!innerArgs || innerArgs.length < 3) return null;
  const r = parseNumericExpr(innerArgs[0]);
  const g = parseNumericExpr(innerArgs[1]);
  const b = parseNumericExpr(innerArgs[2]);
  const a = innerArgs.length >= 4 ? parseNumericExpr(innerArgs[3]) : 1;
  if (r === null || g === null || b === null || a === null) return null;

  // Normalize 0..255 if ImColor was passed integer channels > 1
  const scale = clean[0].value === 'ImColor' && (r > 1 || g > 1 || b > 1 || a > 1) ? 255 : 1;
  return {
    r: clamp01(r / scale),
    g: clamp01(g / scale),
    b: clamp01(b / scale),
    a: clamp01(a / scale),
  };
}

/**
 * Splits `{ a, b, c }` starting at `openBraceIndex` into comma-separated token slices.
 */
export function splitBraceElements(
  tokens: readonly CppToken[],
  openBraceIndex: number,
): CppToken[][] | null {
  const result: CppToken[][] = [];
  let current: CppToken[] = [];
  let braceDepth = 0;
  let parenDepth = 0;

  for (let i = openBraceIndex; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.kind === 'comment' || tok.kind === 'preprocessor') continue;

    if (tok.kind === 'punct') {
      if (tok.value === '{') {
        if (braceDepth === 0) {
          braceDepth = 1;
          continue;
        }
        braceDepth++;
      } else if (tok.value === '}') {
        braceDepth--;
        if (braceDepth === 0) {
          if (current.length > 0) {
            result.push(current);
          }
          return result;
        }
      } else if (tok.value === '(') {
        parenDepth++;
      } else if (tok.value === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
      } else if (tok.value === ',' && braceDepth === 1 && parenDepth === 0) {
        result.push(current);
        current = [];
        continue;
      }
    }

    current.push(tok);
  }

  return null;
}
