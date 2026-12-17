import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Download,
  Lock,
  PanelBottom,
  PanelRight,
  PencilLine,
  Play,
  RefreshCw,
} from 'lucide-react';
import {
  type CodeGeneratorOptions,
  EXPORT_LANGUAGES,
  type ExportLanguage,
  getExportLanguageMeta,
} from '../codegen';
import type { LiveCodeDiagnostic } from '../codeSync/liveCodeSync';
import type { LineRange } from '../codeSync/sourceMap';
import { isTauriRuntime } from '../platform/runtime';
import { LiveCodeEditor, type ScrollToLineRequest } from './LiveCodeEditor';

export type CodeSyncStatus = 'synced' | 'editing' | 'error' | 'out_of_sync';
export type CodeDrawerLayout = 'bottom' | 'right';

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
  /** Live C++ editing props */
  liveEditEnabled?: boolean;
  onToggleLiveEdit?: (enabled: boolean) => void;
  syncStatus?: CodeSyncStatus;
  diagnostics?: readonly LiveCodeDiagnostic[];
  sizeExceeded?: boolean;
  highlightedRange?: LineRange | null;
  scrollToLineRequest?: ScrollToLineRequest | null;
  hasConflict?: boolean;
  onCodeChange?: (nextCode: string) => void;
  onManualApply?: () => void;
  onResolveConflict?: (choice: 'canvas' | 'draft') => void;
  onCursorLineChange?: (line: number | null) => void;
  onEditorFocusChange?: (focused: boolean) => void;
  /** Dockable & resizable layout props */
  layout?: CodeDrawerLayout;
  effectiveLayout?: CodeDrawerLayout;
  panelSize?: number;
  canUseRightSplit?: boolean;
  onChangeLayout?: (layout: CodeDrawerLayout) => void;
  onResizeStart?: (e: React.PointerEvent<HTMLDivElement>) => void;
}

