import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import type { ExportLanguage } from '../codegen';
import type { LiveCodeDiagnostic } from '../codeSync/liveCodeSync';
import type { LineRange } from '../codeSync/sourceMap';
import {
  applyEnterAutoIndent,
  applyTabIndent,
  getLineFromOffset,
  getOffsetForLine,
  groupDiagnosticsByLine,
  TOKEN_COLOR,
  tokenizeLine,
} from './liveCodeEditorUtils';

export interface ScrollToLineRequest {
  line: number;
  seq: number;
  focus?: boolean;
}

export interface LiveCodeEditorProps {
  value: string;
  language: ExportLanguage;
  readOnly: boolean;
  diagnostics: readonly LiveCodeDiagnostic[];
  highlightedRange: LineRange | null;
  scrollToLineRequest?: ScrollToLineRequest | null;
  onChange: (nextValue: string) => void;
  onCursorLineChange?: (line: number | null) => void;
  onFocusChange?: (focused: boolean) => void;
}

const LINE_HEIGHT_PX = 20;
const EDITOR_PAD_TOP_PX = 10;

export const LiveCodeEditor: React.FC<LiveCodeEditorProps> = ({
  value,
  language,
  readOnly,
  diagnostics,
  highlightedRange,
  scrollToLineRequest,
  onChange,
  onCursorLineChange,
  onFocusChange,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const preRef = useRef<HTMLPreElement | null>(null);
  const gutterInnerRef = useRef<HTMLDivElement | null>(null);
  const readOnlyScrollRef = useRef<HTMLDivElement | null>(null);
  const rafSelectionRef = useRef<number | null>(null);

  const [activeLine, setActiveLine] = useState<number | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(true);

  const lines = useMemo(() => value.split('\n'), [value]);
  const tokenizedLines = useMemo(
    () => lines.map((line) => tokenizeLine(line, language)),
    [lines, language],
  );
  const lineDiagnostics = useMemo(
    () => groupDiagnosticsByLine(diagnostics, lines.length),
    [diagnostics, lines.length],
  );

  const errorCount = useMemo(
    () => diagnostics.filter((d) => d.severity === 'error').length,
    [diagnostics],
  );
  const warningCount = useMemo(
    () => diagnostics.filter((d) => d.severity === 'warning').length,
    [diagnostics],
  );

  // Clean up any pending animation frame on unmount
  useEffect(() => {
    return () => {
      if (rafSelectionRef.current !== null) {
        window.cancelAnimationFrame(rafSelectionRef.current);
        rafSelectionRef.current = null;
      }
    };
  }, []);

  const syncScrollPositions = useCallback((scrollTop: number, scrollLeft: number) => {
    if (preRef.current) {
      preRef.current.style.transform = `translate3d(${-scrollLeft}px, ${-scrollTop}px, 0)`;
    }
    if (gutterInnerRef.current) {
      gutterInnerRef.current.style.transform = `translate3d(0, ${-scrollTop}px, 0)`;
    }
  }, []);

  // Re-sync transform offsets whenever content or readOnly mode changes (e.g., scroll clamping)
  useEffect(() => {
    const scroller = readOnly ? readOnlyScrollRef.current : textareaRef.current;
    if (!scroller) return;
    if (readOnly) {
      if (gutterInnerRef.current) {
        gutterInnerRef.current.style.transform = `translate3d(0, ${-scroller.scrollTop}px, 0)`;
      }
    } else {
      syncScrollPositions(scroller.scrollTop, scroller.scrollLeft);
    }
  }, [readOnly, syncScrollPositions, value]);

  const handleTextareaScroll = useCallback(
    (e: React.UIEvent<HTMLTextAreaElement>) => {
      syncScrollPositions(e.currentTarget.scrollTop, e.currentTarget.scrollLeft);
    },
    [syncScrollPositions],
  );

  const handleReadOnlyScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (gutterInnerRef.current) {
        gutterInnerRef.current.style.transform = `translate3d(0, ${-e.currentTarget.scrollTop}px, 0)`;
      }
    },
    [],
  );

  const updateCursorLine = useCallback(
    (offset: number, textValue: string) => {
      const line = getLineFromOffset(textValue, offset);
      setActiveLine(line);
      onCursorLineChange?.(line);
    },
    [onCursorLineChange],
  );

  const scrollToLine = useCallback(
    (line: number, shouldFocus = false) => {
      const clampedLine = Math.max(1, Math.min(lines.length, line));
      const scroller = readOnly ? readOnlyScrollRef.current : textareaRef.current;
      if (scroller) {
        const lineTop = EDITOR_PAD_TOP_PX + (clampedLine - 1) * LINE_HEIGHT_PX;
        const targetTop = Math.max(0, lineTop - Math.floor(scroller.clientHeight / 3));
        scroller.scrollTop = targetTop;
        if (!readOnly) {
          syncScrollPositions(scroller.scrollTop, scroller.scrollLeft);
        } else if (gutterInnerRef.current) {
          gutterInnerRef.current.style.transform = `translate3d(0, ${-scroller.scrollTop}px, 0)`;
        }
      }

      if (shouldFocus && !readOnly && textareaRef.current) {
        const offset = getOffsetForLine(value, clampedLine);
        const ta = textareaRef.current;
        ta.focus();
        ta.setSelectionRange(offset, offset);
        setActiveLine(clampedLine);
        onCursorLineChange?.(clampedLine);
      }
    },
    [lines.length, onCursorLineChange, readOnly, syncScrollPositions, value],
  );

  // Respond to external scroll requests (e.g. clicking a node on ViewportCanvas / LeftSidebar)
  useEffect(() => {
    if (!scrollToLineRequest) return;
    if (isFocused && !scrollToLineRequest.focus) return;
    scrollToLine(scrollToLineRequest.line, Boolean(scrollToLineRequest.focus));
  }, [isFocused, scrollToLine, scrollToLineRequest]);

  const scheduleSelection = useCallback((start: number, end: number) => {
    if (rafSelectionRef.current !== null) {
      window.cancelAnimationFrame(rafSelectionRef.current);
    }
    rafSelectionRef.current = window.requestAnimationFrame(() => {
      rafSelectionRef.current = null;
      const ta = textareaRef.current;
      if (!ta) return;
      ta.setSelectionRange(start, end);
      syncScrollPositions(ta.scrollTop, ta.scrollLeft);
    });
  }, [syncScrollPositions]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (readOnly) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        e.currentTarget.blur();
        return;
      }

      if (e.key === 'Tab') {
        e.preventDefault();
        const ta = e.currentTarget;
        const result = applyTabIndent(value, ta.selectionStart, ta.selectionEnd, e.shiftKey, 2);
        onChange(result.value);
        updateCursorLine(result.selectionStart, result.value);
        scheduleSelection(result.selectionStart, result.selectionEnd);
        return;
      }

      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const ta = e.currentTarget;
        const result = applyEnterAutoIndent(value, ta.selectionStart, ta.selectionEnd);
        onChange(result.value);
        updateCursorLine(result.selectionStart, result.value);
        scheduleSelection(result.selectionStart, result.selectionEnd);
      }
    },
    [onChange, readOnly, scheduleSelection, updateCursorLine, value],
  );

  const handleTextareaChange = useCallback(
    (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      if (readOnly) return;
      const nextVal = e.target.value;
      const caret = e.target.selectionStart;
      onChange(nextVal);
      updateCursorLine(caret, nextVal);
    },
    [onChange, readOnly, updateCursorLine],
  );

  const handleSelectionEvent = useCallback(
    (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
      if (readOnly) return;
      updateCursorLine(e.currentTarget.selectionStart, e.currentTarget.value);
    },
    [readOnly, updateCursorLine],
  );

  const handleFocus = useCallback(
    (e: React.FocusEvent<HTMLTextAreaElement>) => {
      setIsFocused(true);
      onFocusChange?.(true);
      updateCursorLine(e.currentTarget.selectionStart, e.currentTarget.value);
    },
    [onFocusChange, updateCursorLine],
  );

  const handleBlur = useCallback(() => {
    setIsFocused(false);
    setActiveLine(null);
    onFocusChange?.(false);
    onCursorLineChange?.(null);
  }, [onCursorLineChange, onFocusChange]);

  const isLineInHighlightedRange = (lineNum: number): boolean => {
    if (!highlightedRange) return false;
    return lineNum >= highlightedRange.startLine && lineNum <= highlightedRange.endLine;
  };

  const renderLinesNodes = () =>
    tokenizedLines.map((tokens, idx) => {
      const lineNum = idx + 1;
      const diagGroup = lineDiagnostics.get(lineNum);
      const inNodeRange = isLineInHighlightedRange(lineNum);
      const isActive = isFocused && activeLine === lineNum;
      const lineClass = [
        'live-code-line',
        inNodeRange ? 'live-code-line-node-range' : '',
        isActive ? 'live-code-line-active' : '',
        diagGroup?.severity === 'error'
          ? 'live-code-line-error'
          : diagGroup?.severity === 'warning'
          ? 'live-code-line-warning'
          : '',
      ]
        .filter(Boolean)
        .join(' ');

      return (
        <div key={idx} className={lineClass} data-line-number={lineNum}>
          {tokens.length === 0 ? (
            <span>{'\u00A0'}</span>
          ) : (
            tokens.map((tok, tIdx) => (
              <span key={tIdx} style={{ color: TOKEN_COLOR[tok.kind] }}>
                {tok.text}
              </span>
            ))
          )}
        </div>
      );
    });

  return (
    <div
      data-testid="cpp-code-preview"
      data-language={language}
      data-readonly={readOnly ? 'true' : 'false'}
      className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden"
      style={{ backgroundColor: 'var(--studio-bg-canvas)' }}
    >
      {/* Editor Surface: Gutter + Synchronized Backdrop/Textarea */}
      <div className="relative flex-1 flex min-h-0 min-w-0 overflow-hidden">
        {/* Line Numbers & Diagnostic Gutter */}
        <div
          aria-hidden="true"
          className="live-code-gutter select-none shrink-0 font-mono-tabular"
        >
          <div ref={gutterInnerRef} className="live-code-gutter-inner">
            {lines.map((_, idx) => {
              const lineNum = idx + 1;
              const diagGroup = lineDiagnostics.get(lineNum);
              const inNodeRange = isLineInHighlightedRange(lineNum);
              const isActive = isFocused && activeLine === lineNum;

              return (
                <div
                  key={idx}
                  className={[
                    'live-code-gutter-row',
                    inNodeRange ? 'live-code-gutter-node-range' : '',
                    isActive ? 'live-code-gutter-active' : '',
                    diagGroup?.severity === 'error'
                      ? 'live-code-gutter-error'
                      : diagGroup?.severity === 'warning'
                      ? 'live-code-gutter-warning'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  title={diagGroup ? diagGroup.items.map((d) => d.message).join('\n') : undefined}
                >
                  <span className="live-code-gutter-marker">
                    {diagGroup && (
                      <span
                        className={
                          diagGroup.severity === 'error'
                            ? 'live-code-dot-error'
                            : 'live-code-dot-warning'
                        }
                      />
                    )}
                  </span>
                  <span className="live-code-gutter-num">{lineNum}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Code Surface */}
        {readOnly ? (
          <div
            ref={readOnlyScrollRef}
            onScroll={handleReadOnlyScroll}
            className="live-code-readonly-scroll flex-1 min-w-0 studio-scroll"
          >
            <pre data-testid="live-cpp-pre" className="live-code-layer live-code-pre-readonly">
              {renderLinesNodes()}
            </pre>
          </div>
        ) : (
          <div className="relative flex-1 min-w-0 min-h-0 overflow-hidden">
            {/* Synchronized Syntax Highlighting Layer */}
            <div aria-hidden="true" className="live-code-backdrop">
              <pre
                ref={preRef}
                data-testid="live-cpp-pre"
                className="live-code-layer live-code-pre"
              >
                {renderLinesNodes()}
              </pre>
            </div>

            {/* Transparent Interactive Textarea Overlay */}
            <textarea
              ref={textareaRef}
              aria-label="Live C++17 Code Editor"
              data-testid="live-cpp-textarea"
              value={value}
              onChange={handleTextareaChange}
              onKeyDown={handleKeyDown}
              onKeyUp={handleSelectionEvent}
              onClick={handleSelectionEvent}
              onSelect={handleSelectionEvent}
              onScroll={handleTextareaScroll}
              onFocus={handleFocus}
              onBlur={handleBlur}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              wrap="off"
              className="live-code-layer live-code-textarea studio-scroll"
            />
          </div>
        )}
      </div>

      {/* Clickable Diagnostics Bar */}
      {diagnostics.length > 0 && (
        <div
          data-testid="code-diagnostics-bar"
          className="border-t shrink-0"
          style={{
            backgroundColor: 'var(--studio-surface-1)',
            borderColor: 'var(--studio-border-subtle)',
          }}
        >
          <button
            type="button"
            onClick={() => setDiagnosticsExpanded((prev) => !prev)}
            aria-expanded={diagnosticsExpanded}
            className="w-full flex items-center justify-between gap-2 px-3 h-7 text-[11px] bg-transparent border-0 cursor-pointer"
            style={{ color: 'var(--studio-text-secondary)' }}
          >
            <span className="flex items-center gap-3">
              {errorCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 font-medium"
                  style={{ color: 'var(--studio-error-fg)' }}
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {errorCount} {errorCount === 1 ? 'Error' : 'Errors'}
                  </span>
                </span>
              )}
              {warningCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 font-medium"
                  style={{ color: 'var(--studio-warning-fg)' }}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {warningCount} {warningCount === 1 ? 'Warning' : 'Warnings'}
                  </span>
                </span>
              )}
            </span>
            <span className="inline-flex items-center gap-1 text-[10px]">
              <span>{diagnosticsExpanded ? 'Hide' : 'Show'}</span>
              {diagnosticsExpanded ? (
                <ChevronDown className="w-3 h-3" />
              ) : (
                <ChevronUp className="w-3 h-3" />
              )}
            </span>
          </button>

          {diagnosticsExpanded && (
            <div
              role="list"
              aria-label="C++ diagnostics"
              className="max-h-24 overflow-y-auto studio-scroll border-t divide-y"
              style={{ borderColor: 'var(--studio-border-subtle)' }}
            >
              {diagnostics.map((diag, idx) => (
                <button
                  key={`${diag.code}_${diag.line}_${idx}`}
                  type="button"
                  role="listitem"
                  onClick={() => scrollToLine(diag.line, !readOnly)}
                  className="w-full flex items-center gap-2 px-3 py-1 text-left text-[11px] bg-transparent border-0 cursor-pointer hover:bg-white/5 transition-colors"
                  style={{
                    color:
                      diag.severity === 'error'
                        ? 'var(--studio-error-fg)'
                        : 'var(--studio-warning-fg)',
                    borderColor: 'var(--studio-border-subtle)',
                  }}
                >
                  {diag.severity === 'error' ? (
                    <AlertCircle className="w-3 h-3 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-3 h-3 shrink-0" />
                  )}
                  <span className="font-mono-tabular shrink-0 opacity-85">
                    Ln {diag.line}
                  </span>
                  <span className="truncate" style={{ color: 'var(--studio-text-primary)' }}>
                    {diag.message}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
