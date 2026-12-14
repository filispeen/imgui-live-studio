import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Code2, Copy, Download } from 'lucide-react';
import {
  type CodeGeneratorOptions,
  EXPORT_LANGUAGES,
  type ExportLanguage,
  getExportLanguageMeta,
} from '../codegen';
import { isTauriRuntime } from '../platform/runtime';

export interface CodeDrawerProps {
  code: string;
  language: ExportLanguage;
  options: CodeGeneratorOptions;
  isOpen: boolean;
  onToggleOpen: () => void;
  onChangeLanguage: (language: ExportLanguage) => void;
  onChangeOptions: (patch: Partial<CodeGeneratorOptions>) => void;
  onDownloadCode: () => void;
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
  'ImTextureID',
  'AppState',
  'std',
  'array',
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
function tokenizeRustLine(line: string): Token[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//')) {
    return [{ kind: 'comment', text: line }];
  }
  if (trimmed.startsWith('#[')) {
    return [{ kind: 'preproc', text: line }];
  }

  const tokens: Token[] = [];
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
function tokenizePythonLine(line: string): Token[] {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('#')) {
    return [{ kind: 'comment', text: line }];
  }
  if (trimmed.startsWith('@')) {
    return [{ kind: 'preproc', text: line }];
  }

  const tokens: Token[] = [];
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

function tokenizeLine(line: string, language: ExportLanguage): Token[] {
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

export const CodeDrawer: React.FC<CodeDrawerProps> = ({
  code,
  language,
  options,
  isOpen,
  onToggleOpen,
  onChangeLanguage,
  onChangeOptions,
  onDownloadCode,
  onNotify,
}) => {
  const [copied, setCopied] = useState(false);

  const lines = useMemo(() => code.split('\n'), [code]);
  const langMeta = getExportLanguageMeta(language);
  const nativeDesktop = isTauriRuntime();

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      onNotify(`Copied ${langMeta.shortLabel} code to clipboard`);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify(`Clipboard access blocked — select code or download .${langMeta.extension}`);
    }
  };

  return (
    <section
      aria-label={`Live ${langMeta.label} Code Preview`}
      className="flex flex-col border-t shrink-0 min-w-0"
      style={{
        height: isOpen ? 'var(--code-drawer-height)' : '36px',
        backgroundColor: 'var(--studio-surface-1)',
        borderColor: 'var(--studio-border-subtle)',
      }}
    >
      {/* Drawer Header */}
      <div
        className="flex items-center justify-between gap-2 px-3 h-9 border-b shrink-0 overflow-x-auto studio-scroll"
        style={{ borderColor: isOpen ? 'var(--studio-border-subtle)' : 'transparent' }}
      >
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <button
            type="button"
            onClick={onToggleOpen}
            aria-expanded={isOpen}
            className="flex items-center gap-1.5 text-xs font-semibold bg-transparent border-0 p-0 cursor-pointer whitespace-nowrap"
            style={{ color: 'var(--studio-text-primary)' }}
          >
            {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            <Code2 className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Code</span>
          </button>

          {/* Language Switcher Tabs */}
          <div
            role="tablist"
            aria-label="Export language"
            className="flex items-center p-0.5 rounded border shrink-0"
            style={{
              backgroundColor: 'var(--studio-surface-2)',
              borderColor: 'var(--studio-border-subtle)',
            }}
          >
            {EXPORT_LANGUAGES.map((item) => {
              const active = item.id === language;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onChangeLanguage(item.id)}
                  className="px-2 h-5 text-[11px] font-medium rounded-xs whitespace-nowrap cursor-pointer transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--studio-accent-subtle)' : 'transparent',
                    color: active ? 'var(--studio-text-primary)' : 'var(--studio-text-secondary)',
                  }}
                >
                  {item.shortLabel}
                </button>
              );
            })}
          </div>

          <span
            className="hidden xl:inline font-mono-tabular text-[11px] whitespace-nowrap"
            style={{ color: 'var(--studio-text-muted)' }}
          >
            {lines.length} lines
          </span>
        </div>

        {/* Section toggles & actions */}
        <div className="flex items-center gap-2 shrink-0">
          {isOpen && (
            <div
              className="hidden xl:flex items-center gap-2.5 text-xs"
              style={{ color: 'var(--studio-text-secondary)' }}
            >
              <label className="inline-flex items-center gap-1 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={options.includeState}
                  onChange={(e) => onChangeOptions({ includeState: e.target.checked })}
                />
                <span>State</span>
              </label>
              <label className="inline-flex items-center gap-1 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={options.includeStyle}
                  onChange={(e) => onChangeOptions({ includeStyle: e.target.checked })}
                />
                <span>Style</span>
              </label>
              {options.includeStyle && (
                <label className="inline-flex items-center gap-1 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={options.includeAllStyleFields}
                    onChange={(e) => onChangeOptions({ includeAllStyleFields: e.target.checked })}
                  />
                  <span>Full Style</span>
                </label>
              )}
              <label className="inline-flex items-center gap-1 cursor-pointer whitespace-nowrap">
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
              aria-label={`Copy ${langMeta.shortLabel}`}
              title={`Copy ${langMeta.label} to clipboard`}
              className="studio-secondary-btn h-6 px-2 text-xs flex items-center gap-1 whitespace-nowrap"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>
                {copied ? (
                  'Copied'
                ) : (
                  <>
                    Copy<span className="hidden lg:inline"> {langMeta.shortLabel}</span>
                  </>
                )}
              </span>
            </button>
            <button
              type="button"
              onClick={onDownloadCode}
              aria-label={`${nativeDesktop ? 'Save' : 'Download'} .${langMeta.extension}`}
              title={`${nativeDesktop ? 'Save' : 'Download'} .${langMeta.extension}`}
              className="studio-secondary-btn h-6 px-2 text-xs flex items-center gap-1 whitespace-nowrap"
            >
              <Download className="w-3 h-3" />
              <span>
                <span className="hidden lg:inline">{nativeDesktop ? 'Save ' : 'Download '}</span>
                .{langMeta.extension}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Code Surface */}
      {isOpen && (
        <div
          data-testid="cpp-code-preview"
          data-language={language}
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
                    {tokenizeLine(line, language).map((tok, tIdx) => (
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
