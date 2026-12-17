import {
  canAcceptChild,
  isContainerType,
  PALETTE_CATALOG,
  type PaletteItemMeta,
} from '../model/defaults';
import type {
  NodeType,
  PaletteCategory,
  ProjectState,
  SceneNode,
} from '../model/types';
import {
  canUnwrapNode,
  canWrapNodes,
  type ClipboardPayload,
  pasteNodesIntoProject,
  type WrapContainerType,
} from './projectStore';
import {
  flattenVisibleTreeIds,
  getRootWindowId,
  normalizeTopLevelSelection,
} from './selection';

export interface HierarchyFilterResult {
  active: boolean;
  query: string;
  matchedIds: Set<string>;
  visibleIds: Set<string>;
  autoExpandedIds: Set<string>;
  matchCount: number;
}

export interface TreeArrowNavigationParams {
  project: ProjectState;
  visibleIds: readonly string[];
  selectedIds: readonly string[];
  anchorId: string | null;
  collapsedNodes: Readonly<Record<string, boolean>>;
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  filterActive?: boolean;
  autoExpandedIds?: ReadonlySet<string>;
}

export type TreeArrowNavigationResult =
  | {
      kind: 'select';
      selectedIds: string[];
      primaryId: string;
      anchorId: string;
    }
  | {
      kind: 'toggleCollapse';
      nodeId: string;
      collapsed: boolean;
    }
  | {
      kind: 'reorder';
      direction: 'up' | 'down';
    }
  | {
      kind: 'noop';
    };

export type BatchReorderPlan =
  | {
      kind: 'single';
      nodeId: string;
      direction: 'up' | 'down';
    }
  | {
      kind: 'group';
      nodeIds: string[];
      targetParentId: string;
      targetIndex: number;
    }
  | {
      kind: 'noop';
    };

/**
 * Computes a case-insensitive filter across the scene hierarchy by `node.label` or `node.type`.
 * Preserves the full ancestor chain for every matched node in `visibleIds` and marks all
 * ancestors in `autoExpandedIds` without mutating user `collapsedNodes`.
 */
export function computeHierarchyFilter(
  project: ProjectState,
  rawQuery: string,
): HierarchyFilterResult {
  const query = rawQuery.trim();
  const matchedIds = new Set<string>();
  const visibleIds = new Set<string>();
  const autoExpandedIds = new Set<string>();

  if (query.length === 0) {
    return {
      active: false,
      query: '',
      matchedIds,
      visibleIds,
      autoExpandedIds,
      matchCount: 0,
    };
  }

  const qLower = query.toLowerCase();
  const visited = new Set<string>();

  const markAncestors = (node: SceneNode) => {
    let cursor: SceneNode | undefined = node;
    const seen = new Set<string>([node.id]);

    while (cursor && cursor.type !== 'Window' && cursor.parentId !== '') {
      const parentId: string = cursor.parentId;
      if (seen.has(parentId)) break;
      seen.add(parentId);

      const parent: SceneNode | undefined = project.nodes[parentId];
      if (!parent) break;

      visibleIds.add(parent.id);
      autoExpandedIds.add(parent.id);
      cursor = parent;
    }
  };

  const visit = (nodeId: string) => {
    if (visited.has(nodeId)) return;
    const node = project.nodes[nodeId];
    if (!node) return;
    visited.add(nodeId);

    const matches =
      node.label.toLowerCase().includes(qLower) ||
      node.type.toLowerCase().includes(qLower);

    if (matches) {
      matchedIds.add(node.id);
      visibleIds.add(node.id);
      markAncestors(node);
    }

    for (const childId of node.children) {
      visit(childId);
    }
  };

  for (const rootId of project.rootWindowIds) {
    visit(rootId);
  }

  return {
    active: true,
    query,
    matchedIds,
    visibleIds,
    autoExpandedIds,
    matchCount: matchedIds.size,
  };
}

/**
 * Returns a flat list of node IDs in exact visual tree order, respecting both
 * user `collapsedNodes` and an optional active `HierarchyFilterResult`.
 */
