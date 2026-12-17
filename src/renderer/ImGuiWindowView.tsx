import React, { useEffect, useRef } from 'react';
import type {
  CanvasMode,
  ImGuiWindowNode,
  SceneNode,
  Vec2,
} from '../model/types';
import type { SelectionClickModifiers } from '../components/LeftSidebar';
import { ImGuiChildrenRenderer, ImGuiWidgetRenderer } from './ImGuiWidgetRenderer';
import type { ImGuiRuntimeState } from './runtimeState';

export interface ImGuiWindowViewProps {
  windowNode: ImGuiWindowNode;
  nodes: Record<string, SceneNode>;
  mode: CanvasMode;
  selectedId: string | null;
  selectedIds?: readonly string[];
  codeHighlightedNodeId?: string | null;
  hoveredId?: string | null;
  hoveredParentId?: string | null;
  onHoverNode?: (id: string | null) => void;
  snapToGrid: boolean;
  gridSize: number;
  zoom: number;
  boundsRef: React.RefObject<HTMLDivElement | null>;
  runtime: ImGuiRuntimeState;
  onSelect: (id: string, modifiers?: SelectionClickModifiers) => void;
  onBeginTransaction: () => void;
  onCommitTransaction: () => void;
  onMoveWindow: (id: string, pos: Vec2) => void;
  onResizeWindow: (id: string, size: Vec2) => void;
  onToggleCollapse: (id: string, collapsed: boolean) => void;
  onUpdateRuntime: (updater: (prev: ImGuiRuntimeState) => ImGuiRuntimeState) => void;
}

type DragSession =
  | { kind: 'move'; startClientX: number; startClientY: number; origin: Vec2 }
  | { kind: 'resize'; startClientX: number; startClientY: number; origin: Vec2 };

