import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FoldVertical,
  GripVertical,
  Plus,
  Search,
  Trash2,
  UnfoldVertical,
  X,
} from 'lucide-react';
import { isContainerType, PALETTE_CATALOG } from '../model/defaults';
import type {
  NodeType,
  PaletteCategory,
  ProjectState,
  SceneNode,
  WidgetType,
} from '../model/types';
import {
  type ClipboardPayload,
  resolveTargetContainerId,
  type WrapContainerType,
} from '../store/projectStore';
import {
  buildCollapseAllMap,
  buildHierarchyContextMenuState,
  computeHierarchyFilter,
  computeTreeArrowNavigation,
  getEffectiveVisibleTreeIds,
} from '../store/hierarchyNavigation';
import { normalizeTopLevelSelection, type SelectionState } from '../store/selection';
import { HierarchyContextMenu } from './HierarchyContextMenu';
import {
  computeTreeDropTarget,
  deserializeDragPayload,
  DND_MIME_TYPE,
  type DropZone,
  serializeDragPayload,
  type TreeDragPayload,
  type TreeDropAction,
} from './hierarchyDnd';

export interface SelectionClickModifiers {
  ctrlOrMeta: boolean;
  shift: boolean;
}

export interface RenameRequest {
  nodeId: string;
  seq: number;
}

export interface LeftSidebarProps {
  project: ProjectState;
  selectedIds?: readonly string[];
  selectionAnchorId?: string | null;
  hoveredId?: string | null;
  hoveredParentId?: string | null;
  clipboard?: ClipboardPayload | null;
  renameRequest?: RenameRequest | null;
  onHoverNode?: (id: string | null) => void;
  onSelect?: (id: string) => void;
  onSelectNode?: (
    id: string,
    modifiers: SelectionClickModifiers,
    visibleOrderedIds: string[],
  ) => void;
  onApplySelectionState?: (next: SelectionState) => void;
  onVisibleTreeOrderChange?: (visibleOrderedIds: string[]) => void;
  onAddNode: (
    type: NodeType,
    targetParentId?: string | null,
    insertIndex?: number,
  ) => void;
  onAddWidgetAt?: (
    widgetType: WidgetType,
    targetParentId: string,
    insertIndex: number,
  ) => void;
  onMoveNodes?: (
    nodeIds: string[],
    targetParentId: string,
    targetIndex: number,
  ) => void;
  onReorderRootWindow?: (nodeId: string, targetIndex: number) => void;
  onReorderSelection?: (nodeIds: string[], direction: 'up' | 'down') => void;
  onRenameNode?: (nodeId: string, nextLabel: string) => void;
  onDeleteNode: (id: string) => void;
  onDeleteNodes?: (nodeIds: string[]) => void;
  onDuplicateNode: (id: string) => void;
  onDuplicateNodes?: (nodeIds: string[]) => void;
  onReorderNode: (id: string, direction: 'up' | 'down') => void;
  onToggleVisibility: (id: string, visible: boolean) => void;
  onSetNodesVisible?: (nodeIds: string[], visible: boolean) => void;
  onCopyNodes?: (nodeIds: string[]) => void;
  onCutNodes?: (nodeIds: string[]) => void;
  onPasteNodes?: (targetNodeId: string | null) => void;
  onWrapNodes?: (nodeIds: string[], containerType: WrapContainerType) => void;
  onUnwrapNode?: (nodeId: string) => void;
}

const CATEGORIES: readonly PaletteCategory[] = ['Containers', 'Widgets', 'Layout'];
const AUTO_EXPAND_DELAY_MS = 450;

interface DropIndicatorState {
  targetNodeId: string;
  zone: DropZone;
}