export function getEffectiveVisibleTreeIds(
  project: ProjectState,
  collapsedNodes: Readonly<Record<string, boolean>>,
  filterResult: HierarchyFilterResult,
): string[] {
  if (!filterResult.active) {
    return flattenVisibleTreeIds(project, collapsedNodes);
  }

  const result: string[] = [];
  const visited = new Set<string>();

  const visit = (nodeId: string) => {
    if (visited.has(nodeId)) return;
    if (!filterResult.visibleIds.has(nodeId)) return;
    const node = project.nodes[nodeId];
    if (!node) return;
    visited.add(nodeId);
    result.push(nodeId);

    const effectivelyExpanded =
      filterResult.autoExpandedIds.has(nodeId) || !collapsedNodes[nodeId];

    if (effectivelyExpanded && node.children.length > 0) {
      for (const childId of node.children) {
        visit(childId);
      }
    }
  };

  for (const rootId of project.rootWindowIds) {
    visit(rootId);
  }

  return result;
}

/**
 * Builds a `collapsedNodes` map marking every container with at least one child as collapsed.
 * Leaf nodes and empty containers are omitted.
 */
export function buildCollapseAllMap(project: ProjectState): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  const visited = new Set<string>();

  const visit = (nodeId: string) => {
    if (visited.has(nodeId)) return;
    const node = project.nodes[nodeId];
    if (!node) return;
    visited.add(nodeId);

    if (isContainerType(node.type) && node.children.length > 0) {
      map[node.id] = true;
      for (const childId of node.children) {
        visit(childId);
      }
    }
  };

  for (const rootId of project.rootWindowIds) {
    visit(rootId);
  }

  return map;
}

/**
 * Plans an atomic Alt+ArrowUp / Alt+ArrowDown reorder for either a single selected node
 * (root window or nested widget) or a group of selected siblings sharing the same parent.
 */
export function computeBatchReorderPlan(
  project: ProjectState,
  selectedIds: readonly string[],
  direction: 'up' | 'down',
): BatchReorderPlan {
  const normalized = normalizeTopLevelSelection(project.nodes, selectedIds);
  if (normalized.length === 0) return { kind: 'noop' };

  if (normalized.length === 1) {
    const nodeId = normalized[0];
    const node = project.nodes[nodeId];
    if (!node) return { kind: 'noop' };

    const isRoot = node.type === 'Window' || node.parentId === '';
    if (isRoot) {
      const idx = project.rootWindowIds.indexOf(nodeId);
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (idx < 0 || targetIdx < 0 || targetIdx >= project.rootWindowIds.length) {
        return { kind: 'noop' };
      }
      return { kind: 'single', nodeId, direction };
    }

    const parent = project.nodes[node.parentId];
    if (!parent) return { kind: 'noop' };
    const idx = parent.children.indexOf(nodeId);
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || targetIdx < 0 || targetIdx >= parent.children.length) {
      return { kind: 'noop' };
    }
    return { kind: 'single', nodeId, direction };
  }

  // Multi-selection: every normalized node must be a nested widget under the same parent
  let sharedParentId: string | null = null;
  for (const id of normalized) {
    const node = project.nodes[id];
    if (!node || node.type === 'Window' || node.parentId === '') {
      return { kind: 'noop' };
    }
    if (sharedParentId === null) {
      sharedParentId = node.parentId;
    } else if (sharedParentId !== node.parentId) {
      return { kind: 'noop' };
    }
  }

  if (!sharedParentId) return { kind: 'noop' };
  const parent = project.nodes[sharedParentId];
  if (!parent) return { kind: 'noop' };

  const selectedSet = new Set(normalized);
  const orderedIndices: number[] = [];
  const orderedIds: string[] = [];

  parent.children.forEach((cid, idx) => {
    if (selectedSet.has(cid)) {
      orderedIndices.push(idx);
      orderedIds.push(cid);
    }
  });

  if (orderedIds.length !== normalized.length || orderedIndices.length === 0) {
    return { kind: 'noop' };
  }

  const firstIdx = orderedIndices[0];
  const lastIdx = orderedIndices[orderedIndices.length - 1];

  if (direction === 'up') {
    if (firstIdx <= 0) return { kind: 'noop' };
    return {
      kind: 'group',
      nodeIds: orderedIds,
      targetParentId: sharedParentId,
      targetIndex: firstIdx - 1,
    };
  }

  if (lastIdx >= parent.children.length - 1) return { kind: 'noop' };
  return {
    kind: 'group',
    nodeIds: orderedIds,
    targetParentId: sharedParentId,
    targetIndex: lastIdx + 2,
  };
}

