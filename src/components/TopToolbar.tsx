import React from 'react';
import {
  Code2,
  FileCode2,
  FileJson,
  LayoutTemplate,
  Moon,
  MousePointer2,
  PanelLeft,
  PanelRight,
  Play,
  Redo2,
  RotateCcw,
  Sun,
  Undo2,
} from 'lucide-react';
import { type ExportLanguage, getExportLanguageMeta } from '../codegen';
import type { McpServerStatus } from '../mcp/bridgeClient';
import type { CanvasMode } from '../model/types';
import type { StudioTheme } from '../storage/persistence';

export interface TopToolbarProps {
  projectName: string;
  mode: CanvasMode;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
  studioTheme: StudioTheme;
  exportLanguage: ExportLanguage;
  leftSidebarOpen: boolean;
  rightSidebarOpen: boolean;
  mcpStatus?: McpServerStatus | null;
  onCopyMcpUrl?: () => void;
  onProjectNameChange: (name: string) => void;
  onModeChange: (mode: CanvasMode) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleLeftSidebar: () => void;
  onToggleRightSidebar: () => void;
  onOpenImportCpp: () => void;
  onOpenTemplates: () => void;
  onOpenJsonDialog: () => void;
  onOpenResetDialog: () => void;
  onToggleStudioTheme: () => void;
  onExportCode: () => void;
}

