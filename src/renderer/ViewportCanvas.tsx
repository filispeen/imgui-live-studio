import React, { useMemo, useRef } from 'react';
import { Grid3X3, LocateFixed, MousePointer2, Play, Plus, RotateCcw } from 'lucide-react';
import type { ImGuiWidgetNode, ProjectState, Vec2 } from '../model/types';
import { buildImGuiCssStyle } from './imguiStyleVars';
import { ImGuiWidgetRenderer } from './ImGuiWidgetRenderer';
import { ImGuiWindowView } from './ImGuiWindowView';
import type { SelectionClickModifiers } from '../components/LeftSidebar';
import type { ImGuiRuntimeState } from './runtimeState';

export interface ViewportCanvasProps {
  project: ProjectState;
  selectedIds: readonly string[];
  runtime: ImGuiRuntimeState;
  codeHighlightedNodeId?: string | null;
  hoveredId?: string | null;
  hoveredParentId?: string | null;
  onHoverNode?: (id: string | null) => void;
  onSelect: (id: string | null, modifiers?: SelectionClickModifiers) => void;
  onBeginTransaction: () => void;
  onCommitTransaction: () => void;
  onMoveWindow: (id: string, pos: Vec2) => void;
  onResizeWindow: (id: string, size: Vec2) => void;
  onToggleCollapse: (id: string, collapsed: boolean) => void;
  onToggleSnap: () => void;
  onToggleGrid: () => void;
  onResetViewport: () => void;
  onAddWindow: () => void;
  onResetRuntime: () => void;
  onUpdateRuntime: (updater: (prev: ImGuiRuntimeState) => ImGuiRuntimeState) => void;
}