interface ContextMenuAnchor {
  x: number;
  y: number;
  targetNodeId: string | null;
}

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  project,
  selectedIds: selectedIdsProp,
  selectionAnchorId = null,
  hoveredId = null,
  hoveredParentId = null,
  clipboard = null,
  renameRequest = null,
  onHoverNode,
  onSelect,
  onSelectNode,
  onApplySelectionState,
  onVisibleTreeOrderChange,
  onAddNode,
  onAddWidgetAt,
  onMoveNodes,
  onReorderRootWindow,
  onReorderSelection,
  onRenameNode,
  onDeleteNode,
  onDeleteNodes,
  onDuplicateNode,
  onDuplicateNodes,
  onReorderNode,
  onToggleVisibility,
  onSetNodesVisible,
  onCopyNodes,
  onCutNodes,
  onPasteNodes,
  onWrapNodes,
  onUnwrapNode,
}) => {
  const [search, setSearch] = useState('');
  const [hierarchySearch, setHierarchySearch] = useState('');
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const [activeCategory, setActiveCategory] = useState<PaletteCategory | 'All'>('All');
  const [paletteScrolled, setPaletteScrolled] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuAnchor | null>(null);

  const treeContainerRef = useRef<HTMLDivElement | null>(null);

  // Drag-and-Drop state
  const activeDragRef = useRef<TreeDragPayload | null>(null);
  const [draggingNodeIds, setDraggingNodeIds] = useState<readonly string[]>([]);
  const [dropIndicator, setDropIndicator] = useState<DropIndicatorState | null>(null);
  const autoExpandTimerRef = useRef<number | null>(null);
  const autoExpandTargetRef = useRef<string | null>(null);

  // Inline rename state
  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const renameSettledRef = useRef(false);
  const lastHandledRenameSeqRef = useRef<number>(0);

  const effectiveSelectedIds = useMemo<readonly string[]>(() => {
    if (selectedIdsProp !== undefined) return selectedIdsProp;
    return project.selectedId ? [project.selectedId] : [];
  }, [selectedIdsProp, project.selectedId]);

  const selectedIdSet = useMemo(
    () => new Set(effectiveSelectedIds),
    [effectiveSelectedIds],
  );

  const hierarchyFilter = useMemo(
    () => computeHierarchyFilter(project, hierarchySearch),
    [project, hierarchySearch],
  );

  const collapseAllMap = useMemo(() => buildCollapseAllMap(project), [project]);
  const hasCollapsibleContainers = useMemo(
    () => Object.keys(collapseAllMap).length > 0,
    [collapseAllMap],
  );

  const visibleOrderedIds = useMemo(
    () => getEffectiveVisibleTreeIds(project, collapsedNodes, hierarchyFilter),
    [project, collapsedNodes, hierarchyFilter],
  );

  useEffect(() => {
    onVisibleTreeOrderChange?.(visibleOrderedIds);
  }, [onVisibleTreeOrderChange, visibleOrderedIds]);

  const scrollTreeNodeIntoView = useCallback((nodeId: string) => {
    const container = treeContainerRef.current;
    if (!container) return;
    const rows = container.querySelectorAll<HTMLElement>('[data-tree-node-id]');
    for (const row of rows) {
      if (row.dataset.treeNodeId === nodeId) {
        row.scrollIntoView({ block: 'nearest' });
        break;
      }
    }
  }, []);

  const handleExpandAll = useCallback(() => {
    setCollapsedNodes({});
  }, []);

  const handleCollapseAll = useCallback(() => {
    setCollapsedNodes(collapseAllMap);
  }, [collapseAllMap]);

  const clearAutoExpandTimer = useCallback(() => {
    if (autoExpandTimerRef.current !== null) {
      window.clearTimeout(autoExpandTimerRef.current);
      autoExpandTimerRef.current = null;
    }
    autoExpandTargetRef.current = null;
  }, []);

  const resetDragState = useCallback(() => {
    activeDragRef.current = null;
    setDraggingNodeIds([]);
    setDropIndicator(null);
    clearAutoExpandTimer();
  }, [clearAutoExpandTimer]);

  // Clean up any pending auto-expand timer on unmount
  useEffect(() => {
    return () => {
      clearAutoExpandTimer();
    };
  }, [clearAutoExpandTimer]);

  // Trigger inline rename from F2 shortcut request
  useEffect(() => {
    if (!renameRequest || renameRequest.seq === lastHandledRenameSeqRef.current) return;
    lastHandledRenameSeqRef.current = renameRequest.seq;
    const node = project.nodes[renameRequest.nodeId];
    if (!node) return;
    renameSettledRef.current = false;
    setRenamingNodeId(node.id);
    setRenameDraft(node.label);
  }, [renameRequest, project.nodes]);

  // Focus & select text when entering inline rename
  useEffect(() => {
    if (!renamingNodeId) return;
    const input = renameInputRef.current;
    if (input) {
      input.focus();
      input.select();
    }
  }, [renamingNodeId]);

  // Exit inline rename if target node disappeared (e.g., Undo/Delete)
  useEffect(() => {
    if (renamingNodeId && !project.nodes[renamingNodeId]) {
      setRenamingNodeId(null);
    }
  }, [renamingNodeId, project.nodes]);

  const startInlineRename = useCallback((node: SceneNode) => {
    renameSettledRef.current = false;
    setRenamingNodeId(node.id);
    setRenameDraft(node.label);
  }, []);

  const commitInlineRename = useCallback(() => {
    if (renameSettledRef.current || !renamingNodeId) return;
    renameSettledRef.current = true;
    const node = project.nodes[renamingNodeId];
    const trimmed = renameDraft.trim();
    if (node && trimmed.length > 0 && trimmed !== node.label) {
      onRenameNode?.(node.id, trimmed);
    }
    setRenamingNodeId(null);
  }, [onRenameNode, project.nodes, renameDraft, renamingNodeId]);

  const cancelInlineRename = useCallback(() => {
    renameSettledRef.current = true;
    setRenamingNodeId(null);
  }, []);

  const filteredPalette = useMemo(() => {
    const q = search.trim().toLowerCase();
    return PALETTE_CATALOG.filter((item) => {
      if (activeCategory !== 'All' && item.category !== activeCategory) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.shortDesc.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [activeCategory, search]);

  const toggleExpand = (id: string) => {
    setCollapsedNodes((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const executeDropAction = useCallback(
    (action: TreeDropAction) => {
      switch (action.type) {
        case 'REORDER_ROOT_WINDOW':
          onReorderRootWindow?.(action.nodeId, action.targetIndex);
          break;
        case 'MOVE_NODES':
          onMoveNodes?.(action.nodeIds, action.targetParentId, action.targetIndex);
          break;
        case 'ADD_WIDGET_AT':
          if (onAddWidgetAt) {
            onAddWidgetAt(action.widgetType, action.targetParentId, action.insertIndex);
          } else {
            onAddNode(action.widgetType, action.targetParentId, action.insertIndex);
          }
          break;
        case 'ADD_ROOT_NODE':
          onAddNode(
            action.nodeType,
            action.nodeType === 'PopupModal' ? null : undefined,
            action.insertIndex,
          );
          break;
      }
    },
    [onAddNode, onAddWidgetAt, onMoveNodes, onReorderRootWindow],
  );

  const scheduleAutoExpand = useCallback(
    (nodeId: string) => {
      if (!collapsedNodes[nodeId]) {
        clearAutoExpandTimer();
        return;
      }
      if (autoExpandTargetRef.current === nodeId) return;
      clearAutoExpandTimer();
      autoExpandTargetRef.current = nodeId;
      autoExpandTimerRef.current = window.setTimeout(() => {
        setCollapsedNodes((prev) => ({ ...prev, [nodeId]: false }));
        autoExpandTimerRef.current = null;
        autoExpandTargetRef.current = null;
      }, AUTO_EXPAND_DELAY_MS);
    },
    [clearAutoExpandTimer, collapsedNodes],
  );

  const handleRowSelect = useCallback(
    (nodeId: string, e: React.MouseEvent) => {
      if (onSelectNode) {
        onSelectNode(
          nodeId,
          { ctrlOrMeta: e.ctrlKey || e.metaKey, shift: e.shiftKey },
          visibleOrderedIds,
        );
      } else {
        onSelect?.(nodeId);
      }
    },
    [onSelect, onSelectNode, visibleOrderedIds],
  );

  const handleTreeRowDragStart = useCallback(
    (node: SceneNode, e: React.DragEvent<HTMLDivElement>) => {
      if (renamingNodeId === node.id || hierarchyFilter.active) {
        e.preventDefault();
        return;
      }
      onHoverNode?.(null);
      const dragIds =
        selectedIdSet.has(node.id) && effectiveSelectedIds.length > 1
          ? normalizeTopLevelSelection(project.nodes, effectiveSelectedIds)
          : [node.id];

      const payload: TreeDragPayload = { kind: 'nodes', nodeIds: dragIds };
      activeDragRef.current = payload;
      setDraggingNodeIds(dragIds);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(DND_MIME_TYPE, serializeDragPayload(payload));
      e.dataTransfer.setData('text/plain', dragIds.join(','));
    },
    [effectiveSelectedIds, hierarchyFilter.active, onHoverNode, project.nodes, renamingNodeId, selectedIdSet],
  );

  const handleTreeRowDragOver = useCallback(
    (node: SceneNode, e: React.DragEvent<HTMLDivElement>) => {
      const payload = activeDragRef.current;
      if (!payload) return;

      e.preventDefault();
      e.stopPropagation();

      if (hierarchyFilter.active && payload.kind === 'nodes') {
        e.dataTransfer.dropEffect = 'none';
        setDropIndicator((prev) => (prev ? null : prev));
        clearAutoExpandTimer();
        return;
      }

      const rect = e.currentTarget.getBoundingClientRect();
      const relativeY = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
      const resolution = computeTreeDropTarget({
        project,
        payload,
        targetNodeId: node.id,
        relativeY,
      });

      if (!resolution.valid || (hierarchyFilter.active && resolution.zone !== 'inside')) {
        e.dataTransfer.dropEffect = 'none';
        setDropIndicator((prev) => (prev ? null : prev));
        clearAutoExpandTimer();
        return;
      }

      e.dataTransfer.dropEffect = payload.kind === 'palette' ? 'copy' : 'move';
      setDropIndicator((prev) =>
        prev && prev.targetNodeId === resolution.targetNodeId && prev.zone === resolution.zone
          ? prev
          : { targetNodeId: resolution.targetNodeId, zone: resolution.zone },
      );

      if (resolution.zone === 'inside' && isContainerType(node.type)) {
        scheduleAutoExpand(node.id);
      } else {
        clearAutoExpandTimer();
      }
    },
    [clearAutoExpandTimer, hierarchyFilter.active, project, scheduleAutoExpand],
  );

  const handleTreeRowDrop = useCallback(
    (node: SceneNode, e: React.DragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();

      const raw = e.dataTransfer.getData(DND_MIME_TYPE);
      const payload = activeDragRef.current ?? deserializeDragPayload(raw);
      if (!payload || (hierarchyFilter.active && payload.kind === 'nodes')) {
        resetDragState();
        return;
      }

      const rect = e.currentTarget.getBoundingClientRect();
      const relativeY = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
      const resolution = computeTreeDropTarget({
        project,
        payload,
        targetNodeId: node.id,
        relativeY,
      });

      if (resolution.valid && (!hierarchyFilter.active || resolution.zone === 'inside')) {
        if (resolution.zone === 'inside' && collapsedNodes[node.id]) {
          setCollapsedNodes((prev) => ({ ...prev, [node.id]: false }));
        }
        executeDropAction(resolution.action);
      }

      resetDragState();
    },
    [collapsedNodes, executeDropAction, hierarchyFilter.active, project, resetDragState],
  );

  const handlePaletteDragStart = useCallback(
    (widgetType: NodeType, e: React.DragEvent<HTMLButtonElement>) => {
      onHoverNode?.(null);
      const payload: TreeDragPayload = { kind: 'palette', widgetType };
      activeDragRef.current = payload;
      setDraggingNodeIds([]);
      e.dataTransfer.effectAllowed = 'copy';
      e.dataTransfer.setData(DND_MIME_TYPE, serializeDragPayload(payload));
      e.dataTransfer.setData('text/plain', widgetType);
    },
    [onHoverNode],
  );

  const handleTreeContainerDragLeave = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      const related = e.relatedTarget as Node | null;
      if (!related || !e.currentTarget.contains(related)) {
        setDropIndicator(null);
        clearAutoExpandTimer();
      }
    },
    [clearAutoExpandTimer],
  );

  const handleTreeContainerDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      const payload = activeDragRef.current;
      if (!payload) return;
      if (
        payload.kind === 'palette' &&
        (payload.widgetType === 'Window' || payload.widgetType === 'PopupModal') &&
        project.rootWindowIds.length === 0
      ) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    },
    [project.rootWindowIds.length],
  );

  const handleTreeContainerDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      const raw = e.dataTransfer.getData(DND_MIME_TYPE);
      const payload = activeDragRef.current ?? deserializeDragPayload(raw);
      if (
        payload &&
        payload.kind === 'palette' &&
        (payload.widgetType === 'Window' || payload.widgetType === 'PopupModal') &&
        project.rootWindowIds.length === 0
      ) {
        e.preventDefault();
        onAddNode(
          payload.widgetType,
          payload.widgetType === 'PopupModal' ? null : undefined,
          0,
        );
      }
      resetDragState();
    },
    [onAddNode, project.rootWindowIds.length, resetDragState],
  );

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  // Close context menu if its target node disappeared (e.g. via Undo or external load)
  useEffect(() => {
    if (contextMenu?.targetNodeId && !project.nodes[contextMenu.targetNodeId]) {
      setContextMenu(null);
    }
  }, [contextMenu, project.nodes]);

  const contextMenuState = useMemo(() => {
    if (!contextMenu) return null;
    return buildHierarchyContextMenuState({
      project,
      targetNodeId: contextMenu.targetNodeId,
      selectedIds: effectiveSelectedIds,
      clipboard,
    });
  }, [clipboard, contextMenu, effectiveSelectedIds, project]);

  const handleTreeRowContextMenu = useCallback(
    (node: SceneNode, e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();

      if (!selectedIdSet.has(node.id)) {
        if (onApplySelectionState) {
          onApplySelectionState({
            selectedIds: [node.id],
            primaryId: node.id,
            anchorId: node.id,
          });
        } else if (onSelectNode) {
          onSelectNode(
            node.id,
            { ctrlOrMeta: false, shift: false },
            visibleOrderedIds,
          );
        } else {
          onSelect?.(node.id);
        }
      }

      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        targetNodeId: node.id,
      });
    },
    [onApplySelectionState, onSelect, onSelectNode, selectedIdSet, visibleOrderedIds],
  );

  const handleTreeContainerContextMenu = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        targetNodeId: null,
      });
    },
    [],
  );

  const openContextMenuFromKeyboard = useCallback(() => {
    const container = treeContainerRef.current;
    if (!container) return;

    const activeId =
      project.selectedId && visibleOrderedIds.includes(project.selectedId)
        ? project.selectedId
        : null;

    if (activeId) {
      const rows = container.querySelectorAll<HTMLElement>('[data-tree-node-id]');
      for (const row of rows) {
        if (row.dataset.treeNodeId === activeId) {
          const rect = row.getBoundingClientRect();
          setContextMenu({
            x: Math.round(rect.left + Math.min(140, Math.max(24, rect.width - 24))),
            y: Math.round(rect.bottom),
            targetNodeId: activeId,
          });
          return;
        }
      }
    }

    const containerRect = container.getBoundingClientRect();
    setContextMenu({
      x: Math.round(containerRect.left + 24),
      y: Math.round(containerRect.top + 24),
      targetNodeId: activeId,
    });
  }, [project.selectedId, visibleOrderedIds]);

  const handleContextAddChild = useCallback(
    (parentId: string, widgetType: WidgetType) => {
      setCollapsedNodes((prev) => (prev[parentId] ? { ...prev, [parentId]: false } : prev));
      const parent = project.nodes[parentId];
      const insertIndex = parent ? parent.children.length : 0;
      if (onAddWidgetAt) {
        onAddWidgetAt(widgetType, parentId, insertIndex);
      } else {
        onAddNode(widgetType, parentId, insertIndex);
      }
    },
    [onAddNode, onAddWidgetAt, project.nodes],
  );

  const handleContextPaste = useCallback(
    (targetNodeId: string | null) => {
      if (targetNodeId) {
        const target = project.nodes[targetNodeId];
        if (target && isContainerType(target.type) && collapsedNodes[target.id]) {
          setCollapsedNodes((prev) => ({ ...prev, [target.id]: false }));
        }
      }
      onPasteNodes?.(targetNodeId);
    },
    [collapsedNodes, onPasteNodes, project.nodes],
  );

  const handleTreeKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (renamingNodeId !== null) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
        e.preventDefault();
        e.stopPropagation();
        openContextMenuFromKeyboard();
        return;
      }

      if (e.ctrlKey || e.metaKey) return;

      const isNavKey =
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'Home' ||
        e.key === 'End';

      if (!isNavKey) return;

      e.preventDefault();

      const navResult = computeTreeArrowNavigation({
        project,
        visibleIds: visibleOrderedIds,
        selectedIds: effectiveSelectedIds,
        anchorId: selectionAnchorId ?? project.selectedId,
        collapsedNodes,
        key: e.key,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        filterActive: hierarchyFilter.active,
        autoExpandedIds: hierarchyFilter.autoExpandedIds,
      });

      if (navResult.kind === 'select') {
        if (onApplySelectionState) {
          onApplySelectionState({
            selectedIds: navResult.selectedIds,
            primaryId: navResult.primaryId,
            anchorId: navResult.anchorId,
          });
        } else if (onSelectNode) {
          onSelectNode(
            navResult.primaryId,
            { ctrlOrMeta: false, shift: e.shiftKey },
            visibleOrderedIds,
          );
        } else {
          onSelect?.(navResult.primaryId);
        }
        treeContainerRef.current?.focus({ preventScroll: true });
        scrollTreeNodeIntoView(navResult.primaryId);
        return;
      }

      if (navResult.kind === 'toggleCollapse') {
        setCollapsedNodes((prev) => ({
          ...prev,
          [navResult.nodeId]: navResult.collapsed,
        }));
        treeContainerRef.current?.focus({ preventScroll: true });
        return;
      }

      if (navResult.kind === 'reorder') {
        const idsToMove =
          effectiveSelectedIds.length > 0
            ? [...effectiveSelectedIds]
            : project.selectedId
            ? [project.selectedId]
            : [];
        if (idsToMove.length === 0) return;
        if (onReorderSelection) {
          onReorderSelection(idsToMove, navResult.direction);
        } else if (idsToMove.length === 1) {
          onReorderNode(idsToMove[0], navResult.direction);
        }
        const focusId = project.selectedId ?? idsToMove[0];
        window.requestAnimationFrame(() => {
          scrollTreeNodeIntoView(focusId);
        });
      }
    },
    [
      collapsedNodes,
      effectiveSelectedIds,
      hierarchyFilter.active,
      hierarchyFilter.autoExpandedIds,
      onApplySelectionState,
      onReorderNode,
      onReorderSelection,
      onSelect,
      onSelectNode,
      openContextMenuFromKeyboard,
      project,
      renamingNodeId,
      scrollTreeNodeIntoView,
      selectionAnchorId,
      visibleOrderedIds,
    ],
  );

  const visibleRootIds = useMemo(
    () =>
      hierarchyFilter.active
        ? project.rootWindowIds.filter((id) => hierarchyFilter.visibleIds.has(id))
        : project.rootWindowIds,
    [hierarchyFilter.active, hierarchyFilter.visibleIds, project.rootWindowIds],
  );

  const renderTreeItem = (
    nodeId: string,
    depth: number,
    siblingIndex: number,
    siblingCount: number,
  ): React.ReactNode => {
    const node: SceneNode | undefined = project.nodes[nodeId];
    if (!node) return null;
    if (hierarchyFilter.active && !hierarchyFilter.visibleIds.has(node.id)) {
      return null;
    }

    const isSelected = selectedIdSet.has(node.id);
    const isPrimary = project.selectedId === node.id;
    const isHovered = hoveredId === node.id;
    const isHoveredParent = hoveredParentId === node.id;
    const isContainer = isContainerType(node.type);
    const visibleChildren = hierarchyFilter.active
      ? node.children.filter((cid) => hierarchyFilter.visibleIds.has(cid))
      : node.children;
    const hasChildren = node.children.length > 0;
    const hasVisibleChildren = visibleChildren.length > 0;
    const isAutoExpanded =
      hierarchyFilter.active && hierarchyFilter.autoExpandedIds.has(node.id);
    const isCollapsed = isAutoExpanded ? false : Boolean(collapsedNodes[node.id]);
    const isFilterMatch = hierarchyFilter.active && hierarchyFilter.matchedIds.has(node.id);
    const isContextAncestor = hierarchyFilter.active && !isFilterMatch;
    const isRenaming = renamingNodeId === node.id;
    const isDragging = draggingNodeIds.includes(node.id);
    const activeDropZone =
      dropIndicator?.targetNodeId === node.id ? dropIndicator.zone : null;

    return (
      <div
        key={node.id}
        role="treeitem"
        aria-selected={isSelected}
        aria-expanded={isContainer ? !isCollapsed : undefined}
      >
        <div
          draggable={!isRenaming && !hierarchyFilter.active}
          data-tree-node-id={node.id}
          data-hover-role={isHovered ? 'target' : isHoveredParent ? 'parent' : undefined}
          data-drop-zone={activeDropZone ?? undefined}
          data-filter-match={isFilterMatch ? 'true' : undefined}
          onMouseEnter={() => onHoverNode?.(node.id)}
          onContextMenu={(e) => handleTreeRowContextMenu(node, e)}
          onDragStart={(e) => handleTreeRowDragStart(node, e)}
          onDragOver={(e) => handleTreeRowDragOver(node, e)}
          onDrop={(e) => handleTreeRowDrop(node, e)}
          onDragEnd={resetDragState}
          className={`group relative flex items-center gap-1 pr-2 h-7 text-xs transition-colors ${
            isDragging ? 'opacity-50' : ''
          }`}
          style={{
            paddingLeft: `${8 + depth * 12}px`,
            backgroundColor:
              activeDropZone === 'inside'
                ? 'var(--studio-accent-subtle)'
                : isHoveredParent
                ? 'var(--studio-hover-green-bg)'
                : isHovered
                ? 'var(--studio-hover-blue-bg)'
                : isSelected
                ? 'var(--studio-accent-subtle)'
                : 'transparent',
            borderLeft: isHoveredParent
              ? '2px solid var(--studio-hover-green-border)'
              : isHovered
              ? '2px solid var(--studio-hover-blue-border)'
              : isFilterMatch
              ? '2px solid var(--studio-accent-primary)'
              : '2px solid transparent',
            outline:
              activeDropZone === 'inside'
                ? '1.5px solid var(--studio-accent-primary)'
                : isHoveredParent
                ? '1px solid var(--studio-hover-green-border)'
                : isHovered && !isSelected
                ? '1px solid var(--studio-hover-blue-border)'
                : isSelected && !isPrimary
                ? '1px solid var(--studio-border-strong)'
                : undefined,
            outlineOffset: activeDropZone === 'inside' ? '-1.5px' : '-1px',
            opacity: isContextAncestor && !isSelected ? 0.68 : undefined,
            color: !node.visible
              ? 'var(--studio-text-muted)'
              : isSelected || isFilterMatch || isHovered || isHoveredParent
              ? 'var(--studio-text-primary)'
              : 'var(--studio-text-secondary)',
          }}
        >
          {/* 2px insertion indicator lines for before / after */}
          {activeDropZone === 'before' && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 right-1 h-0.5 z-10"
              style={{
                left: `${8 + depth * 12}px`,
                backgroundColor: 'var(--studio-accent-primary)',
              }}
            />
          )}
          {activeDropZone === 'after' && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-0 right-1 h-0.5 z-10"
              style={{
                left: `${8 + depth * 12}px`,
                backgroundColor: 'var(--studio-accent-primary)',
              }}
            />
          )}

          {isContainer ? (
            <button
              type="button"
              disabled={isAutoExpanded}
              title={
                isAutoExpanded
                  ? 'Temporarily expanded by active filter'
                  : isCollapsed
                  ? 'Expand'
                  : 'Collapse'
              }
              aria-label={isCollapsed ? `Expand ${node.label}` : `Collapse ${node.label}`}
              onClick={() => {
                if (!isAutoExpanded) toggleExpand(node.id);
              }}
              className="w-4 h-4 flex items-center justify-center shrink-0 cursor-pointer disabled:cursor-default bg-transparent border-0 p-0"
              style={{ color: 'var(--studio-text-muted)' }}
            >
              {hasChildren ? (
                isCollapsed ? (
                  <ChevronRight className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )
              ) : (
                <span className="w-3" />
              )}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          {isRenaming ? (
            <input
              ref={renameInputRef}
              type="text"
              aria-label={`Rename ${node.label}`}
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              onBlur={commitInlineRename}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitInlineRename();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  cancelInlineRename();
                }
              }}
              className="studio-input flex-1 min-w-0 h-5 px-1.5 text-xs"
            />
          ) : (
            <button
              type="button"
              onClick={(e) => handleRowSelect(node.id, e)}
              onDoubleClick={(e) => {
                e.stopPropagation();
                startInlineRename(node);
              }}
              className="flex-1 min-w-0 flex items-center justify-between gap-1.5 text-left bg-transparent border-0 p-0 cursor-pointer"
              style={{ color: 'inherit' }}
            >
              <span
                className={`truncate ${
                  isPrimary
                    ? 'font-semibold'
                    : isSelected || isFilterMatch
                    ? 'font-medium'
                    : 'font-normal'
                } ${!node.visible ? 'line-through' : ''}`}
              >
                {node.label}
              </span>
              <span
                className={`font-mono-tabular text-[10px] shrink-0 ${
                  isPrimary ? 'hidden' : 'group-hover:hidden group-focus-within:hidden'
                }`}
                style={{ color: 'var(--studio-text-muted)' }}
              >
                {node.type}
              </span>
            </button>
          )}

          {/* Compact row actions only taking layout space when selected or hovered (hidden while renaming) */}
          {!isRenaming && (
            <div
              className={`items-center gap-0.5 shrink-0 ${
                isPrimary
                  ? 'flex'
                  : isSelected
                  ? 'hidden group-hover:flex group-focus-within:flex'
                  : 'hidden group-hover:flex group-focus-within:flex'
              }`}
            >
              <button
                type="button"
                disabled={siblingIndex === 0 || hierarchyFilter.active}
                aria-label={`Move '${node.label}' up`}
                title={
                  hierarchyFilter.active
                    ? 'Clear filter to reorder siblings'
                    : 'Move up (Alt+Up)'
                }
                onClick={() => onReorderNode(node.id, 'up')}
                className="studio-ghost-btn w-5 h-5 flex items-center justify-center"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={siblingIndex === siblingCount - 1 || hierarchyFilter.active}
                aria-label={`Move '${node.label}' down`}
                title={
                  hierarchyFilter.active
                    ? 'Clear filter to reorder siblings'
                    : 'Move down (Alt+Down)'
                }
                onClick={() => onReorderNode(node.id, 'down')}
                className="studio-ghost-btn w-5 h-5 flex items-center justify-center"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label={node.visible ? `Hide '${node.label}'` : `Show '${node.label}'`}
                title={node.visible ? 'Hide node' : 'Show node'}
                onClick={() => onToggleVisibility(node.id, !node.visible)}
                className="studio-ghost-btn w-5 h-5 flex items-center justify-center"
              >
                {node.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
              </button>
              <button
                type="button"
                aria-label={`Duplicate '${node.label}'`}
                title="Duplicate (Ctrl+D)"
                onClick={() => onDuplicateNode(node.id)}
                className="studio-ghost-btn w-5 h-5 flex items-center justify-center"
              >
                <Copy className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label={`Delete '${node.label}'`}
                title="Delete (Del)"
                onClick={() => onDeleteNode(node.id)}
                className="studio-ghost-btn w-5 h-5 flex items-center justify-center"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          )}
        </div>

        {isContainer && !isCollapsed && hasVisibleChildren && (
          <div role="group">
            {visibleChildren.map((cid, idx) =>
              renderTreeItem(cid, depth + 1, idx, visibleChildren.length),
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className="flex flex-col border-r shrink-0 overflow-hidden"
      style={{
        width: 'var(--sidebar-left-width)',
        backgroundColor: 'var(--studio-surface-1)',
        borderColor: 'var(--studio-border-subtle)',
      }}
      aria-label="Scene Hierarchy and Widget Palette"
    >
      {/* Top half: Hierarchy Tree */}
      <section
        className="flex flex-col flex-1 min-h-0 border-b"
        style={{ borderColor: 'var(--studio-border-subtle)' }}
      >
        <div
          className="flex items-center justify-between gap-1 px-2.5 h-9 border-b shrink-0"
          style={{ borderColor: 'var(--studio-border-subtle)' }}
        >
          <div className="flex items-center gap-1 min-w-0">
            <h2
              className="text-xs font-semibold tracking-tight shrink-0"
              style={{ color: 'var(--studio-text-primary)' }}
            >
              Hierarchy
            </h2>
            {effectiveSelectedIds.length > 1 && (
              <span
                data-testid="hierarchy-selection-badge"
                title={`${effectiveSelectedIds.length} items selected`}
                className="font-mono-tabular text-[10px] px-1 py-0.5 rounded-xs shrink-0 whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--studio-accent-subtle)',
                  color: 'var(--studio-text-primary)',
                  border: '1px solid var(--studio-border-strong)',
                }}
              >
                {effectiveSelectedIds.length} sel
              </span>
            )}
            {draggingNodeIds.length > 1 && (
              <span
                className="font-mono-tabular text-[10px] px-1 py-0.5 rounded-xs shrink-0 whitespace-nowrap"
                style={{
                  backgroundColor: 'var(--studio-surface-3)',
                  color: 'var(--studio-text-secondary)',
                }}
              >
                {draggingNodeIds.length} drag
              </span>
            )}
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={!hasCollapsibleContainers}
              onClick={handleExpandAll}
              title="Expand all containers"
              aria-label="Expand all containers"
              className="studio-ghost-btn w-5 h-5 flex items-center justify-center shrink-0"
            >
              <UnfoldVertical className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!hasCollapsibleContainers}
              onClick={handleCollapseAll}
              title="Collapse all containers"
              aria-label="Collapse all containers"
              className="studio-ghost-btn w-5 h-5 flex items-center justify-center shrink-0"
            >
              <FoldVertical className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onAddNode('Window')}
              className="studio-ghost-btn h-6 px-1.5 text-xs flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3 h-3" />
              <span>Window</span>
            </button>
          </div>
        </div>

        {/* Hierarchy Search Bar */}
        <div
          className="px-2 py-1.5 border-b shrink-0 flex items-center gap-1.5"
          style={{ borderColor: 'var(--studio-border-subtle)' }}
        >
          <div className="relative flex-1 min-w-0">
            <Search
              className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--studio-text-muted)' }}
              aria-hidden="true"
            />
            <input
              type="text"
              role="searchbox"
              aria-label="Filter hierarchy"
              value={hierarchySearch}
              onChange={(e) => setHierarchySearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  setHierarchySearch('');
                  treeContainerRef.current?.focus();
                }
              }}
              placeholder="Filter hierarchy..."
              className="studio-input w-full pl-7 pr-6 h-6 text-xs"
            />
            {hierarchySearch.length > 0 && (
              <button
                type="button"
                aria-label="Clear hierarchy filter"
                title="Clear filter (Esc)"
                onClick={() => {
                  setHierarchySearch('');
                  treeContainerRef.current?.focus();
                }}
                className="studio-ghost-btn w-4 h-4 flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          {hierarchyFilter.active && (
            <span
              data-testid="hierarchy-filter-count"
              className="font-mono-tabular text-[10px] shrink-0 whitespace-nowrap"
              style={{ color: 'var(--studio-text-muted)' }}
            >
              {hierarchyFilter.matchCount}{' '}
              {hierarchyFilter.matchCount === 1 ? 'match' : 'matches'}
            </span>
          )}
        </div>

        <div
          ref={treeContainerRef}
          role="tree"
          tabIndex={0}
          aria-label="ImGui Scene Tree"
          aria-multiselectable="true"
          onMouseLeave={() => onHoverNode?.(null)}
          onKeyDown={handleTreeKeyDown}
          onContextMenu={handleTreeContainerContextMenu}
          onDragLeave={handleTreeContainerDragLeave}
          onDragOver={handleTreeContainerDragOver}
          onDrop={handleTreeContainerDrop}
          className="flex-1 overflow-y-auto studio-scroll py-1 focus:outline-none"
        >
          {project.rootWindowIds.length === 0 ? (
            <div
              className="px-3 py-6 text-center text-xs"
              style={{ color: 'var(--studio-text-muted)' }}
            >
              No windows in scene.
            </div>
          ) : hierarchyFilter.active && hierarchyFilter.matchCount === 0 ? (
            <div
              data-testid="hierarchy-filter-empty"
              className="px-3 py-6 text-center text-xs"
              style={{ color: 'var(--studio-text-muted)' }}
            >
              No nodes match &quot;{hierarchyFilter.query}&quot;.
            </div>
          ) : (
            visibleRootIds.map((winId, idx) =>
              renderTreeItem(winId, 0, idx, visibleRootIds.length),
            )
          )}
        </div>

        {contextMenu && contextMenuState && (
          <HierarchyContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            menuState={contextMenuState}
            scrollContainerRef={treeContainerRef}
            onClose={closeContextMenu}
            onAddWindow={() => onAddNode('Window')}
            onAddChild={handleContextAddChild}
            onRename={(nodeId) => {
              const target = project.nodes[nodeId];
              if (target) startInlineRename(target);
            }}
            onDuplicate={(nodeIds) => {
              if (onDuplicateNodes) {
                onDuplicateNodes(nodeIds);
              } else if (nodeIds.length === 1) {
                onDuplicateNode(nodeIds[0]);
              }
            }}
            onCopy={(nodeIds) => onCopyNodes?.(nodeIds)}
            onCut={(nodeIds) => onCutNodes?.(nodeIds)}
            onPaste={handleContextPaste}
            onSetVisible={(nodeIds, visible) => {
              if (onSetNodesVisible) {
                onSetNodesVisible(nodeIds, visible);
              } else if (nodeIds.length === 1) {
                onToggleVisibility(nodeIds[0], visible);
              }
            }}
            onWrap={(nodeIds, containerType) => onWrapNodes?.(nodeIds, containerType)}
            onUnwrap={(nodeId) => onUnwrapNode?.(nodeId)}
            onDelete={(nodeIds) => {
              if (onDeleteNodes) {
                onDeleteNodes(nodeIds);
              } else if (nodeIds.length === 1) {
                onDeleteNode(nodeIds[0]);
              }
            }}
          />
        )}
      </section>

      {/* Bottom half: Widget Palette */}
      <section className="flex flex-col flex-1 min-h-0">
        <div
          className="flex flex-col gap-2 px-3 py-2 border-b shrink-0"
          style={{ borderColor: 'var(--studio-border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <h2
              className="text-xs font-semibold tracking-tight"
              style={{ color: 'var(--studio-text-primary)' }}
            >
              Widget Palette
            </h2>
            <span
              className="text-[11px] font-mono-tabular"
              style={{ color: 'var(--studio-text-muted)' }}
            >
              {filteredPalette.length} items
            </span>
          </div>

          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--studio-text-muted)' }}
            />
            <input
              type="search"
              aria-label="Search widgets"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter widgets..."
              className="studio-input w-full pl-7"
            />
          </div>

          <div
            className="flex items-center gap-1"
            role="group"
            aria-label="Filter palette by category"
          >
            {(['All', ...CATEGORIES] as const).map((cat) => {
              const active = activeCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveCategory(cat)}
                  className="flex-1 h-6 text-[11px] font-medium rounded-xs cursor-pointer transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: active
                      ? 'var(--studio-accent-subtle)'
                      : 'var(--studio-surface-2)',
                    color: active
                      ? 'var(--studio-text-primary)'
                      : 'var(--studio-text-secondary)',
                    border: '1px solid var(--studio-border-subtle)',
                  }}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        <div className="relative flex-1 min-h-0">
          <div
            className="h-full overflow-y-auto studio-scroll px-2 pt-2.5 pb-3 space-y-1.5 scroll-pt-3"
            onScroll={(e) => {
              const scrolled = e.currentTarget.scrollTop > 2;
              if (scrolled !== paletteScrolled) {
                setPaletteScrolled(scrolled);
              }
            }}
          >
            {filteredPalette.map((item) => {
              const canInsert =
                item.type === 'Window' ||
                item.type === 'PopupModal' ||
                resolveTargetContainerId(project, item.type, project.selectedId) !== null;
              const disabledReason =
                item.type === 'TabItem'
                  ? 'Add a TabBar first to insert a TabItem'
                  : item.type === 'Menu'
                  ? 'Add a MenuBar first to insert a Menu'
                  : item.type === 'MenuItem'
                  ? 'Add a Menu first to insert a MenuItem'
                  : item.type === 'MenuBar'
                  ? 'Select a Window, Child, or PopupModal to insert a MenuBar'
                  : 'Add a Window first';
              return (
                <button
                  key={item.type}
                  type="button"
                  disabled={!canInsert}
                  draggable={canInsert}
                  data-palette-type={item.type}
                  onDragStart={(e) => handlePaletteDragStart(item.type, e)}
                  onDragEnd={resetDragState}
                  onClick={() => onAddNode(item.type)}
                  title={
                    canInsert
                      ? `Click to add or drag into Hierarchy — ${item.label}: ${item.shortDesc}`
                      : disabledReason
                  }
                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-xs text-left border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{
                    backgroundColor: 'var(--studio-surface-2)',
                    borderColor: 'var(--studio-border-subtle)',
                  }}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <GripVertical
                      className="w-3 h-3 shrink-0 opacity-45"
                      style={{ color: 'var(--studio-text-muted)' }}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <div
                        className="text-xs font-medium truncate"
                        style={{ color: 'var(--studio-text-primary)' }}
                      >
                        {item.label}
                      </div>
                      <div
                        className="text-[11px] truncate"
                        style={{ color: 'var(--studio-text-muted)' }}
                      >
                        {item.shortDesc}
                      </div>
                    </div>
                  </div>
                  <Plus
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--studio-text-secondary)' }}
                  />
                </button>
              );
            })}
            {filteredPalette.length === 0 && (
              <div
                className="py-6 text-center text-xs"
                style={{ color: 'var(--studio-text-muted)' }}
              >
                No widgets match "{search}".
              </div>
            )}
          </div>
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute top-0 inset-x-0 h-5 transition-opacity duration-150 ${
              paletteScrolled ? 'opacity-100' : 'opacity-0'
            }`}
            style={{
              background: 'linear-gradient(to bottom, var(--studio-surface-1) 0%, transparent 100%)',
              boxShadow: 'inset 0 6px 8px -6px rgba(0, 0, 0, 0.32)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 inset-x-0 h-4"
            style={{
              background: 'linear-gradient(to top, var(--studio-surface-1) 0%, transparent 100%)',
            }}
          />
        </div>
      </section>
    </aside>
  );
};