/**
 * Pure keyboard navigation reducer for the Hierarchy tree (`role="tree"`).
 * Enforces the single-root-window invariant for Shift+Arrow range selection.
 */
export function computeTreeArrowNavigation(
  params: TreeArrowNavigationParams,
): TreeArrowNavigationResult {
  const {
    project,
    visibleIds,
    selectedIds,
    anchorId,
    collapsedNodes,
    key,
    shiftKey,
    altKey,
    filterActive = false,
    autoExpandedIds,
  } = params;

  if (visibleIds.length === 0) {
    return { kind: 'noop' };
  }

  const primaryId =
    project.selectedId && visibleIds.includes(project.selectedId)
      ? project.selectedId
      : selectedIds.length > 0 && visibleIds.includes(selectedIds[selectedIds.length - 1])
      ? selectedIds[selectedIds.length - 1]
      : null;

  // Alt+ArrowUp / Alt+ArrowDown -> reorder selection within its parent
  if (altKey) {
    if (key !== 'ArrowUp' && key !== 'ArrowDown') {
      return { kind: 'noop' };
    }
    if (filterActive) {
      return { kind: 'noop' };
    }
    const direction: 'up' | 'down' = key === 'ArrowUp' ? 'up' : 'down';
    const effectiveIds =
      selectedIds.length > 0 ? selectedIds : primaryId ? [primaryId] : [];
    const plan = computeBatchReorderPlan(project, effectiveIds, direction);
    if (plan.kind === 'noop') {
      return { kind: 'noop' };
    }
    return { kind: 'reorder', direction };
  }

  const buildSingleSelect = (targetId: string): TreeArrowNavigationResult => ({
    kind: 'select',
    selectedIds: [targetId],
    primaryId: targetId,
    anchorId: targetId,
  });

  if (key === 'Home' || key === 'End') {
    if (!shiftKey || !primaryId) {
      const targetId = key === 'Home' ? visibleIds[0] : visibleIds[visibleIds.length - 1];
      if (primaryId === targetId && selectedIds.length === 1) {
        return { kind: 'noop' };
      }
      return buildSingleSelect(targetId);
    }

    const currentRootId = getRootWindowId(project.nodes, primaryId);
    if (!currentRootId) return { kind: 'noop' };

    const sameRootIndices: number[] = [];
    visibleIds.forEach((id, idx) => {
      if (getRootWindowId(project.nodes, id) === currentRootId) {
        sameRootIndices.push(idx);
      }
    });
    if (sameRootIndices.length === 0) return { kind: 'noop' };

    const targetIdx =
      key === 'Home' ? sameRootIndices[0] : sameRootIndices[sameRootIndices.length - 1];
    const targetId = visibleIds[targetIdx];

    const validAnchor =
      anchorId &&
      visibleIds.includes(anchorId) &&
      getRootWindowId(project.nodes, anchorId) === currentRootId
        ? anchorId
        : primaryId;
    const anchorIdx = visibleIds.indexOf(validAnchor);
    if (anchorIdx < 0) return buildSingleSelect(targetId);

    const start = Math.min(anchorIdx, targetIdx);
    const end = Math.max(anchorIdx, targetIdx);
    const rangeIds = visibleIds
      .slice(start, end + 1)
      .filter(
        (id) =>
          Boolean(project.nodes[id]) &&
          getRootWindowId(project.nodes, id) === currentRootId,
      );

    return {
      kind: 'select',
      selectedIds: rangeIds.length > 0 ? rangeIds : [targetId],
      primaryId: targetId,
      anchorId: validAnchor,
    };
  }

  if (key === 'ArrowDown' || key === 'ArrowUp') {
    if (!primaryId) {
      const fallbackId = key === 'ArrowDown' ? visibleIds[0] : visibleIds[visibleIds.length - 1];
      return buildSingleSelect(fallbackId);
    }

    const currentIdx = visibleIds.indexOf(primaryId);
    if (currentIdx < 0) return { kind: 'noop' };

    const nextIdx = key === 'ArrowDown' ? currentIdx + 1 : currentIdx - 1;
    if (nextIdx < 0 || nextIdx >= visibleIds.length) {
      return { kind: 'noop' };
    }

    const nextId = visibleIds[nextIdx];
    if (!shiftKey) {
      return buildSingleSelect(nextId);
    }

    // Shift+ArrowUp / Shift+ArrowDown: strictly stop at root-window boundaries
    const currentRootId = getRootWindowId(project.nodes, primaryId);
    const nextRootId = getRootWindowId(project.nodes, nextId);
    if (!currentRootId || nextRootId !== currentRootId) {
      return { kind: 'noop' };
    }

    const validAnchor =
      anchorId &&
      visibleIds.includes(anchorId) &&
      getRootWindowId(project.nodes, anchorId) === currentRootId
        ? anchorId
        : primaryId;
    const anchorIdx = visibleIds.indexOf(validAnchor);
    if (anchorIdx < 0) {
      return buildSingleSelect(nextId);
    }

    const start = Math.min(anchorIdx, nextIdx);
    const end = Math.max(anchorIdx, nextIdx);
    const rangeIds = visibleIds
      .slice(start, end + 1)
      .filter(
        (id) =>
          Boolean(project.nodes[id]) &&
          getRootWindowId(project.nodes, id) === currentRootId,
      );

    if (rangeIds.length === 0) {
      return { kind: 'noop' };
    }

    return {
      kind: 'select',
      selectedIds: rangeIds,
      primaryId: nextId,
      anchorId: validAnchor,
    };
  }

  if (key === 'ArrowRight') {
    if (shiftKey || !primaryId) return { kind: 'noop' };
    const node = project.nodes[primaryId];
    if (!node || !isContainerType(node.type) || node.children.length === 0) {
      return { kind: 'noop' };
    }

    const isAutoExpanded = Boolean(filterActive && autoExpandedIds?.has(node.id));
    const isEffectivelyCollapsed = isAutoExpanded ? false : Boolean(collapsedNodes[node.id]);

    if (isEffectivelyCollapsed) {
      return { kind: 'toggleCollapse', nodeId: node.id, collapsed: false };
    }

    const firstVisibleChild = node.children.find((cid) => visibleIds.includes(cid));
    if (firstVisibleChild) {
      return buildSingleSelect(firstVisibleChild);
    }
    return { kind: 'noop' };
  }

  if (key === 'ArrowLeft') {
    if (shiftKey || !primaryId) return { kind: 'noop' };
    const node = project.nodes[primaryId];
    if (!node) return { kind: 'noop' };

    const isContainerWithChildren = isContainerType(node.type) && node.children.length > 0;
    const isAutoExpanded = Boolean(filterActive && autoExpandedIds?.has(node.id));
    const isEffectivelyCollapsed = isAutoExpanded ? false : Boolean(collapsedNodes[node.id]);

    if (isContainerWithChildren && !isEffectivelyCollapsed && !isAutoExpanded) {
      return { kind: 'toggleCollapse', nodeId: node.id, collapsed: true };
    }

    if (node.type !== 'Window' && node.parentId !== '' && visibleIds.includes(node.parentId)) {
      return buildSingleSelect(node.parentId);
    }
    return { kind: 'noop' };
  }

  return { kind: 'noop' };
}

