import type { CSSProperties } from 'react';
import {
  IMGUI_COLOR_SLOTS,
  type ImGuiColorSlot,
  type ImGuiStyleConfig,
  type RgbaColor,
  type SceneNode,
} from '../model/types';

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export function rgbaToCss(color: RgbaColor): string {
  const r = Math.round(clamp01(color.r) * 255);
  const g = Math.round(clamp01(color.g) * 255);
  const b = Math.round(clamp01(color.b) * 255);
  const a = Number(clamp01(color.a).toFixed(3));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function rgbaToHex(color: RgbaColor): string {
  const toHex = (channel: number) =>
    Math.round(clamp01(channel) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(color.r)}${toHex(color.g)}${toHex(color.b)}`;
}

export function hexToRgba(hex: string, alpha = 1): RgbaColor {
  const clean = hex.replace(/^#/, '');
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return {
        r: Number((r / 255).toFixed(3)),
        g: Number((g / 255).toFixed(3)),
        b: Number((b / 255).toFixed(3)),
        a: clamp01(alpha),
      };
    }
  }
  return { r: 1, g: 1, b: 1, a: clamp01(alpha) };
}

function camelToKebab(slot: ImGuiColorSlot): string {
  return slot.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/**
 * Pure mapper converting ImGuiStyleConfig into scoped `--imgui-*` CSS custom properties.
 * Strictly isolated from `--studio-*` tokens.
 */
export function buildImGuiCssVars(style: ImGuiStyleConfig): Record<string, string> {
  const vars: Record<string, string> = {
    '--imgui-alpha': String(clamp01(style.alpha)),
    '--imgui-disabled-alpha': String(clamp01(style.disabledAlpha)),
    '--imgui-window-padding-x': `${style.windowPadding.x}px`,
    '--imgui-window-padding-y': `${style.windowPadding.y}px`,
    '--imgui-window-rounding': `${style.windowRounding}px`,
    '--imgui-window-border-size': `${style.windowBorderSize}px`,
    '--imgui-child-rounding': `${style.childRounding}px`,
    '--imgui-child-border-size': `${style.childBorderSize}px`,
    '--imgui-popup-rounding': `${style.popupRounding}px`,
    '--imgui-popup-border-size': `${style.popupBorderSize}px`,
    '--imgui-frame-padding-x': `${style.framePadding.x}px`,
    '--imgui-frame-padding-y': `${style.framePadding.y}px`,
    '--imgui-frame-rounding': `${style.frameRounding}px`,
    '--imgui-frame-border-size': `${style.frameBorderSize}px`,
    '--imgui-item-spacing-x': `${style.itemSpacing.x}px`,
    '--imgui-item-spacing-y': `${style.itemSpacing.y}px`,
    '--imgui-item-inner-spacing-x': `${style.itemInnerSpacing.x}px`,
    '--imgui-item-inner-spacing-y': `${style.itemInnerSpacing.y}px`,
    '--imgui-cell-padding-x': `${style.cellPadding.x}px`,
    '--imgui-cell-padding-y': `${style.cellPadding.y}px`,
    '--imgui-indent-spacing': `${style.indentSpacing}px`,
    '--imgui-scrollbar-size': `${style.scrollbarSize}px`,
    '--imgui-scrollbar-rounding': `${style.scrollbarRounding}px`,
    '--imgui-grab-min-size': `${style.grabMinSize}px`,
    '--imgui-grab-rounding': `${style.grabRounding}px`,
    '--imgui-tab-rounding': `${style.tabRounding}px`,
    '--imgui-tab-border-size': `${style.tabBorderSize}px`,
    '--imgui-font-size': `${style.fontSize}px`,
  };

  for (const slot of IMGUI_COLOR_SLOTS) {
    vars[`--imgui-col-${camelToKebab(slot)}`] = rgbaToCss(style.colors[slot]);
  }

  return vars;
}

export function buildImGuiCssStyle(style: ImGuiStyleConfig): CSSProperties {
  return buildImGuiCssVars(style) as unknown as CSSProperties;
}

export interface LayoutRowItem {
  nodeId: string;
  /** Optional explicit spacing / offset if preceded by a SameLine node */
  sameLineNodeId?: string;
  offsetFromStartX?: number;
  spacing?: number;
}

export interface LayoutRow {
  items: LayoutRowItem[];
  isHorizontal: boolean;
}

/**
 * Groups an ordered list of child node IDs into Dear ImGui vertical rows.
 * Whenever a `SameLine` primitive appears between two visible nodes, the next node
 * is appended onto the current horizontal row.
 */
export function groupChildrenIntoRows(
  childIds: readonly string[],
  nodes: Record<string, SceneNode>,
): LayoutRow[] {
  const rows: LayoutRow[] = [];
  let pendingSameLine: { nodeId: string; offsetFromStartX?: number; spacing?: number } | null = null;

  for (const childId of childIds) {
    const node = nodes[childId];
    if (!node || !node.visible) continue;

    if (node.type === 'SameLine') {
      pendingSameLine = {
        nodeId: node.id,
        offsetFromStartX: node.props.offsetFromStartX,
        spacing: node.props.spacing,
      };
      continue;
    }

    if (pendingSameLine && rows.length > 0) {
      const currentRow = rows[rows.length - 1];
      currentRow.items.push({
        nodeId: childId,
        sameLineNodeId: pendingSameLine.nodeId,
        offsetFromStartX: pendingSameLine.offsetFromStartX,
        spacing: pendingSameLine.spacing,
      });
      currentRow.isHorizontal = true;
      pendingSameLine = null;
    } else {
      rows.push({
        items: [{ nodeId: childId }],
        isHorizontal: false,
      });
      pendingSameLine = null;
    }
  }

  // If a trailing SameLine exists (e.g. user just added SameLine at end in Edit Mode), surface it on its own row
  if (pendingSameLine) {
    rows.push({
      items: [{ nodeId: pendingSameLine.nodeId }],
      isHorizontal: false,
    });
  }

  return rows;
}