export const ViewportCanvas: React.FC<ViewportCanvasProps> = ({
  project,
  selectedIds,
  runtime,
  codeHighlightedNodeId = null,
  hoveredId = null,
  hoveredParentId = null,
  onHoverNode,
  onSelect,
  onBeginTransaction,
  onCommitTransaction,
  onMoveWindow,
  onResizeWindow,
  onToggleCollapse,
  onToggleSnap,
  onToggleGrid,
  onResetViewport,
  onAddWindow,
  onResetRuntime,
  onUpdateRuntime,
}) => {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const imguiCssVars = useMemo(() => buildImGuiCssStyle(project.style), [project.style]);

  const { mode, snapToGrid, showGrid, gridSize, zoom } = project.viewport;

  const visibleWindows = project.rootWindowIds
    .map((id) => project.nodes[id])
    .filter((n): n is Extract<typeof n, { type: 'Window' }> => Boolean(n && n.type === 'Window'));

  const rootPopupModals = project.rootWindowIds
    .map((id) => project.nodes[id])
    .filter((n): n is ImGuiWidgetNode => Boolean(n && n.type === 'PopupModal' && n.visible));

  return (
    <main
      className="relative flex-1 flex flex-col overflow-hidden select-none"
      style={{ backgroundColor: 'var(--studio-bg-canvas)' }}
      aria-label="Dear ImGui Live Canvas"
    >
      {/* Subtle canvas utility rail */}
      <div
        className="flex items-center justify-between gap-2 px-3 lg:px-4 h-9 border-b shrink-0 text-xs min-w-0"
        style={{
          backgroundColor: 'var(--studio-surface-1)',
          borderColor: 'var(--studio-border-subtle)',
          color: 'var(--studio-text-secondary)',
        }}
      >
        <div className="flex items-center gap-2 lg:gap-3 min-w-0">
          <span
            className="flex items-center gap-1.5 font-medium whitespace-nowrap shrink-0"
            style={{ color: 'var(--studio-text-primary)' }}
          >
            {mode === 'edit' ? <MousePointer2 className="w-3.5 h-3.5 shrink-0" /> : <Play className="w-3.5 h-3.5 shrink-0" />}
            <span>{mode === 'edit' ? 'Edit Mode' : 'Interact Mode'}</span>
          </span>
          <span
            aria-hidden="true"
            className="hidden xl:inline shrink-0"
            style={{ color: 'var(--studio-border-strong)' }}
          >
            ·
          </span>
          <span className="hidden xl:inline truncate">
            {mode === 'edit'
              ? 'Click any widget to inspect · Drag title bar or corner grip'
              : 'Live testing enabled — controls respond to input'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {mode === 'interact' && (
            <button
              type="button"
              onClick={onResetRuntime}
              className="studio-ghost-btn h-6 px-2 text-xs flex items-center gap-1 whitespace-nowrap"
              title="Reset live interactive widget state to defaults"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset State</span>
            </button>
          )}
          <button
            type="button"
            onClick={onToggleGrid}
            aria-pressed={showGrid}
            className={`studio-ghost-btn h-6 px-2 text-xs flex items-center gap-1 whitespace-nowrap ${
              showGrid ? 'studio-ghost-btn-active' : ''
            }`}
            title="Toggle background grid"
          >
            <Grid3X3 className="w-3 h-3" />
            <span>Grid</span>
          </button>
          <button
            type="button"
            onClick={onToggleSnap}
            aria-pressed={snapToGrid}
            className={`studio-ghost-btn h-6 px-2 text-xs tabular-nums whitespace-nowrap ${
              snapToGrid ? 'studio-ghost-btn-active' : ''
            }`}
            title="Snap drag and resize to 8px grid"
          >
            Snap {gridSize}px
          </button>
          <button
            type="button"
            onClick={onResetViewport}
            className="studio-ghost-btn h-6 px-2 text-xs flex items-center gap-1 whitespace-nowrap"
            title="Fit all ImGui windows back into view"
          >
            <LocateFixed className="w-3 h-3" />
            <span>Fit Windows</span>
          </button>
        </div>
      </div>

      {/* Isolated Dear ImGui Canvas Surface */}
      <div
        ref={surfaceRef}
        data-testid="imgui-canvas-surface"
        data-canvas-mode={mode}
        className={`relative flex-1 overflow-auto ${showGrid ? 'studio-canvas-grid' : ''}`}
        onMouseLeave={() => {
          if (mode === 'edit') {
            onHoverNode?.(null);
          }
        }}
        onClick={() => {
          if (mode === 'edit') {
            onSelect(null);
          }
        }}
      >
        <div
          data-imgui-root="true"
          className="imgui-canvas-root relative min-w-full min-h-full"
          style={imguiCssVars}
        >
          {visibleWindows.length > 0 || rootPopupModals.length > 0 ? (
            <>
              {visibleWindows.map((win) => (
                <ImGuiWindowView
                  key={win.id}
                  windowNode={win}
                  nodes={project.nodes}
                  mode={mode}
                  selectedId={project.selectedId}
                  selectedIds={selectedIds}
                  codeHighlightedNodeId={codeHighlightedNodeId}
                  hoveredId={hoveredId}
                  hoveredParentId={hoveredParentId}
                  onHoverNode={onHoverNode}
                  snapToGrid={snapToGrid}
                  gridSize={gridSize}
                  zoom={zoom}
                  boundsRef={surfaceRef}
                  runtime={runtime}
                  onSelect={(id, modifiers) => onSelect(id, modifiers)}
                  onBeginTransaction={onBeginTransaction}
                  onCommitTransaction={onCommitTransaction}
                  onMoveWindow={onMoveWindow}
                  onResizeWindow={onResizeWindow}
                  onToggleCollapse={onToggleCollapse}
                  onUpdateRuntime={onUpdateRuntime}
                />
              ))}
              {rootPopupModals.map((modal, idx) => (
                <div
                  key={modal.id}
                  className="imgui-root-popup-anchor"
                  style={{
                    left: `${64 + idx * 36}px`,
                    top: `${56 + idx * 36}px`,
                  }}
                  onMouseLeave={() => {
                    if (mode === 'edit') {
                      onHoverNode?.(null);
                    }
                  }}
                >
                  <ImGuiWidgetRenderer
                    nodeId={modal.id}
                    nodes={project.nodes}
                    mode={mode}
                    selectedId={project.selectedId}
                    selectedIds={selectedIds}
                    codeHighlightedNodeId={codeHighlightedNodeId}
                    hoveredId={hoveredId}
                    hoveredParentId={hoveredParentId}
                    onHoverNode={onHoverNode}
                    onSelect={(id, modifiers) => onSelect(id, modifiers)}
                    runtime={runtime}
                    onUpdateRuntime={onUpdateRuntime}
                  />
                </div>
              ))}
            </>
          ) : (
            <div className="absolute inset-0 flex items-center justify-center p-8">
              <div
                className="flex flex-col items-center text-center max-w-sm p-6 rounded-md border"
                style={{
                  backgroundColor: 'var(--studio-surface-1)',
                  borderColor: 'var(--studio-border-subtle)',
                }}
              >
                <p className="text-sm font-semibold" style={{ color: 'var(--studio-text-primary)' }}>
                  Canvas has no Dear ImGui windows
                </p>
                <p className="mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--studio-text-secondary)' }}>
                  Create a top-level window to start placing widgets, styling panels, and generating C++17 code.
                </p>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddWindow();
                  }}
                  className="mt-4 studio-primary-btn px-3 py-1.5 text-xs flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Window</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </main>
  );
};