/**
 * Clamps a floating menu coordinate `(x, y)` inside the viewport with a safety `margin`.
 * Guarantees non-negative coordinates even when the viewport is narrower than the menu.
 */
export function clampMenuPosition(
  x: number,
  y: number,
  menuWidth: number,
  menuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
): { left: number; top: number } {
  const safeMargin = Math.max(0, margin);
  const maxLeft = Math.max(safeMargin, viewportWidth - menuWidth - safeMargin);
  const maxTop = Math.max(safeMargin, viewportHeight - menuHeight - safeMargin);

  return {
    left: Math.max(safeMargin, Math.min(x, maxLeft)),
    top: Math.max(safeMargin, Math.min(y, maxTop)),
  };
}

export const WRAP_CONTAINER_TYPES: readonly WrapContainerType[] = [
  'Group',
  'Child',
  'CollapsingHeader',
  'TreeNode',
];

const PALETTE_CATEGORY_ORDER: readonly PaletteCategory[] = [
  'Containers',
  'Widgets',
  'Layout',
];

export interface ValidChildPaletteGroup {
  category: PaletteCategory;
  items: PaletteItemMeta[];
}

export type HierarchyContextMenuMode = 'single' | 'multi' | 'empty';

export interface HierarchyContextMenuState {
  mode: HierarchyContextMenuMode;
  targetNodeId: string | null;
  selectedIds: string[];
  headerLabel: string | null;
  canAddChild: boolean;
  addChildGroups: ValidChildPaletteGroup[];
  canRename: boolean;
  canDuplicate: boolean;
  canCopy: boolean;
  canCut: boolean;
  canPaste: boolean;
  visibilityAction: 'hide' | 'show' | null;
  visibilityLabel: string | null;
  wrapOptions: { containerType: WrapContainerType; enabled: boolean }[];
  canWrapAny: boolean;
  canUnwrap: boolean;
  canDelete: boolean;
  isEditMode: boolean;
}

