import { canAcceptChild, isContainerType } from '../model/defaults';
import type { NodeType, ProjectState, WidgetType } from '../model/types';
import { isDescendantOf } from '../store/projectStore';
import { normalizeTopLevelSelection } from '../store/selection';

export const DND_MIME_TYPE = 'application/x-imgui-studio-dnd';

export type TreeDragPayload =
  | { kind: 'nodes'; nodeIds: string[] }
  | { kind: 'palette'; widgetType: NodeType };

export type DropZone = 'before' | 'inside' | 'after';

export type TreeDropAction =
  | { type: 'REORDER_ROOT_WINDOW'; nodeId: string; targetIndex: number }
  | { type: 'MOVE_NODES'; nodeIds: string[]; targetParentId: string; targetIndex: number }
  | { type: 'ADD_WIDGET_AT'; widgetType: WidgetType; targetParentId: string; insertIndex: number }
  | { type: 'ADD_ROOT_NODE'; nodeType: 'Window' | 'PopupModal'; insertIndex: number };

export type TreeDropResolution =
  | {
      valid: true;
      targetNodeId: string;
      zone: DropZone;
      action: TreeDropAction;
    }
  | { valid: false };

export interface ComputeTreeDropTargetParams {
  project: ProjectState;
  payload: TreeDragPayload | null;
  targetNodeId: string;
  /** Vertical pointer offset within target row, normalized to [0, 1] */
  relativeY: number;
}

function resolveZone(isContainer: boolean, relativeY: number): DropZone {
  const clamped = Math.max(0, Math.min(1, relativeY));
  if (isContainer) {
    if (clamped < 0.25) return 'before';
    if (clamped > 0.75) return 'after';
    return 'inside';
  }
  return clamped < 0.5 ? 'before' : 'after';
}

/**
 * Pure drop-target calculator and validator for both hierarchy tree dragging
 * and Widget Palette -> Hierarchy dropping.
 */
