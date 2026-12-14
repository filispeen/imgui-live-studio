const CPP_RESERVED_KEYWORDS: ReadonlySet<string> = new Set([
  'alignas', 'alignof', 'and', 'and_eq', 'asm', 'auto', 'bitand', 'bitor', 'bool',
  'break', 'case', 'catch', 'char', 'char16_t', 'char32_t', 'class', 'compl', 'const',
  'constexpr', 'const_cast', 'continue', 'decltype', 'default', 'delete', 'do', 'double',
  'dynamic_cast', 'else', 'enum', 'explicit', 'export', 'extern', 'false', 'float', 'for',
  'friend', 'goto', 'if', 'inline', 'int', 'long', 'mutable', 'namespace', 'new', 'noexcept',
  'not', 'not_eq', 'nullptr', 'operator', 'or', 'or_eq', 'private', 'protected', 'public',
  'register', 'reinterpret_cast', 'return', 'short', 'signed', 'sizeof', 'static',
  'static_assert', 'static_cast', 'struct', 'switch', 'template', 'this', 'thread_local',
  'throw', 'true', 'try', 'typedef', 'typeid', 'typename', 'union', 'unsigned', 'using',
  'virtual', 'void', 'volatile', 'wchar_t', 'while', 'xor', 'xor_eq',
]);

/**
 * Escapes arbitrary strings (including quotes, backslashes, newlines, tabs)
 * into a safe C++17 string literal body.
 */
export function escapeCppStringContent(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    switch (ch) {
      case '\\':
        out += '\\\\';
        break;
      case '"':
        out += '\\"';
        break;
      case '\n':
        out += '\\n';
        break;
      case '\r':
        out += '\\r';
        break;
      case '\t':
        out += '\\t';
        break;
      case '\0':
        out += '\\0';
        break;
      default:
        out += ch;
        break;
    }
  }
  return out;
}

/**
 * Formats a C++17 string literal. Uses u8"..." when non-ASCII characters (e.g. Cyrillic)
 * are present, or standard "..." for pure ASCII.
 */
export function formatCppLiteral(raw: string): string {
  const escaped = escapeCppStringContent(raw);
  const hasNonAscii = /[^\x20-\x7E]/.test(raw);
  return hasNonAscii ? `u8"${escaped}"` : `"${escaped}"`;
}

/**
 * Sanitizes any string into a valid, readable C++17 identifier.
 */
export function sanitizeCppIdentifier(raw: string, fallback = 'item'): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');

  let candidate = cleaned.length > 0 ? cleaned : fallback;
  if (/^[0-9]/.test(candidate)) {
    candidate = `v_${candidate}`;
  }
  if (CPP_RESERVED_KEYWORDS.has(candidate)) {
    candidate = `${candidate}_val`;
  }
  return candidate;
}

/**
 * Resolves Dear ImGui ID collisions within a single window scope by appending `##<unique_id>`
 * whenever the same visible label appears more than once.
 */
export class WindowLabelDeduplicator {
  private readonly seenCounts = new Map<string, number>();

  public resolve(label: string, nodeId: string): string {
    // If user explicitly supplied a ## suffix, keep it unique only if exact string repeats
    const count = this.seenCounts.get(label) ?? 0;
    this.seenCounts.set(label, count + 1);
    if (count === 0) {
      return label;
    }
    const suffix = sanitizeCppIdentifier(nodeId, `id_${count}`);
    if (label.includes('##')) {
      return `${label}_${suffix}`;
    }
    return `${label}##${suffix}`;
  }
}

export function formatFloat(value: number): string {
  if (!Number.isFinite(value)) return '0.0f';
  const rounded = Number(value.toFixed(3));
  const str = String(rounded);
  return str.includes('.') ? `${str}f` : `${str}.0f`;
}

/**
 * Sanitizes arbitrary text for inclusion inside a single-line C++ `//` comment.
 */
export function sanitizeCppComment(raw: string): string {
  return raw.replace(/[\r\n]+/g, ' ').trim();
}