export const TopToolbar: React.FC<TopToolbarProps> = ({
  projectName,
  mode,
  canUndo,
  canRedo,
  undoCount,
  redoCount,
  studioTheme,
  exportLanguage,
  leftSidebarOpen,
  rightSidebarOpen,
  mcpStatus = null,
  onCopyMcpUrl,
  onProjectNameChange,
  onModeChange,
  onUndo,
  onRedo,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  onOpenImportCpp,
  onOpenTemplates,
  onOpenJsonDialog,
  onOpenResetDialog,
  onToggleStudioTheme,
  onExportCode,
}) => {
  const langMeta = getExportLanguageMeta(exportLanguage);

  return (
    <header
      className="flex items-center justify-between gap-2 lg:gap-4 px-2.5 lg:px-4 border-b shrink-0 min-w-0"
      style={{
        height: 'var(--toolbar-height)',
        backgroundColor: 'var(--studio-surface-1)',
        borderColor: 'var(--studio-border-subtle)',
      }}
    >
      {/* Left: Sidebar toggle + Brand wordmark + editable project title */}
      <div className="flex items-center gap-1.5 lg:gap-2.5 min-w-0">
        <button
          type="button"
          onClick={onToggleLeftSidebar}
          aria-pressed={leftSidebarOpen}
          aria-label={leftSidebarOpen ? 'Collapse left sidebar' : 'Expand left sidebar'}
          title={leftSidebarOpen ? 'Collapse Hierarchy & Palette' : 'Expand Hierarchy & Palette'}
          className={`studio-ghost-btn w-7 h-7 flex items-center justify-center shrink-0 ${
            leftSidebarOpen ? 'studio-ghost-btn-active' : ''
          }`}
        >
          <PanelLeft className="w-4 h-4" />
        </button>

        <span
          className="text-xs lg:text-sm font-bold tracking-tight whitespace-nowrap shrink-0"
          style={{ color: 'var(--studio-text-primary)' }}
        >
          <span className="hidden lg:inline">ImGui Live Studio</span>
          <span className="lg:hidden">ImGui</span>
        </span>
        <span
          aria-hidden="true"
          className="hidden lg:inline shrink-0"
          style={{ color: 'var(--studio-border-strong)' }}
        >
          /
        </span>
        <input
          type="text"
          aria-label="Project name"
          value={projectName}
          onChange={(e) => onProjectNameChange(e.target.value)}
          className="studio-input w-24 md:w-28 lg:w-40 xl:w-48 truncate font-medium min-w-0"
          placeholder="Untitled Project"
        />
      </div>

      {/* Center: Edit / Interact Mode Switch + Undo / Redo */}
      <div className="flex items-center gap-1.5 lg:gap-3 shrink-0">
        <div
          role="group"
          aria-label="Canvas mode"
          className="flex items-center p-0.5 rounded border"
          style={{
            backgroundColor: 'var(--studio-surface-2)',
            borderColor: 'var(--studio-border-subtle)',
          }}
        >
          <button
            type="button"
            aria-pressed={mode === 'edit'}
            onClick={() => onModeChange('edit')}
            className="flex items-center gap-1 lg:gap-1.5 px-2 lg:px-2.5 h-7 text-xs font-medium rounded-sm whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            style={{
              backgroundColor: mode === 'edit' ? 'var(--studio-accent-subtle)' : 'transparent',
              color: mode === 'edit' ? 'var(--studio-text-primary)' : 'var(--studio-text-secondary)',
            }}
          >
            <MousePointer2 className="w-3.5 h-3.5" />
            <span>Edit</span>
          </button>
          <button
            type="button"
            aria-pressed={mode === 'interact'}
            onClick={() => onModeChange('interact')}
            className="flex items-center gap-1 lg:gap-1.5 px-2 lg:px-2.5 h-7 text-xs font-medium rounded-sm whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            style={{
              backgroundColor: mode === 'interact' ? 'var(--studio-accent-subtle)' : 'transparent',
              color: mode === 'interact' ? 'var(--studio-text-primary)' : 'var(--studio-text-secondary)',
            }}
          >
            <Play className="w-3.5 h-3.5" />
            <span>Interact</span>
          </button>
        </div>

        <div className="flex items-center gap-0.5 lg:gap-1" role="group" aria-label="History controls">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            aria-label={`Undo (${undoCount} available)`}
            title={`Undo (Ctrl+Z) · ${undoCount} steps`}
            className="studio-ghost-btn w-7 h-7 flex items-center justify-center"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            aria-label={`Redo (${redoCount} available)`}
            title={`Redo (Ctrl+Shift+Z) · ${redoCount} steps`}
            className="studio-ghost-btn w-7 h-7 flex items-center justify-center"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Right: Secondary utilities + single Primary CTA + Right sidebar toggle */}
      <div className="flex items-center gap-1 lg:gap-2 shrink-0">
        {mcpStatus && (
          <button
            type="button"
            onClick={onCopyMcpUrl}
            aria-label={
              mcpStatus.active
                ? `MCP server active on port ${mcpStatus.port}. Click to copy ${mcpStatus.url}`
                : `MCP server unavailable on port ${mcpStatus.port}. ${mcpStatus.error ?? ''}`
            }
            title={
              mcpStatus.active
                ? `Click to copy ${mcpStatus.url}`
                : mcpStatus.error ?? `Port ${mcpStatus.port} conflict. Set IMGUI_STUDIO_MCP_PORT.`
            }
            className="studio-secondary-btn h-8 px-2 text-xs font-mono-tabular hidden lg:flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <span
              aria-hidden="true"
              className="w-2 h-2 rounded-full shrink-0"
              style={{
                backgroundColor: mcpStatus.active
                  ? 'var(--studio-success-fg)'
                  : 'var(--studio-error-fg)',
              }}
            />
            <span>{mcpStatus.active ? `MCP :${mcpStatus.port}` : `MCP :${mcpStatus.port} err`}</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenImportCpp}
          aria-label="Import C++"
          title="Import Dear ImGui C++ code"
          className="studio-secondary-btn h-8 px-2 lg:px-2.5 text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <FileCode2 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Import C++</span>
        </button>

        <button
          type="button"
          onClick={onOpenTemplates}
          aria-label="Templates"
          title="Project Templates"
          className="studio-secondary-btn h-8 px-2 xl:px-2.5 text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <LayoutTemplate className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">Templates</span>
        </button>

        <button
          type="button"
          onClick={onOpenJsonDialog}
          aria-label="JSON"
          title="Import / Export Project JSON"
          className="studio-secondary-btn h-8 px-2 xl:px-2.5 text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <FileJson className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">JSON</span>
        </button>

        <button
          type="button"
          onClick={onOpenResetDialog}
          aria-label="Reset project"
          title="Reset project"
          className="studio-ghost-btn w-7 h-7 lg:w-8 lg:h-8 flex items-center justify-center shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleStudioTheme}
          aria-label={studioTheme === 'dark' ? 'Switch Studio to Light theme' : 'Switch Studio to Dark theme'}
          title={studioTheme === 'dark' ? 'Switch Studio UI to Light theme' : 'Switch Studio UI to Dark theme'}
          className="studio-ghost-btn w-7 h-7 lg:w-8 lg:h-8 flex items-center justify-center shrink-0"
        >
          {studioTheme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        <button
          type="button"
          onClick={onExportCode}
          title={`Export ${langMeta.label} (.${langMeta.extension})`}
          className="studio-primary-btn h-8 px-2.5 lg:px-3.5 text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Code2 className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Export {langMeta.shortLabel}</span>
          <span className="lg:hidden">Export</span>
        </button>

        <button
          type="button"
          onClick={onToggleRightSidebar}
          aria-pressed={rightSidebarOpen}
          aria-label={rightSidebarOpen ? 'Collapse right inspector' : 'Expand right inspector'}
          title={rightSidebarOpen ? 'Collapse Inspector & Style' : 'Expand Inspector & Style'}
          className={`studio-ghost-btn w-7 h-7 flex items-center justify-center shrink-0 ${
            rightSidebarOpen ? 'studio-ghost-btn-active' : ''
          }`}
        >
          <PanelRight className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