export const ImGuiWindowView: React.FC<ImGuiWindowViewProps> = ({
  windowNode,
  nodes,
  mode,
  selectedId,
  selectedIds = [],
  codeHighlightedNodeId = null,
  hoveredId = null,
  hoveredParentId = null,
  onHoverNode,
  snapToGrid,
  gridSize,
  zoom,
  boundsRef,
  runtime,
  onSelect,
  onBeginTransaction,
  onCommitTransaction,
  onMoveWindow,
  onResizeWindow,
  onToggleCollapse,
  onUpdateRuntime,
}) => {
  const dragRef = useRef<DragSession | null>(null);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const session = dragRef.current;
      if (!session) return;
      const safeZoom = zoom > 0 ? zoom : 1;
      const dx = (e.clientX - session.startClientX) / safeZoom;
      const dy = (e.clientY - session.startClientY) / safeZoom;

      const snap = (val: number) =>
        snapToGrid && gridSize > 1 ? Math.round(val / gridSize) * gridSize : Math.round(val);

      if (session.kind === 'move') {
        const container = boundsRef.current;
        const maxX = container ? Math.max(80, container.clientWidth - 80) : 2400;
        const maxY = container ? Math.max(80, container.clientHeight - 48) : 2000;
        const rawX = Math.max(-windowNode.size.x + 80, Math.min(maxX, session.origin.x + dx));
        const rawY = Math.max(0, Math.min(maxY, session.origin.y + dy));
        onMoveWindow(windowNode.id, { x: snap(rawX), y: snap(rawY) });
      } else {
        const rawW = Math.max(160, Math.min(1600, session.origin.x + dx));
        const rawH = Math.max(100, Math.min(1400, session.origin.y + dy));
        onResizeWindow(windowNode.id, { x: snap(rawW), y: snap(rawH) });
      }
    };

    const handlePointerUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      onCommitTransaction();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [
    boundsRef,
    gridSize,
    onCommitTransaction,
    onMoveWindow,
    onResizeWindow,
    snapToGrid,
    windowNode.id,
    windowNode.size.x,
    zoom,
  ]);

  if (!windowNode.visible) return null;

  const isEdit = mode === 'edit';
  const isPrimarySelected = isEdit && selectedId === windowNode.id;
  const isMultiSelected = isEdit && !isPrimarySelected && selectedIds.includes(windowNode.id);
  const isSelected = isPrimarySelected || isMultiSelected;
  const isHovered = isEdit && hoveredId === windowNode.id;
  const isHoveredParent = isEdit && hoveredParentId === windowNode.id;
  const isCodeHighlighted = codeHighlightedNodeId === windowNode.id;
  const isCollapsed = isEdit
    ? windowNode.collapsed
    : (runtime.collapsedWindows[windowNode.id] ?? windowNode.collapsed);

  const canMove = !windowNode.flags.noMove;
  const canResize = !windowNode.flags.noResize && !isCollapsed;

  const startMove = (e: React.PointerEvent) => {
    if (!canMove) return;
    if (isEdit && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
    e.stopPropagation();
    if (isEdit) {
      onHoverNode?.(null);
      onSelect(windowNode.id);
    }
    onBeginTransaction();
    dragRef.current = {
      kind: 'move',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origin: { ...windowNode.pos },
    };
  };

  const startResize = (e: React.PointerEvent) => {
    if (!canResize) return;
    if (isEdit && (e.ctrlKey || e.metaKey || e.shiftKey)) return;
    e.stopPropagation();
    if (isEdit) {
      onHoverNode?.(null);
      onSelect(windowNode.id);
    }
    onBeginTransaction();
    dragRef.current = {
      kind: 'resize',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origin: { ...windowNode.size },
    };
  };

  const handleCollapseClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (windowNode.flags.noCollapse) return;
    if (isEdit) {
      onToggleCollapse(windowNode.id, !windowNode.collapsed);
    } else {
      onUpdateRuntime((prev) => ({
        ...prev,
        collapsedWindows: {
          ...prev.collapsedWindows,
          [windowNode.id]: !isCollapsed,
        },
      }));
    }
  };

  return (
    <section
      className={[
        'imgui-window',
        isPrimarySelected ? 'imgui-window-selected' : '',
        isMultiSelected ? 'imgui-window-multi-selected' : '',
        isHovered ? 'imgui-window-hovered' : '',
        isHoveredParent ? 'imgui-window-parent-hovered' : '',
        isCodeHighlighted ? 'imgui-window-code-hover' : '',
        windowNode.flags.noBackground ? 'imgui-window-no-bg' : '',
        isCollapsed ? 'imgui-window-collapsed' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-imgui-window-id={windowNode.id}
      data-selected={isSelected ? 'true' : undefined}
      data-hover-role={isHovered ? 'target' : isHoveredParent ? 'parent' : undefined}
      data-code-highlighted={isCodeHighlighted ? 'true' : undefined}
      aria-label={`ImGui Window ${windowNode.label}`}
      style={{
        left: `${windowNode.pos.x}px`,
        top: `${windowNode.pos.y}px`,
        width: `${windowNode.size.x}px`,
        height: isCollapsed ? 'auto' : `${windowNode.size.y}px`,
      }}
      onMouseOver={(e) => {
        if (!isEdit) return;
        e.stopPropagation();
        onHoverNode?.(windowNode.id);
      }}
      onMouseLeave={() => {
        if (!isEdit) return;
        onHoverNode?.(null);
      }}
      onClick={(e) => {
        if (!isEdit) return;
        e.stopPropagation();
        onSelect(windowNode.id, {
          ctrlOrMeta: e.ctrlKey || e.metaKey,
          shift: e.shiftKey,
        });
      }}
    >
      {!windowNode.flags.noTitleBar && (
        <div
          className={`imgui-title-bar ${isSelected ? 'imgui-title-active' : ''} ${
            canMove ? 'imgui-title-draggable' : ''
          }`}
          onPointerDown={startMove}
        >
          {!windowNode.flags.noCollapse && (
            <button
              type="button"
              className="imgui-title-collapse-btn"
              aria-label={isCollapsed ? `Expand ${windowNode.label}` : `Collapse ${windowNode.label}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={handleCollapseClick}
            >
              {isCollapsed ? '▸' : '▾'}
            </button>
          )}
          <span className="imgui-title-text">{windowNode.label}</span>
          {isEdit && (
            <span className="imgui-title-dims tabular-nums">
              {windowNode.size.x}×{windowNode.size.y}
            </span>
          )}
        </div>
      )}

      {!isCollapsed && (() => {
        const menuBarIds = windowNode.children.filter((cid) => {
          const child = nodes[cid];
          return child && child.type === 'MenuBar' && child.visible;
        });
        const bodyChildIds = windowNode.children.filter((cid) => {
          const child = nodes[cid];
          return !child || child.type !== 'MenuBar';
        });

        return (
          <>
            {menuBarIds.length > 0 ? (
              menuBarIds.map((mbId) => (
                <ImGuiWidgetRenderer
                  key={mbId}
                  nodeId={mbId}
                  nodes={nodes}
                  mode={mode}
                  selectedId={selectedId}
                  selectedIds={selectedIds}
                  codeHighlightedNodeId={codeHighlightedNodeId}
                  hoveredId={hoveredId}
                  hoveredParentId={hoveredParentId}
                  onHoverNode={onHoverNode}
                  onSelect={onSelect}
                  runtime={runtime}
                  onUpdateRuntime={onUpdateRuntime}
                />
              ))
            ) : (
              windowNode.flags.menuBar && (
                <div className="imgui-menu-bar" role="menubar" aria-label={`${windowNode.label} menu`}>
                  <span className="imgui-menu-item">File</span>
                  <span className="imgui-menu-item">Edit</span>
                  <span className="imgui-menu-item">View</span>
                </div>
              )
            )}

            <div className="imgui-window-body">
              {bodyChildIds.length > 0 ? (
                <ImGuiChildrenRenderer
                  childIds={bodyChildIds}
                  nodes={nodes}
                  mode={mode}
                  selectedId={selectedId}
                  selectedIds={selectedIds}
                  codeHighlightedNodeId={codeHighlightedNodeId}
                  hoveredId={hoveredId}
                  hoveredParentId={hoveredParentId}
                  onHoverNode={onHoverNode}
                  onSelect={onSelect}
                  runtime={runtime}
                  onUpdateRuntime={onUpdateRuntime}
                />
              ) : menuBarIds.length === 0 ? (
                <div className="imgui-empty-window">
                  Empty window — add widgets from the left palette
                </div>
              ) : null}
            </div>
          </>
        );
      })()}

      {canResize && (
        <div
          className="imgui-resize-grip"
          role="separator"
          aria-label={`Resize ${windowNode.label}`}
          onPointerDown={startResize}
        />
      )}

      {isSelected && (
        <span className="imgui-window-selection-badge" aria-hidden="true">
          Window · ({windowNode.pos.x}, {windowNode.pos.y})
        </span>
      )}
    </section>
  );
};