/**
 * Computes a clamped position for a submenu anchored beside a parent menu item,
 * flipping to the left side when there is insufficient room on the right.
 */
export function computeSubmenuPosition(
  parentRect: { left: number; right: number; top: number },
  submenuWidth: number,
  submenuHeight: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = 8,
  gap = 2,
): { left: number; top: number; flippedLeft: boolean } {
  const safeMargin = Math.max(0, margin);
  const fitsRight = parentRect.right + gap + submenuWidth <= viewportWidth - safeMargin;
  const rawLeft = fitsRight
    ? parentRect.right + gap
    : parentRect.left - gap - submenuWidth;

  const clamped = clampMenuPosition(
    rawLeft,
    parentRect.top - 4,
    submenuWidth,
    submenuHeight,
    viewportWidth,
    viewportHeight,
    safeMargin,
  );

  return {
    ...clamped,
    flippedLeft: !fitsRight,
  };
}

/**
 * Returns `PALETTE_CATALOG` items accepted as direct children of `parentType`
 * per `canAcceptChild`, grouped by category (`Containers`, `Widgets`, `Layout`).
 */
export function getValidChildPaletteItems(
  parentType: NodeType,
): ValidChildPaletteGroup[] {
  if (!isContainerType(parentType)) return [];

  const groups: ValidChildPaletteGroup[] = [];
  for (const category of PALETTE_CATEGORY_ORDER) {
    const items = PALETTE_CATALOG.filter(
      (item) => item.category === category && canAcceptChild(parentType, item.type),
    );
    if (items.length > 0) {
      groups.push({ category, items });
    }
  }
  return groups;
}

/**
 * Checks whether `clipboard` can legally be pasted into `targetNodeId`
 * (or into the scene when `targetNodeId === null`).
 */
export function canPasteIntoTarget(
  project: ProjectState,
  clipboard: ClipboardPayload | null,
  targetNodeId: string | null,
): boolean {
  if (!clipboard || clipboard.rootIds.length === 0) return false;

  const validSources = clipboard.rootIds
    .map((id) => clipboard.nodes[id])
    .filter((node): node is SceneNode => Boolean(node));
  if (validSources.length === 0) return false;

  // Empty-area paste: check if pasting into the scene succeeds
  if (targetNodeId === null) {
    return pasteNodesIntoProject(project, clipboard).pastedIds.length > 0;
  }

  const targetNode = project.nodes[targetNodeId];
  if (!targetNode) return false;

  if (clipboard.isRootWindowPayload) {
    const hasWindow = validSources.some((n) => n.type === 'Window');
    if (hasWindow) {
      return targetNode.type === 'Window' || targetNode.parentId === '';
    }
    // Root PopupModal payload: can paste inside a Window or alongside root windows
    if (targetNode.type === 'Window' || targetNode.parentId === '') {
      return true;
    }
    return false;
  }

  // Nested widget payload: strict compatibility with target container or target leaf's parent
  if (isContainerType(targetNode.type)) {
    return validSources.some(
      (src) => src.type !== 'Window' && canAcceptChild(targetNode.type, src.type),
    );
  }

  if (targetNode.type !== 'Window' && targetNode.parentId !== '') {
    const parent = project.nodes[targetNode.parentId];
    if (!parent) return false;
    return validSources.some(
      (src) => src.type !== 'Window' && canAcceptChild(parent.type, src.type),
    );
  }

  return false;
}