export function computeTreeDropTarget(
  params: ComputeTreeDropTargetParams,
): TreeDropResolution {
  const { project, payload, targetNodeId, relativeY } = params;
  if (!payload) return { valid: false };

  const targetNode = project.nodes[targetNodeId];
  if (!targetNode) return { valid: false };

  const targetIsRoot = targetNode.type === 'Window' || targetNode.parentId === '';
  const targetIsContainer = isContainerType(targetNode.type);
  const clampedY = Math.max(0, Math.min(1, relativeY));

  if (payload.kind === 'nodes') {
    const draggedIds = normalizeTopLevelSelection(project.nodes, payload.nodeIds);
    if (draggedIds.length === 0) return { valid: false };

    const draggedNodes = draggedIds
      .map((id) => project.nodes[id])
      .filter((n): n is NonNullable<typeof n> => Boolean(n));
    if (draggedNodes.length === 0) return { valid: false };

    const hasWindow = draggedNodes.some((n) => n.type === 'Window');

    // Dropping a Window (can only reorder in rootWindowIds)
    if (hasWindow) {
      if (draggedNodes.length !== 1 || !targetIsRoot) return { valid: false };
      const draggedId = draggedIds[0];
      if (draggedId === targetNodeId) return { valid: false };
      const rootIdx = project.rootWindowIds.indexOf(targetNodeId);
      if (rootIdx < 0) return { valid: false };

      const zone: DropZone = clampedY < 0.5 ? 'before' : 'after';
      const targetIndex = zone === 'before' ? rootIdx : rootIdx + 1;
      return {
        valid: true,
        targetNodeId,
        zone,
        action: { type: 'REORDER_ROOT_WINDOW', nodeId: draggedId, targetIndex },
      };
    }

    // Cannot drop onto self or any descendant of a dragged node
    if (draggedIds.includes(targetNodeId)) return { valid: false };
    if (draggedIds.some((id) => isDescendantOf(project.nodes, id, targetNodeId))) {
      return { valid: false };
    }

    // Single root-level PopupModal dragged over a root item: can reorder at root or enter a Window
    const isSingleRootPopup =
      draggedNodes.length === 1 &&
      draggedNodes[0].type === 'PopupModal' &&
      draggedNodes[0].parentId === '';

    if (isSingleRootPopup && targetIsRoot) {
      const rootIdx = project.rootWindowIds.indexOf(targetNodeId);
      if (rootIdx < 0) return { valid: false };

      if (targetNode.type === 'Window') {
        const zone = resolveZone(true, clampedY);
        if (zone === 'inside') {
          return {
            valid: true,
            targetNodeId,
            zone: 'inside',
            action: {
              type: 'MOVE_NODES',
              nodeIds: draggedIds,
              targetParentId: targetNode.id,
              targetIndex: targetNode.children.length,
            },
          };
        }
        return {
          valid: true,
          targetNodeId,
          zone,
          action: {
            type: 'REORDER_ROOT_WINDOW',
            nodeId: draggedIds[0],
            targetIndex: zone === 'before' ? rootIdx : rootIdx + 1,
          },
        };
      }

      const zone: DropZone = clampedY < 0.5 ? 'before' : 'after';
      return {
        valid: true,
        targetNodeId,
        zone,
        action: {
          type: 'REORDER_ROOT_WINDOW',
          nodeId: draggedIds[0],
          targetIndex: zone === 'before' ? rootIdx : rootIdx + 1,
        },
      };
    }

    // Dragging widgets over a root window/popup: only `inside` is admissible
    if (targetIsRoot) {
      const canDropInside = draggedNodes.every(
        (n) =>
          canAcceptChild(targetNode.type, n.type) &&
          !isDescendantOf(project.nodes, n.id, targetNode.id),
      );
      if (!canDropInside) return { valid: false };
      return {
        valid: true,
        targetNodeId,
        zone: 'inside',
        action: {
          type: 'MOVE_NODES',
          nodeIds: draggedIds,
          targetParentId: targetNode.id,
          targetIndex: targetNode.children.length,
        },
      };
    }

    // Dragging widgets over a nested node
    const zone = resolveZone(targetIsContainer, clampedY);
    if (zone === 'inside') {
      const canDropInside = draggedNodes.every(
        (n) =>
          canAcceptChild(targetNode.type, n.type) &&
          !isDescendantOf(project.nodes, n.id, targetNode.id),
      );
      if (!canDropInside) return { valid: false };
      return {
        valid: true,
        targetNodeId,
        zone: 'inside',
        action: {
          type: 'MOVE_NODES',
          nodeIds: draggedIds,
          targetParentId: targetNode.id,
          targetIndex: targetNode.children.length,
        },
      };
    }

    // `before` or `after` a nested node -> insert into its parent
    if (targetNode.parentId === '') return { valid: false };
    const parent = project.nodes[targetNode.parentId];
    if (!parent) return { valid: false };
    const siblingIdx = parent.children.indexOf(targetNodeId);
    if (siblingIdx < 0) return { valid: false };

    const canDropInParent = draggedNodes.every(
      (n) =>
        canAcceptChild(parent.type, n.type) &&
        !isDescendantOf(project.nodes, n.id, parent.id),
    );
    if (!canDropInParent) return { valid: false };

    const targetIndex = zone === 'before' ? siblingIdx : siblingIdx + 1;
    return {
      valid: true,
      targetNodeId,
      zone,
      action: {
        type: 'MOVE_NODES',
        nodeIds: draggedIds,
        targetParentId: parent.id,
        targetIndex,
      },
    };
  }

  // Palette drag -> Hierarchy drop
  const widgetType = payload.widgetType;

  if (widgetType === 'Window') {
    if (!targetIsRoot) return { valid: false };
    const rootIdx = project.rootWindowIds.indexOf(targetNodeId);
    if (rootIdx < 0) return { valid: false };
    const zone: DropZone = clampedY < 0.5 ? 'before' : 'after';
    return {
      valid: true,
      targetNodeId,
      zone,
      action: {
        type: 'ADD_ROOT_NODE',
        nodeType: 'Window',
        insertIndex: zone === 'before' ? rootIdx : rootIdx + 1,
      },
    };
  }

  if (widgetType === 'PopupModal' && targetIsRoot) {
    const rootIdx = project.rootWindowIds.indexOf(targetNodeId);
    if (rootIdx < 0) return { valid: false };

    if (targetNode.type === 'Window') {
      const zone = resolveZone(true, clampedY);
      if (zone === 'inside') {
        return {
          valid: true,
          targetNodeId,
          zone: 'inside',
          action: {
            type: 'ADD_WIDGET_AT',
            widgetType: 'PopupModal',
            targetParentId: targetNode.id,
            insertIndex: targetNode.children.length,
          },
        };
      }
      return {
        valid: true,
        targetNodeId,
        zone,
        action: {
          type: 'ADD_ROOT_NODE',
          nodeType: 'PopupModal',
          insertIndex: zone === 'before' ? rootIdx : rootIdx + 1,
        },
      };
    }

    const zone: DropZone = clampedY < 0.5 ? 'before' : 'after';
    return {
      valid: true,
      targetNodeId,
      zone,
      action: {
        type: 'ADD_ROOT_NODE',
        nodeType: 'PopupModal',
        insertIndex: zone === 'before' ? rootIdx : rootIdx + 1,
      },
    };
  }

  // Regular widget dragged from palette onto a root window/popup
  if (targetIsRoot) {
    if (!canAcceptChild(targetNode.type, widgetType)) return { valid: false };
    return {
      valid: true,
      targetNodeId,
      zone: 'inside',
      action: {
        type: 'ADD_WIDGET_AT',
        widgetType,
        targetParentId: targetNode.id,
        insertIndex: targetNode.children.length,
      },
    };
  }

  // Regular widget dragged from palette onto a nested node
  const zone = resolveZone(targetIsContainer, clampedY);
  if (zone === 'inside') {
    if (!canAcceptChild(targetNode.type, widgetType)) return { valid: false };
    return {
      valid: true,
      targetNodeId,
      zone: 'inside',
      action: {
        type: 'ADD_WIDGET_AT',
        widgetType,
        targetParentId: targetNode.id,
        insertIndex: targetNode.children.length,
      },
    };
  }

  if (targetNode.parentId === '') return { valid: false };
  const parent = project.nodes[targetNode.parentId];
  if (!parent || !canAcceptChild(parent.type, widgetType)) return { valid: false };
  const siblingIdx = parent.children.indexOf(targetNodeId);
  if (siblingIdx < 0) return { valid: false };

  return {
    valid: true,
    targetNodeId,
    zone,
    action: {
      type: 'ADD_WIDGET_AT',
      widgetType,
      targetParentId: parent.id,
      insertIndex: zone === 'before' ? siblingIdx : siblingIdx + 1,
    },
  };
}

export function serializeDragPayload(payload: TreeDragPayload): string {
  return JSON.stringify(payload);
}

export function deserializeDragPayload(raw: string): TreeDragPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<TreeDragPayload>;
    if (parsed.kind === 'nodes' && Array.isArray(parsed.nodeIds)) {
      const ids = parsed.nodeIds.filter((id): id is string => typeof id === 'string');
      return ids.length > 0 ? { kind: 'nodes', nodeIds: ids } : null;
    }
    if (parsed.kind === 'palette' && typeof parsed.widgetType === 'string') {
      return { kind: 'palette', widgetType: parsed.widgetType as NodeType };
    }
    return null;
  } catch {
    return null;
  }
}