const EMPTY_DIAGNOSTICS: readonly LiveCodeDiagnostic[] = [];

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
  liveEditEnabled = true,
  onToggleLiveEdit,
  syncStatus = 'synced',
  diagnostics = EMPTY_DIAGNOSTICS,
  sizeExceeded = false,
  highlightedRange = null,
  scrollToLineRequest = null,
  hasConflict = false,
  onCodeChange,
  onManualApply,
  onResolveConflict,
  onCursorLineChange,
  onEditorFocusChange,
  layout = 'bottom',
  effectiveLayout = 'bottom',
  panelSize,
  canUseRightSplit = true,
  onChangeLayout,
  onResizeStart,
}) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const lineCount = useMemo(() => code.split('\n').length, [code]);
  const langMeta = getExportLanguageMeta(language);
  const nativeDesktop = isTauriRuntime();
  const isCpp = language === 'cpp';
  const isReadOnly = !isCpp;
  const isRightSplit = effectiveLayout === 'right' && isOpen;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      onNotify(`Copied ${langMeta.shortLabel} code to clipboard`);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    } catch {
      onNotify(`Clipboard access blocked — select code or download .${langMeta.extension}`);
    }
  };

  const renderStatusIndicator = () => {
    if (!isCpp) {
      return (
        <span
          data-testid="code-readonly-badge"
          className="inline-flex items-center gap-1 px-1.5 h-5 rounded-xs border text-[11px] whitespace-nowrap shrink-0"
          style={{
            backgroundColor: 'var(--studio-surface-2)',
            borderColor: 'var(--studio-border-subtle)',
            color: 'var(--studio-text-secondary)',
          }}
        >
          <Lock className="w-3 h-3 shrink-0" />
          <span>Read-only preview (switch to C++17 to live edit)</span>
        </span>
      );
    }

    if (syncStatus === 'error') {
      return (
        <span
          data-testid="code-sync-status"
          data-sync-status="error"
          className="inline-flex items-center gap-1 px-1.5 h-5 rounded-xs border text-[11px] font-medium whitespace-nowrap shrink-0"
          style={{
            backgroundColor: 'var(--studio-error-bg)',
            borderColor: 'var(--studio-error-border)',
            color: 'var(--studio-error-fg)',
          }}
        >
          <AlertCircle className="w-3 h-3 shrink-0" />
          <span>
            {sizeExceeded
              ? 'Buffer > 512 KB — sync paused'
              : 'Parse error — showing last valid preview'}
          </span>
        </span>
      );
    }

    if (syncStatus === 'out_of_sync') {
      return (
        <span
          data-testid="code-sync-status"
          data-sync-status="out_of_sync"
          className="inline-flex items-center gap-1 px-1.5 h-5 rounded-xs border text-[11px] font-medium whitespace-nowrap shrink-0"
          style={{
            backgroundColor: 'var(--studio-warning-bg)',
            borderColor: 'var(--studio-warning-border)',
            color: 'var(--studio-warning-fg)',
          }}
        >
          <AlertTriangle className="w-3 h-3 shrink-0" />
          <span>Out of sync</span>
        </span>
      );
    }

    if (syncStatus === 'editing') {
      return (
        <span
          data-testid="code-sync-status"
          data-sync-status="editing"
          className="inline-flex items-center gap-1 px-1.5 h-5 rounded-xs border text-[11px] font-medium whitespace-nowrap shrink-0"
          style={{
            backgroundColor: 'var(--studio-info-bg)',
            borderColor: 'var(--studio-info-border)',
            color: 'var(--studio-info-fg)',
          }}
        >
          <PencilLine className="w-3 h-3 shrink-0" />
          <span>Editing...</span>
        </span>
      );
    }

    return (
      <span
        data-testid="code-sync-status"
        data-sync-status="synced"
        className="inline-flex items-center gap-1 px-1.5 h-5 rounded-xs border text-[11px] font-medium whitespace-nowrap shrink-0"
        style={{
          backgroundColor: 'var(--studio-success-bg)',
          borderColor: 'var(--studio-success-border)',
          color: 'var(--studio-success-fg)',
        }}
      >
        <CheckCircle2 className="w-3 h-3 shrink-0" />
        <span>Synced</span>
      </span>
    );
  };

  const containerStyle: React.CSSProperties = isRightSplit
    ? {
        width: `${panelSize ?? 440}px`,
        backgroundColor: 'var(--studio-surface-1)',
        borderColor: 'var(--studio-border-subtle)',
      }
    : {
        height: isOpen ? (panelSize ? `${panelSize}px` : 'var(--code-drawer-height)') : '36px',
        backgroundColor: 'var(--studio-surface-1)',
        borderColor: 'var(--studio-border-subtle)',
      };

  return (
    <section
      aria-label={`Live ${langMeta.label} Code Editor`}
      data-testid="code-drawer"
      data-layout={effectiveLayout}
      className={`relative flex flex-col shrink-0 min-w-0 min-h-0 ${
        isRightSplit ? 'border-l h-full' : 'border-t'
      }`}
      style={containerStyle}
    >
      {/* Drag Resize Handle */}
      {isOpen && onResizeStart && (
        <div
          role="separator"
          aria-orientation={isRightSplit ? 'vertical' : 'horizontal'}
          aria-label={isRightSplit ? 'Resize code panel width' : 'Resize code drawer height'}
          data-testid="code-drawer-resize-handle"
          onPointerDown={onResizeStart}
          className={
            isRightSplit ? 'code-drawer-resize-handle-col' : 'code-drawer-resize-handle-row'
          }
        />
      )}

      {/* Drawer Header */}
      {isRightSplit ? (
        <div
          className="flex flex-col border-b shrink-0"
          style={{ borderColor: 'var(--studio-border-subtle)' }}
        >
          {/* Row 1: Title, Language Tabs, Dock Switcher, Copy/Download */}
          <div className="flex items-center justify-between gap-1.5 px-2.5 h-9 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={onToggleOpen}
                aria-expanded={isOpen}
                title="Collapse code panel"
                className="flex items-center gap-1 text-xs font-semibold bg-transparent border-0 p-0 cursor-pointer whitespace-nowrap shrink-0"
                style={{ color: 'var(--studio-text-primary)' }}
              >
                <ChevronDown className="w-3.5 h-3.5" />
                <Code2 className="w-3.5 h-3.5" />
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
                      className="px-1.5 h-5 text-[11px] font-medium rounded-xs whitespace-nowrap cursor-pointer transition-colors"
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
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {onChangeLayout && (
                <div
                  className="flex items-center p-0.5 rounded border shrink-0"
                  style={{
                    backgroundColor: 'var(--studio-surface-2)',
                    borderColor: 'var(--studio-border-subtle)',
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onChangeLayout('bottom')}
                    aria-pressed={layout === 'bottom'}
                    aria-label="Dock code panel at bottom"
                    title="Bottom Drawer"
                    className="p-1 rounded-xs cursor-pointer transition-colors"
                    style={{
                      backgroundColor: layout === 'bottom' ? 'var(--studio-accent-subtle)' : 'transparent',
                      color:
                        layout === 'bottom'
                          ? 'var(--studio-text-primary)'
                          : 'var(--studio-text-secondary)',
                    }}
                  >
                    <PanelBottom className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onChangeLayout('right')}
                    disabled={!canUseRightSplit}
                    aria-pressed={layout === 'right'}
                    aria-label="Dock code panel on right split"
                    title={
                      canUseRightSplit
                        ? 'Right Split'
                        : 'Right Split requires a viewport at least 960px wide'
                    }
                    className="p-1 rounded-xs cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                    style={{
                      backgroundColor: layout === 'right' ? 'var(--studio-accent-subtle)' : 'transparent',
                      color:
                        layout === 'right'
                          ? 'var(--studio-text-primary)'
                          : 'var(--studio-text-secondary)',
                    }}
                  >
                    <PanelRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={handleCopy}
                aria-label={`Copy ${langMeta.shortLabel}`}
                title={`Copy ${langMeta.label} to clipboard`}
                className="studio-secondary-btn h-6 px-1.5 text-xs flex items-center gap-1 whitespace-nowrap"
              >
                {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                onClick={onDownloadCode}
                aria-label={`${nativeDesktop ? 'Save' : 'Download'} .${langMeta.extension}`}
                title={`${nativeDesktop ? 'Save' : 'Download'} .${langMeta.extension}`}
                className="studio-secondary-btn h-6 px-1.5 text-xs flex items-center gap-1 whitespace-nowrap"
              >
                <Download className="w-3 h-3" />
                <span>.{langMeta.extension}</span>
              </button>
            </div>
          </div>

          {/* Row 2: Live Edit Toggle, Sync Status / Read-Only Badge, Manual Apply, Line Count */}
          <div
            className="flex items-center justify-between gap-2 px-2.5 py-1 border-t min-w-0 flex-wrap"
            style={{
              backgroundColor: 'var(--studio-surface-2)',
              borderColor: 'var(--studio-border-subtle)',
            }}
          >
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              {isCpp && onToggleLiveEdit && (
                <label
                  className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer whitespace-nowrap shrink-0 select-none"
                  style={{ color: 'var(--studio-text-secondary)' }}
                  title="Toggle automatic live sync from C++17 code to Canvas"
                >
                  <input
                    type="checkbox"
                    checked={liveEditEnabled}
                    onChange={(e) => onToggleLiveEdit(e.target.checked)}
                    aria-label="Live Edit"
                  />
                  <span>Live Edit</span>
                </label>
              )}

              {renderStatusIndicator()}

              {isCpp && onManualApply && (!liveEditEnabled || sizeExceeded || syncStatus === 'out_of_sync') && (
                <button
                  type="button"
                  onClick={onManualApply}
                  className="studio-primary-btn h-5 px-2 text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  title="Apply current C++ draft to Canvas"
                >
                  <Play className="w-2.5 h-2.5" />
                  <span>Apply</span>
                </button>
              )}
            </div>

            <span
              className="font-mono-tabular text-[11px] whitespace-nowrap shrink-0"
              style={{ color: 'var(--studio-text-muted)' }}
            >
              {lineCount} lines
            </span>
          </div>
        </div>
      ) : (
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

            {/* Live Edit Toggle (C++17 only) */}
            {isCpp && onToggleLiveEdit && (
              <label
                className="inline-flex items-center gap-1.5 text-[11px] cursor-pointer whitespace-nowrap shrink-0 select-none"
                style={{ color: 'var(--studio-text-secondary)' }}
                title="Toggle automatic live sync from C++17 code to Canvas"
              >
                <input
                  type="checkbox"
                  checked={liveEditEnabled}
                  onChange={(e) => onToggleLiveEdit(e.target.checked)}
                  aria-label="Live Edit"
                />
                <span>Live Edit</span>
              </label>
            )}

            {/* Sync Status / Read-Only Badge */}
            {renderStatusIndicator()}

            {/* Manual Apply CTA when Live Edit is paused or buffer exceeded 512 KB */}
            {isCpp && onManualApply && (!liveEditEnabled || sizeExceeded || syncStatus === 'out_of_sync') && (
              <button
                type="button"
                onClick={onManualApply}
                className="studio-primary-btn h-5 px-2 text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                title="Apply current C++ draft to Canvas"
              >
                <Play className="w-2.5 h-2.5" />
                <span>Apply</span>
              </button>
            )}

            <span
              className="hidden 2xl:inline font-mono-tabular text-[11px] whitespace-nowrap"
              style={{ color: 'var(--studio-text-muted)' }}
            >
              {lineCount} lines
            </span>
          </div>

          {/* Section toggles, layout toggle & actions */}
          <div className="flex items-center gap-2 shrink-0">
            {isOpen && (
              <div
                className="hidden 2xl:flex items-center gap-2 text-xs"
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

            {/* Layout Dock Switcher: Bottom Drawer vs Right Split */}
            {onChangeLayout && (
              <div
                className="flex items-center p-0.5 rounded border shrink-0"
                style={{
                  backgroundColor: 'var(--studio-surface-2)',
                  borderColor: 'var(--studio-border-subtle)',
                }}
              >
                <button
                  type="button"
                  onClick={() => onChangeLayout('bottom')}
                  aria-pressed={layout === 'bottom'}
                  aria-label="Dock code panel at bottom"
                  title="Bottom Drawer"
                  className="p-1 rounded-xs cursor-pointer transition-colors"
                  style={{
                    backgroundColor: layout === 'bottom' ? 'var(--studio-accent-subtle)' : 'transparent',
                    color:
                      layout === 'bottom'
                        ? 'var(--studio-text-primary)'
                        : 'var(--studio-text-secondary)',
                  }}
                >
                  <PanelBottom className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onChangeLayout('right')}
                  disabled={!canUseRightSplit}
                  aria-pressed={layout === 'right'}
                  aria-label="Dock code panel on right split"
                  title={
                    canUseRightSplit
                      ? 'Right Split'
                      : 'Right Split requires a viewport at least 960px wide'
                  }
                  className="p-1 rounded-xs cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{
                    backgroundColor: layout === 'right' ? 'var(--studio-accent-subtle)' : 'transparent',
                    color:
                      layout === 'right'
                        ? 'var(--studio-text-primary)'
                        : 'var(--studio-text-secondary)',
                  }}
                >
                  <PanelRight className="w-3.5 h-3.5" />
                </button>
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
      )}

      {/* Conflict Resolution Banner (when Canvas/MCP updated while C++ draft has errors) */}
      {isOpen && isCpp && hasConflict && onResolveConflict && (
        <div
          data-testid="code-conflict-banner"
          role="alert"
          className="flex items-center justify-between gap-2 px-3 py-1.5 border-b text-xs shrink-0 flex-wrap"
          style={{
            backgroundColor: 'var(--studio-warning-bg)',
            borderColor: 'var(--studio-warning-border)',
            color: 'var(--studio-warning-fg)',
          }}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              Canvas updated while your C++ draft has unsynced errors.
            </span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onResolveConflict('canvas')}
              className="studio-primary-btn h-6 px-2 text-[11px] whitespace-nowrap"
            >
              Apply Canvas Code
            </button>
            <button
              type="button"
              onClick={() => onResolveConflict('draft')}
              className="studio-secondary-btn h-6 px-2 text-[11px] whitespace-nowrap"
            >
              Keep My Draft
            </button>
          </div>
        </div>
      )}

      {/* Live Code Editor Surface */}
      {isOpen && (
        <LiveCodeEditor
          value={code}
          language={language}
          readOnly={isReadOnly}
          diagnostics={isCpp ? diagnostics : EMPTY_DIAGNOSTICS}
          highlightedRange={isCpp ? highlightedRange : null}
          scrollToLineRequest={isCpp ? scrollToLineRequest : null}
          onChange={(next) => onCodeChange?.(next)}
          onCursorLineChange={onCursorLineChange}
          onFocusChange={onEditorFocusChange}
        />
      )}
    </section>
  );
};