/**
 * Pure builder for the Hierarchy right-click context menu across single-node,
 * multi-selection, and empty-area modes.
 */
export function buildHierarchyContextMenuState(params: {
  project: ProjectState;
  targetNodeId: string | null;
  selectedIds: readonly string[];
  clipboard: ClipboardPayload | null;
}): HierarchyContextMenuState {
  const { project, targetNodeId, selectedIds, clipboard } = params;
  const isEditMode = project.viewport.mode === 'edit';

  if (targetNodeId === null || !project.nodes[targetNodeId]) {
    return {
      mode: 'empty',
      targetNodeId: null,
      selectedIds: [],
      headerLabel: null,
      canAddChild: false,
      addChildGroups: [],
      canRename: false,
      canDuplicate: false,
      canCopy: false,
      canCut: false,
      canPaste: isEditMode && canPasteIntoTarget(project, clipboard, null),
      visibilityAction: null,
      visibilityLabel: null,
      wrapOptions: [],
      canWrapAny: false,
      canUnwrap: false,
      canDelete: false,
      isEditMode,
    };
  }

  const validSelected = selectedIds.filter((id) => Boolean(project.nodes[id]));
  const isMultiMode = validSelected.length > 1 && validSelected.includes(targetNodeId);

  if (isMultiMode) {
    const allVisible = validSelected.every((id) => project.nodes[id]?.visible !== false);
    const wrapOptions = WRAP_CONTAINER_TYPES.map((containerType) => ({
      containerType,
      enabled: canWrapNodes(project, validSelected, containerType),
    }));

    return {
      mode: 'multi',
      targetNodeId,
      selectedIds: validSelected,
      headerLabel: `${validSelected.length} items selected`,
      canAddChild: false,
      addChildGroups: [],
      canRename: false,
      canDuplicate: true,
      canCopy: true,
      canCut: isEditMode,
      canPaste: false,
      visibilityAction: allVisible ? 'hide' : 'show',
      visibilityLabel: allVisible ? 'Hide All' : 'Show All',
      wrapOptions,
      canWrapAny: wrapOptions.some((opt) => opt.enabled),
      canUnwrap: false,
      canDelete: isEditMode,
      isEditMode,
    };
  }

  const node = project.nodes[targetNodeId];
  const addChildGroups = getValidChildPaletteItems(node.type);
  const wrapOptions = WRAP_CONTAINER_TYPES.map((containerType) => ({
    containerType,
    enabled: canWrapNodes(project, [targetNodeId], containerType),
  }));

  return {
    mode: 'single',
    targetNodeId,
    selectedIds: [targetNodeId],
    headerLabel: null,
    canAddChild: isContainerType(node.type) && addChildGroups.length > 0,
    addChildGroups,
    canRename: true,
    canDuplicate: true,
    canCopy: true,
    canCut: isEditMode,
    canPaste: isEditMode && canPasteIntoTarget(project, clipboard, targetNodeId),
    visibilityAction: node.visible ? 'hide' : 'show',
    visibilityLabel: node.visible ? 'Hide' : 'Show',
    wrapOptions,
    canWrapAny: wrapOptions.some((opt) => opt.enabled),
    canUnwrap: canUnwrapNode(project, targetNodeId),
    canDelete: isEditMode,
    isEditMode,
  };
}

