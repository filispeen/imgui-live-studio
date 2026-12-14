import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Code2, Copy, Download } from 'lucide-react';
import type { CppGeneratorOptions } from '../codegen/cppGenerator';

export interface CodeDrawerProps {
  code: string;
  options: CppGeneratorOptions;
  isOpen: boolean;
  onToggleOpen: () => void;
  onChangeOptions: (patch: Partial<CppGeneratorOptions>) => void;
  onDownloadCpp: () => void;
  onNotify: (message: string) => void;
}

interface Token {
  kind: 'plain' | 'comment' | 'preproc' | 'string' | 'keyword' | 'type' | 'func' | 'number';
  text: string;
}

const CPP_KEYWORDS = new Set([
  'inline',
  'void',
  'struct',
  'if',
  'else',
  'static',
  'const',
  'true',
  'false',
  'nullptr',
  'sizeof',
  'static_cast',
  'bool',
  'int',
  'float',
  'char',
]);

const CPP_TYPES = new Set([
  'ImGui',
  'ImGuiStyle',
  'ImVec2',
  'ImVec4',
  'AppState',
  'std',
  'array',
]);

const TOKEN_COLOR: Record<Token['kind'], string> = {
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
function tokenizeCppLine(line: string): Token[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//')) {
    return [{ kind: 'comment', text: line }];
  }
  if (trimmed.startsWith('#')) {
    return [{ kind: 'preproc', text: line }];
  }

  const tokens: Token[] = [];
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
    } else if (CPP_TYPES.has(text) || text.startsWith('ImGuiCol_') || text.startsWith('ImGuiWindowFlags_') || text.startsWith('ImGuiTableFlags_') || text.startsWith('ImGuiTreeNodeFlags_') || text.startsWith('ImGuiChildFlags_') || text.startsWith('ImGuiCond_')) {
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

export const CodeDrawer: React.FC<CodeDrawerProps> = ({
  code,
  options,
  isOpen,
  onToggleOpen,
  onChangeOptions,
  onDownloadCpp,
  onNotify,
}) => {
  const [copied, setCopied] = useState(false);

  const lines = useMemo(() => code.split('\n'), [code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      onNotify('Copied C++17 code to clipboard');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Clipboard access blocked — select code or download .cpp');
    }
  };

  return (
    <section
      aria-label="Live C++17 Code Preview"
      className="flex flex-col border-t shrink-0"
      style={{
        height: isOpen ? 'var(--code-drawer-height)' : '36px',
        backgroundColor: 'var(--studio-surface-1)',
        borderColor: 'var(--studio-border-subtle)',
      }}
    >
      {/* Drawer Header */}
      <div
        className="flex items-center justify-between gap-4 px-3 h-9 border-b shrink-0"
        style={{ borderColor: isOpen ? 'var(--studio-border-subtle)' : 'transparent' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onToggleOpen}
            aria-expanded={isOpen}
            className="flex items-center gap-1.5 text-xs font-semibold bg-transparent border-0 p-0 cursor-pointer whitespace-nowrap"
            style={{ color: 'var(--studio-text-primary)' }}
          >
            {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            <Code2 className="w-3.5 h-3.5" />
            <span>C++17 Output</span>
          </button>
          <span aria-hidden="true" style={{ color: 'var(--studio-border-strong)' }}>·</span>
          <span className="font-mono-tabular text-[11px] whitespace-nowrap" style={{ color: 'var(--studio-text-muted)' }}>
            {lines.length} lines
          </span>
        </div>

        {/* Section toggles & actions */}
        <div className="flex items-center gap-3 shrink-0">
          {isOpen && (
            <div className="flex items-center gap-3 text-xs" style={{ color: 'var(--studio-text-secondary)' }}>
              <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={options.includeState}
                  onChange={(e) => onChangeOptions({ includeState: e.target.checked })}
                />
                <span>State</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={options.includeStyle}
                  onChange={(e) => onChangeOptions({ includeStyle: e.target.checked })}
                />
                <span>Style</span>
              </label>
              {options.includeStyle && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={options.includeAllStyleFields}
                    onChange={(e) => onChangeOptions({ includeAllStyleFields: e.target.checked })}
                  />
                  <span>Full Style</span>
                </label>
              )}
              <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={options.includeRenderFn}
                  onChange={(e) => onChangeOptions({ includeRenderFn: e.target.checked })}
                />
                <span>RenderUI</span>
              </label>
            </div>
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopy}
              className="studio-secondary-btn h-6 px-2 text-xs flex items-center gap-1 whitespace-nowrap"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copied ? 'Copied' : 'Copy C++'}</span>
            </button>
            <button
              type="button"
              onClick={onDownloadCpp}
              className="studio-secondary-btn h-6 px-2 text-xs flex items-center gap-1 whitespace-nowrap"
            >
              <Download className="w-3 h-3" />
              <span>Download .cpp</span>
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Code Surface */}
      {isOpen && (
        <div
          data-testid="cpp-code-preview"
          className="flex-1 overflow-auto studio-scroll px-3 py-2 font-mono-tabular text-xs leading-5"
          style={{ backgroundColor: 'var(--studio-bg-canvas)' }}
        >
          <pre className="m-0">
            <code>
              {lines.map((line, idx) => (
                <div key={idx} className="flex">
                  <span
                    className="select-none w-9 pr-3 text-right shrink-0"
                    style={{ color: 'var(--studio-text-muted)' }}
                  >
                    {idx + 1}
                  </span>
                  <span className="whitespace-pre">
                    {tokenizeCppLine(line).map((tok, tIdx) => (
                      <span key={tIdx} style={{ color: TOKEN_COLOR[tok.kind] }}>
                        {tok.text}
                      </span>
                    ))}
                  </span>
                </div>
              ))}
            </code>
          </pre>
        </div>
      )}
    </section>
  );
};
