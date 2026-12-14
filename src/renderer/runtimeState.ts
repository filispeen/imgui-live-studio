import type { ImGuiWidgetNode, RgbaColor } from '../model/types';

export interface ImGuiRuntimeState {
  booleans: Record<string, boolean>;
  numbers: Record<string, number>;
  strings: Record<string, string>;
  comboIndices: Record<string, number>;
  colors: Record<string, RgbaColor>;
  /** Active TabItem ID keyed by TabBar ID */
  activeTabs: Record<string, string>;
  /** Active radio integer value keyed by radioGroup name */
  radioGroups: Record<string, number>;
  /** Collapsible window open overrides in Interact Mode */
  collapsedWindows: Record<string, boolean>;
  /** Transient button click counters for live feedback */
  buttonClicks: Record<string, number>;
  /** Open state overrides for PopupModal nodes in Interact Mode */
  openPopups: Record<string, boolean>;
  /** Open dropdown state for Menu nodes */
  openMenus: Record<string, boolean>;
}

export function createEmptyRuntimeState(): ImGuiRuntimeState {
  return {
    booleans: {},
    numbers: {},
    strings: {},
    comboIndices: {},
    colors: {},
    activeTabs: {},
    radioGroups: {},
    collapsedWindows: {},
    buttonClicks: {},
    openPopups: {},
    openMenus: {},
  };
}

export function getRuntimeBool(
  runtime: ImGuiRuntimeState,
  node: ImGuiWidgetNode,
  fallback: boolean,
): boolean {
  if (node.id in runtime.booleans) return runtime.booleans[node.id];
  return fallback;
}

export function getRuntimeNumber(
  runtime: ImGuiRuntimeState,
  node: ImGuiWidgetNode,
  fallback: number,
): number {
  if (node.id in runtime.numbers) return runtime.numbers[node.id];
  return fallback;
}

export function getRuntimeString(
  runtime: ImGuiRuntimeState,
  node: ImGuiWidgetNode,
  fallback: string,
): string {
  if (node.id in runtime.strings) return runtime.strings[node.id];
  return fallback;
}

export function getRuntimeComboIndex(
  runtime: ImGuiRuntimeState,
  node: ImGuiWidgetNode,
  fallback: number,
): number {
  if (node.id in runtime.comboIndices) return runtime.comboIndices[node.id];
  return fallback;
}

export function getRuntimeColor(
  runtime: ImGuiRuntimeState,
  node: ImGuiWidgetNode,
  fallback: RgbaColor,
): RgbaColor {
  if (node.id in runtime.colors) return runtime.colors[node.id];
  return fallback;
}

export function getRuntimeActiveTab(
  runtime: ImGuiRuntimeState,
  tabBarId: string,
  childTabIds: readonly string[],
): string | null {
  const stored = runtime.activeTabs[tabBarId];
  if (stored && childTabIds.includes(stored)) return stored;
  return childTabIds[0] ?? null;
}

export function getRuntimeRadioGroup(
  runtime: ImGuiRuntimeState,
  groupName: string,
  fallback: number,
): number {
  if (groupName in runtime.radioGroups) return runtime.radioGroups[groupName];
  return fallback;
}

export function getRuntimePopupOpen(
  runtime: ImGuiRuntimeState,
  node: ImGuiWidgetNode,
): boolean {
  if (node.id in runtime.openPopups) return runtime.openPopups[node.id];
  return Boolean(node.props.openByDefault);
}

export function getRuntimeMenuOpen(
  runtime: ImGuiRuntimeState,
  menuId: string,
): boolean {
  return Boolean(runtime.openMenus[menuId]);
}
