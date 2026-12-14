import {
  IMGUI_COLOR_SLOTS,
  type ImGuiColorSlot,
  type ImGuiStyleConfig,
  type ImGuiStylePresetId,
  type ImGuiWidgetNode,
  type ImGuiWidgetProps,
  type ImGuiWindowFlags,
  type ImGuiWindowNode,
  type NodeType,
  type PaletteCategory,
  type ProjectState,
  type RgbaColor,
  type SceneNode,
  SCHEMA_VERSION,
  type ViewportConfig,
  type WidgetType,
} from './types';

let idCounter = 1;

export function generateNodeId(prefix = 'node'): string {
  const rand = Math.random().toString(36).slice(2, 7);
  const seq = (idCounter++).toString(36);
  return `${prefix}_${seq}_${rand}`;
}

export function rgba(r: number, g: number, b: number, a = 1): RgbaColor {
  return { r, g, b, a };
}

export const CONTAINER_TYPES: ReadonlySet<NodeType> = new Set<NodeType>([
  'Window',
  'CollapsingHeader',
  'TreeNode',
  'Child',
  'Group',
  'TabBar',
  'TabItem',
  'Table',
  'MenuBar',
  'Menu',
  'PopupModal',
]);

export function isContainerType(type: NodeType): boolean {
  return CONTAINER_TYPES.has(type);
}

export function isRootLevelType(type: NodeType): boolean {
  return type === 'Window' || type === 'PopupModal';
}

/**
 * Validates parent-child admissibility per Dear ImGui hierarchy rules.
 * - `Window` can only live at the root level (never inside another node).
 * - `PopupModal` can live at root level or directly inside a `Window`.
 * - `MenuBar` can live inside `Window`, `Child`, or `PopupModal`.
 * - `Menu` can live inside `MenuBar` or another `Menu`.
 * - `MenuItem` can only live inside a `Menu`.
 * - `TabItem` can only be a direct child of `TabBar`.
 * - `TabBar` accepts `TabItem` (and `CustomCode`) children.
 * - `CustomCode` is allowed inside any container.
 * - Leaf widgets and layout primitives cannot accept children.
 */
export function canAcceptChild(parentType: NodeType, childType: NodeType): boolean {
  if (childType === 'Window') return false;
  if (!isContainerType(parentType)) return false;
  if (childType === 'CustomCode') return true;

  if (parentType === 'TabBar') return childType === 'TabItem';
  if (parentType === 'MenuBar') return childType === 'Menu';
  if (parentType === 'Menu') {
    return childType === 'MenuItem' || childType === 'Menu' || childType === 'Separator';
  }

  if (childType === 'TabItem') return false;
  if (childType === 'MenuBar') {
    return parentType === 'Window' || parentType === 'Child' || parentType === 'PopupModal';
  }
  if (childType === 'Menu') return false;
  if (childType === 'MenuItem') return false;
  if (childType === 'PopupModal') return parentType === 'Window';

  return true;
}

export interface PaletteItemMeta {
  type: NodeType;
  label: string;
  category: PaletteCategory;
  shortDesc: string;
  isContainer: boolean;
}

export const PALETTE_CATALOG: readonly PaletteItemMeta[] = [
  // Containers
  { type: 'Window', label: 'Window', category: 'Containers', shortDesc: 'Top-level ImGui::Begin window', isContainer: true },
  { type: 'CollapsingHeader', label: 'CollapsingHeader', category: 'Containers', shortDesc: 'Collapsible framed section', isContainer: true },
  { type: 'TreeNode', label: 'TreeNode', category: 'Containers', shortDesc: 'Expandable indented hierarchy', isContainer: true },
  { type: 'Child', label: 'Child', category: 'Containers', shortDesc: 'Scrollable sub-region', isContainer: true },
  { type: 'Group', label: 'Group', category: 'Containers', shortDesc: 'Horizontal/vertical layout group', isContainer: true },
  { type: 'TabBar', label: 'TabBar', category: 'Containers', shortDesc: 'Tabbed container strip', isContainer: true },
  { type: 'TabItem', label: 'TabItem', category: 'Containers', shortDesc: 'Single tab inside TabBar', isContainer: true },
  { type: 'Table', label: 'Table', category: 'Containers', shortDesc: 'Multi-column data table', isContainer: true },
  { type: 'MenuBar', label: 'MenuBar', category: 'Containers', shortDesc: 'Horizontal ImGui::BeginMenuBar strip', isContainer: true },
  { type: 'Menu', label: 'Menu', category: 'Containers', shortDesc: 'Dropdown ImGui::BeginMenu list', isContainer: true },
  { type: 'PopupModal', label: 'PopupModal', category: 'Containers', shortDesc: 'Modal ImGui::BeginPopupModal dialog', isContainer: true },
  // Widgets
  { type: 'Text', label: 'Text', category: 'Widgets', shortDesc: 'Standard single-line text', isContainer: false },
  { type: 'TextColored', label: 'TextColored', category: 'Widgets', shortDesc: 'Tinted status or accent text', isContainer: false },
  { type: 'TextWrapped', label: 'TextWrapped', category: 'Widgets', shortDesc: 'Auto-wrapping paragraph text', isContainer: false },
  { type: 'BulletText', label: 'BulletText', category: 'Widgets', shortDesc: 'Bulleted list item', isContainer: false },
  { type: 'Button', label: 'Button', category: 'Widgets', shortDesc: 'Clickable action button', isContainer: false },
  { type: 'Checkbox', label: 'Checkbox', category: 'Widgets', shortDesc: 'Boolean toggle box', isContainer: false },
  { type: 'RadioButton', label: 'RadioButton', category: 'Widgets', shortDesc: 'Exclusive choice button', isContainer: false },
  { type: 'SliderFloat', label: 'SliderFloat', category: 'Widgets', shortDesc: 'Floating-point range slider', isContainer: false },
  { type: 'SliderInt', label: 'SliderInt', category: 'Widgets', shortDesc: 'Integer range slider', isContainer: false },
  { type: 'DragFloat', label: 'DragFloat', category: 'Widgets', shortDesc: 'Precision drag numeric input', isContainer: false },
  { type: 'InputText', label: 'InputText', category: 'Widgets', shortDesc: 'Single-line text field', isContainer: false },
  { type: 'InputTextMultiline', label: 'InputTextMultiline', category: 'Widgets', shortDesc: 'Multi-line text editor', isContainer: false },
  { type: 'Combo', label: 'Combo', category: 'Widgets', shortDesc: 'Dropdown option selector', isContainer: false },
  { type: 'ColorEdit4', label: 'ColorEdit4', category: 'Widgets', shortDesc: 'RGBA color picker + swatch', isContainer: false },
  { type: 'ProgressBar', label: 'ProgressBar', category: 'Widgets', shortDesc: 'Horizontal completion bar', isContainer: false },
  { type: 'PlotLines', label: 'PlotLines', category: 'Widgets', shortDesc: 'Sparkline / signal waveform', isContainer: false },
  { type: 'Selectable', label: 'Selectable', category: 'Widgets', shortDesc: 'Highlightable list row', isContainer: false },
  { type: 'MenuItem', label: 'MenuItem', category: 'Widgets', shortDesc: 'Actionable menu entry with shortcut', isContainer: false },
  { type: 'Image', label: 'Image', category: 'Widgets', shortDesc: 'Texture placeholder with UV rect', isContainer: false },
  { type: 'CustomCode', label: 'CustomCode', category: 'Widgets', shortDesc: 'Raw C++ Dear ImGui code snippet', isContainer: false },
  // Layout
  { type: 'SameLine', label: 'SameLine', category: 'Layout', shortDesc: 'Place next item on same row', isContainer: false },
  { type: 'Separator', label: 'Separator', category: 'Layout', shortDesc: 'Horizontal divider rule', isContainer: false },
  { type: 'Spacing', label: 'Spacing', category: 'Layout', shortDesc: 'Extra vertical rhythm gap', isContainer: false },
  { type: 'Dummy', label: 'Dummy', category: 'Layout', shortDesc: 'Explicit Vec2 empty spacer', isContainer: false },
] as const;

export const DEFAULT_WINDOW_FLAGS: ImGuiWindowFlags = {
  noTitleBar: false,
  noResize: false,
  noMove: false,
  noCollapse: false,
  noBackground: false,
  menuBar: false,
};

export function createWindowNode(overrides?: Partial<Omit<ImGuiWindowNode, 'type'>>): ImGuiWindowNode {
  return {
    id: overrides?.id ?? generateNodeId('win'),
    type: 'Window',
    label: overrides?.label ?? 'Untitled Window',
    visible: overrides?.visible ?? true,
    pos: overrides?.pos ? { ...overrides.pos } : { x: 48, y: 40 },
    size: overrides?.size ? { ...overrides.size } : { x: 380, y: 420 },
    collapsed: overrides?.collapsed ?? false,
    flags: { ...DEFAULT_WINDOW_FLAGS, ...(overrides?.flags ?? {}) },
    children: overrides?.children ? [...overrides.children] : [],
    cppVarName: overrides?.cppVarName,
  };
}

export function getDefaultWidgetProps(type: WidgetType): ImGuiWidgetProps {
  switch (type) {
    case 'CollapsingHeader':
      return { defaultOpen: true };
    case 'TreeNode':
      return { defaultOpen: true };
    case 'Child':
      return { size: { x: 0, y: 120 }, border: true };
    case 'Group':
      return {};
    case 'TabBar':
      return {};
    case 'TabItem':
      return {};
    case 'Table':
      return {
        columns: ['Property', 'Value'],
        tableBorders: true,
        tableRowBg: true,
        tableResizable: true,
      };
    case 'MenuBar':
      return {};
    case 'Menu':
      return {};
    case 'PopupModal':
      return { openByDefault: false, size: { x: 0, y: 0 } };
    case 'Text':
      return { text: 'Sample status text' };
    case 'TextColored':
      return { text: 'Highlighted notice', color: rgba(0.38, 0.78, 0.98, 1) };
    case 'TextWrapped':
      return { text: 'Longer explanatory copy wraps cleanly within the available Dear ImGui content region.' };
    case 'BulletText':
      return { text: 'Bullet point item' };
    case 'Button':
      return { size: { x: 0, y: 0 }, fullWidth: false };
    case 'Checkbox':
      return { checked: true };
    case 'RadioButton':
      return { radioGroup: 'mode', radioValue: 0, checked: true };
    case 'SliderFloat':
      return { value: 0.65, min: 0.0, max: 1.0, format: '%.2f' };
    case 'SliderInt':
      return { value: 60, min: 0, max: 240, format: '%d' };
    case 'DragFloat':
      return { value: 1.0, min: -100.0, max: 100.0, speed: 0.05, format: '%.2f' };
    case 'InputText':
      return { inputValue: 'MainScene', hint: 'Enter text...', maxLength: 256 };
    case 'InputTextMultiline':
      return {
        inputValue: 'Line 1: Ready\nLine 2: Awaiting input',
        size: { x: 0, y: 72 },
        maxLength: 1024,
      };
    case 'Combo':
      return { items: ['Low', 'Medium', 'High', 'Ultra'], selectedIndex: 2 };
    case 'ColorEdit4':
      return { color: rgba(0.26, 0.59, 0.98, 1.0) };
    case 'ProgressBar':
      return { fraction: 0.72, size: { x: -1, y: 0 }, overlay: '72%' };
    case 'PlotLines':
      return {
        plotValues: [0.6, 0.1, 1.0, 0.5, 0.92, 0.1, 0.2, 0.75, 0.48, 0.84, 0.65, 0.3],
        scaleMin: 0.0,
        scaleMax: 1.2,
        size: { x: 0, y: 56 },
        overlay: 'Frame Time (ms)',
      };
    case 'Selectable':
      return { checked: false };
    case 'MenuItem':
      return { shortcut: '', selected: false, enabled: true };
    case 'Image':
      return {
        textureId: 'preview_tex',
        width: 160,
        height: 96,
        uv0: { x: 0, y: 0 },
        uv1: { x: 1, y: 1 },
      };
    case 'CustomCode':
      return {
        code: 'ImGui::TextUnformatted("Custom ImGui code");',
      };
    case 'SameLine':
      return { offsetFromStartX: 0, spacing: -1 };
    case 'Separator':
      return {};
    case 'Spacing':
      return {};
    case 'Dummy':
      return { size: { x: 0, y: 8 } };
  }
}

export function getDefaultWidgetLabel(type: WidgetType): string {
  switch (type) {
    case 'CollapsingHeader':
      return 'Section Header';
    case 'TreeNode':
      return 'Node Group';
    case 'Child':
      return 'ChildRegion';
    case 'Group':
      return 'Group';
    case 'TabBar':
      return 'MainTabs';
    case 'TabItem':
      return 'General';
    case 'Table':
      return 'MetricsTable';
    case 'MenuBar':
      return 'MenuBar';
    case 'Menu':
      return 'File';
    case 'PopupModal':
      return 'Confirm Action';
    case 'Text':
      return 'Text';
    case 'TextColored':
      return 'Colored Text';
    case 'TextWrapped':
      return 'Wrapped Text';
    case 'BulletText':
      return 'Bullet';
    case 'Button':
      return 'Apply Changes';
    case 'Checkbox':
      return 'Enable VSync';
    case 'RadioButton':
      return 'Option A';
    case 'SliderFloat':
      return 'Render Scale';
    case 'SliderInt':
      return 'Target FPS';
    case 'DragFloat':
      return 'Camera FOV';
    case 'InputText':
      return 'Scene Name';
    case 'InputTextMultiline':
      return 'Notes';
    case 'Combo':
      return 'Quality Preset';
    case 'ColorEdit4':
      return 'Clear Color';
    case 'ProgressBar':
      return 'Memory Budget';
    case 'PlotLines':
      return 'Frame Graph';
    case 'Selectable':
      return 'Scene Entity';
    case 'MenuItem':
      return 'Open...';
    case 'Image':
      return 'Viewport Preview';
    case 'CustomCode':
      return 'Custom Code';
    case 'SameLine':
      return 'SameLine';
    case 'Separator':
      return 'Separator';
    case 'Spacing':
      return 'Spacing';
    case 'Dummy':
      return 'Dummy';
  }
}

export function createWidgetNode(
  type: WidgetType,
  parentId: string,
  overrides?: Partial<Omit<ImGuiWidgetNode, 'type' | 'parentId'>>,
): ImGuiWidgetNode {
  const defaultProps = getDefaultWidgetProps(type);
  return {
    id: overrides?.id ?? generateNodeId(type.toLowerCase()),
    type,
    parentId,
    label: overrides?.label ?? getDefaultWidgetLabel(type),
    visible: overrides?.visible ?? true,
    children: overrides?.children ? [...overrides.children] : [],
    props: { ...defaultProps, ...(overrides?.props ?? {}) },
    cppVarName: overrides?.cppVarName,
  };
}

const DARK_COLORS: Record<ImGuiColorSlot, RgbaColor> = {
  Text: rgba(1.0, 1.0, 1.0, 1.0),
  TextDisabled: rgba(0.5, 0.5, 0.5, 1.0),
  WindowBg: rgba(0.06, 0.06, 0.06, 0.94),
  ChildBg: rgba(0.0, 0.0, 0.0, 0.0),
  PopupBg: rgba(0.08, 0.08, 0.08, 0.94),
  Border: rgba(0.43, 0.43, 0.5, 0.5),
  BorderShadow: rgba(0.0, 0.0, 0.0, 0.0),
  FrameBg: rgba(0.16, 0.29, 0.48, 0.54),
  FrameBgHovered: rgba(0.26, 0.59, 0.98, 0.4),
  FrameBgActive: rgba(0.26, 0.59, 0.98, 0.67),
  TitleBg: rgba(0.04, 0.04, 0.04, 1.0),
  TitleBgActive: rgba(0.16, 0.29, 0.48, 1.0),
  TitleBgCollapsed: rgba(0.0, 0.0, 0.0, 0.51),
  MenuBarBg: rgba(0.14, 0.14, 0.14, 1.0),
  ScrollbarBg: rgba(0.02, 0.02, 0.02, 0.53),
  ScrollbarGrab: rgba(0.31, 0.31, 0.31, 1.0),
  ScrollbarGrabHovered: rgba(0.41, 0.41, 0.41, 1.0),
  ScrollbarGrabActive: rgba(0.51, 0.51, 0.51, 1.0),
  CheckMark: rgba(0.26, 0.59, 0.98, 1.0),
  SliderGrab: rgba(0.24, 0.52, 0.88, 1.0),
  SliderGrabActive: rgba(0.26, 0.59, 0.98, 1.0),
  Button: rgba(0.26, 0.59, 0.98, 0.4),
  ButtonHovered: rgba(0.26, 0.59, 0.98, 1.0),
  ButtonActive: rgba(0.06, 0.53, 0.98, 1.0),
  Header: rgba(0.26, 0.59, 0.98, 0.31),
  HeaderHovered: rgba(0.26, 0.59, 0.98, 0.8),
  HeaderActive: rgba(0.26, 0.59, 0.98, 1.0),
  Separator: rgba(0.43, 0.43, 0.5, 0.5),
  SeparatorHovered: rgba(0.1, 0.4, 0.75, 0.78),
  SeparatorActive: rgba(0.1, 0.4, 0.75, 1.0),
  ResizeGrip: rgba(0.26, 0.59, 0.98, 0.2),
  ResizeGripHovered: rgba(0.26, 0.59, 0.98, 0.67),
  ResizeGripActive: rgba(0.26, 0.59, 0.98, 0.95),
  Tab: rgba(0.18, 0.35, 0.58, 0.86),
  TabHovered: rgba(0.26, 0.59, 0.98, 0.8),
  TabActive: rgba(0.2, 0.41, 0.68, 1.0),
  PlotLines: rgba(0.61, 0.61, 0.61, 1.0),
  PlotLinesHovered: rgba(1.0, 0.43, 0.35, 1.0),
  TableHeaderBg: rgba(0.19, 0.19, 0.2, 1.0),
  TableBorderStrong: rgba(0.31, 0.31, 0.35, 1.0),
  TableBorderLight: rgba(0.23, 0.23, 0.25, 1.0),
  TableRowBg: rgba(0.0, 0.0, 0.0, 0.0),
  TableRowBgAlt: rgba(1.0, 1.0, 1.0, 0.06),
  TextSelectedBg: rgba(0.26, 0.59, 0.98, 0.35),
};

const LIGHT_COLORS: Record<ImGuiColorSlot, RgbaColor> = {
  Text: rgba(0.0, 0.0, 0.0, 1.0),
  TextDisabled: rgba(0.6, 0.6, 0.6, 1.0),
  WindowBg: rgba(0.94, 0.94, 0.94, 1.0),
  ChildBg: rgba(0.0, 0.0, 0.0, 0.0),
  PopupBg: rgba(1.0, 1.0, 1.0, 0.98),
  Border: rgba(0.0, 0.0, 0.0, 0.3),
  BorderShadow: rgba(0.0, 0.0, 0.0, 0.0),
  FrameBg: rgba(1.0, 1.0, 1.0, 1.0),
  FrameBgHovered: rgba(0.26, 0.59, 0.98, 0.4),
  FrameBgActive: rgba(0.26, 0.59, 0.98, 0.67),
  TitleBg: rgba(0.96, 0.96, 0.96, 1.0),
  TitleBgActive: rgba(0.82, 0.82, 0.82, 1.0),
  TitleBgCollapsed: rgba(1.0, 1.0, 1.0, 0.51),
  MenuBarBg: rgba(0.86, 0.86, 0.86, 1.0),
  ScrollbarBg: rgba(0.98, 0.98, 0.98, 0.53),
  ScrollbarGrab: rgba(0.69, 0.69, 0.69, 0.8),
  ScrollbarGrabHovered: rgba(0.49, 0.49, 0.49, 0.8),
  ScrollbarGrabActive: rgba(0.49, 0.49, 0.49, 1.0),
  CheckMark: rgba(0.26, 0.59, 0.98, 1.0),
  SliderGrab: rgba(0.26, 0.59, 0.98, 0.78),
  SliderGrabActive: rgba(0.46, 0.54, 0.8, 0.6),
  Button: rgba(0.26, 0.59, 0.98, 0.4),
  ButtonHovered: rgba(0.26, 0.59, 0.98, 1.0),
  ButtonActive: rgba(0.06, 0.53, 0.98, 1.0),
  Header: rgba(0.26, 0.59, 0.98, 0.31),
  HeaderHovered: rgba(0.26, 0.59, 0.98, 0.8),
  HeaderActive: rgba(0.26, 0.59, 0.98, 1.0),
  Separator: rgba(0.39, 0.39, 0.39, 0.62),
  SeparatorHovered: rgba(0.14, 0.44, 0.8, 0.78),
  SeparatorActive: rgba(0.14, 0.44, 0.8, 1.0),
  ResizeGrip: rgba(0.35, 0.35, 0.35, 0.17),
  ResizeGripHovered: rgba(0.26, 0.59, 0.98, 0.67),
  ResizeGripActive: rgba(0.26, 0.59, 0.98, 0.95),
  Tab: rgba(0.76, 0.8, 0.84, 0.93),
  TabHovered: rgba(0.26, 0.59, 0.98, 0.8),
  TabActive: rgba(0.6, 0.73, 0.88, 1.0),
  PlotLines: rgba(0.39, 0.39, 0.39, 1.0),
  PlotLinesHovered: rgba(1.0, 0.43, 0.35, 1.0),
  TableHeaderBg: rgba(0.78, 0.87, 0.98, 1.0),
  TableBorderStrong: rgba(0.57, 0.57, 0.64, 1.0),
  TableBorderLight: rgba(0.68, 0.68, 0.74, 1.0),
  TableRowBg: rgba(0.0, 0.0, 0.0, 0.0),
  TableRowBgAlt: rgba(0.3, 0.3, 0.3, 0.09),
  TextSelectedBg: rgba(0.26, 0.59, 0.98, 0.35),
};

const CLASSIC_COLORS: Record<ImGuiColorSlot, RgbaColor> = {
  Text: rgba(0.9, 0.9, 0.9, 1.0),
  TextDisabled: rgba(0.6, 0.6, 0.6, 1.0),
  WindowBg: rgba(0.0, 0.0, 0.0, 0.85),
  ChildBg: rgba(0.0, 0.0, 0.0, 0.0),
  PopupBg: rgba(0.11, 0.11, 0.14, 0.92),
  Border: rgba(0.5, 0.5, 0.5, 0.5),
  BorderShadow: rgba(0.0, 0.0, 0.0, 0.0),
  FrameBg: rgba(0.43, 0.43, 0.43, 0.39),
  FrameBgHovered: rgba(0.47, 0.47, 0.69, 0.4),
  FrameBgActive: rgba(0.42, 0.41, 0.64, 0.69),
  TitleBg: rgba(0.27, 0.27, 0.54, 0.83),
  TitleBgActive: rgba(0.32, 0.32, 0.63, 0.87),
  TitleBgCollapsed: rgba(0.4, 0.4, 0.8, 0.2),
  MenuBarBg: rgba(0.4, 0.4, 0.55, 0.8),
  ScrollbarBg: rgba(0.2, 0.25, 0.3, 0.6),
  ScrollbarGrab: rgba(0.4, 0.4, 0.8, 0.3),
  ScrollbarGrabHovered: rgba(0.4, 0.4, 0.8, 0.4),
  ScrollbarGrabActive: rgba(0.41, 0.39, 0.8, 0.6),
  CheckMark: rgba(0.9, 0.9, 0.9, 0.5),
  SliderGrab: rgba(1.0, 1.0, 1.0, 0.3),
  SliderGrabActive: rgba(0.41, 0.39, 0.8, 0.6),
  Button: rgba(0.35, 0.4, 0.61, 0.62),
  ButtonHovered: rgba(0.4, 0.48, 0.71, 0.79),
  ButtonActive: rgba(0.46, 0.54, 0.8, 1.0),
  Header: rgba(0.4, 0.4, 0.9, 0.45),
  HeaderHovered: rgba(0.45, 0.45, 0.9, 0.8),
  HeaderActive: rgba(0.53, 0.53, 0.87, 0.8),
  Separator: rgba(0.5, 0.5, 0.5, 0.6),
  SeparatorHovered: rgba(0.6, 0.6, 0.7, 1.0),
  SeparatorActive: rgba(0.7, 0.7, 0.9, 1.0),
  ResizeGrip: rgba(1.0, 1.0, 1.0, 0.1),
  ResizeGripHovered: rgba(0.78, 0.82, 1.0, 0.6),
  ResizeGripActive: rgba(0.78, 0.82, 1.0, 0.9),
  Tab: rgba(0.34, 0.34, 0.68, 0.79),
  TabHovered: rgba(0.45, 0.45, 0.9, 0.8),
  TabActive: rgba(0.4, 0.4, 0.73, 0.84),
  PlotLines: rgba(1.0, 1.0, 1.0, 1.0),
  PlotLinesHovered: rgba(0.9, 0.7, 0.0, 1.0),
  TableHeaderBg: rgba(0.27, 0.27, 0.38, 1.0),
  TableBorderStrong: rgba(0.31, 0.31, 0.45, 1.0),
  TableBorderLight: rgba(0.26, 0.26, 0.28, 1.0),
  TableRowBg: rgba(0.0, 0.0, 0.0, 0.0),
  TableRowBgAlt: rgba(1.0, 1.0, 1.0, 0.07),
  TextSelectedBg: rgba(0.0, 0.0, 1.0, 0.35),
};

const MIDNIGHT_COLORS: Record<ImGuiColorSlot, RgbaColor> = {
  ...DARK_COLORS,
  Text: rgba(0.92, 0.94, 0.97, 1.0),
  TextDisabled: rgba(0.48, 0.53, 0.61, 1.0),
  WindowBg: rgba(0.09, 0.1, 0.13, 0.96),
  ChildBg: rgba(0.07, 0.08, 0.1, 0.6),
  PopupBg: rgba(0.11, 0.13, 0.16, 0.96),
  Border: rgba(0.25, 0.29, 0.37, 0.65),
  FrameBg: rgba(0.15, 0.18, 0.23, 0.9),
  FrameBgHovered: rgba(0.21, 0.26, 0.34, 1.0),
  FrameBgActive: rgba(0.24, 0.35, 0.51, 1.0),
  TitleBg: rgba(0.07, 0.08, 0.11, 1.0),
  TitleBgActive: rgba(0.14, 0.22, 0.33, 1.0),
  CheckMark: rgba(0.33, 0.71, 0.96, 1.0),
  SliderGrab: rgba(0.33, 0.71, 0.96, 0.85),
  SliderGrabActive: rgba(0.45, 0.79, 1.0, 1.0),
  Button: rgba(0.2, 0.45, 0.72, 0.72),
  ButtonHovered: rgba(0.26, 0.55, 0.86, 0.95),
  ButtonActive: rgba(0.18, 0.41, 0.68, 1.0),
  Header: rgba(0.2, 0.45, 0.72, 0.4),
  HeaderHovered: rgba(0.26, 0.55, 0.86, 0.75),
  HeaderActive: rgba(0.26, 0.55, 0.86, 0.95),
  Tab: rgba(0.14, 0.18, 0.24, 1.0),
  TabHovered: rgba(0.24, 0.49, 0.76, 0.85),
  TabActive: rgba(0.2, 0.42, 0.67, 1.0),
  PlotLines: rgba(0.38, 0.82, 0.73, 1.0),
  TableHeaderBg: rgba(0.13, 0.16, 0.21, 1.0),
};

const NORDIC_COLORS: Record<ImGuiColorSlot, RgbaColor> = {
  ...DARK_COLORS,
  Text: rgba(0.9, 0.92, 0.95, 1.0),
  TextDisabled: rgba(0.55, 0.6, 0.67, 1.0),
  WindowBg: rgba(0.18, 0.2, 0.25, 0.96),
  ChildBg: rgba(0.15, 0.17, 0.21, 0.6),
  PopupBg: rgba(0.2, 0.22, 0.28, 0.96),
  Border: rgba(0.3, 0.34, 0.42, 0.7),
  FrameBg: rgba(0.23, 0.26, 0.32, 0.9),
  FrameBgHovered: rgba(0.26, 0.3, 0.37, 1.0),
  FrameBgActive: rgba(0.37, 0.51, 0.67, 0.85),
  TitleBg: rgba(0.14, 0.16, 0.2, 1.0),
  TitleBgActive: rgba(0.26, 0.3, 0.37, 1.0),
  CheckMark: rgba(0.53, 0.75, 0.82, 1.0),
  SliderGrab: rgba(0.51, 0.63, 0.76, 1.0),
  SliderGrabActive: rgba(0.53, 0.75, 0.82, 1.0),
  Button: rgba(0.37, 0.51, 0.67, 0.75),
  ButtonHovered: rgba(0.51, 0.63, 0.76, 0.95),
  ButtonActive: rgba(0.53, 0.75, 0.82, 1.0),
  Header: rgba(0.37, 0.51, 0.67, 0.45),
  HeaderHovered: rgba(0.51, 0.63, 0.76, 0.75),
  HeaderActive: rgba(0.53, 0.75, 0.82, 0.9),
  Tab: rgba(0.23, 0.26, 0.32, 1.0),
  TabHovered: rgba(0.37, 0.51, 0.67, 0.9),
  TabActive: rgba(0.37, 0.51, 0.67, 1.0),
  PlotLines: rgba(0.64, 0.75, 0.55, 1.0),
  TableHeaderBg: rgba(0.23, 0.26, 0.32, 1.0),
};

function cloneColors(source: Record<ImGuiColorSlot, RgbaColor>): Record<ImGuiColorSlot, RgbaColor> {
  const out = {} as Record<ImGuiColorSlot, RgbaColor>;
  for (const slot of IMGUI_COLOR_SLOTS) {
    const c = source[slot];
    out[slot] = { r: c.r, g: c.g, b: c.b, a: c.a };
  }
  return out;
}

export function createStylePreset(preset: ImGuiStylePresetId): ImGuiStyleConfig {
  const baseGeometry = {
    alpha: 1.0,
    disabledAlpha: 0.6,
    windowPadding: { x: 8, y: 8 },
    windowRounding: 0,
    windowBorderSize: 1,
    childRounding: 0,
    childBorderSize: 1,
    popupRounding: 0,
    popupBorderSize: 1,
    framePadding: { x: 4, y: 3 },
    frameRounding: 0,
    frameBorderSize: 0,
    itemSpacing: { x: 8, y: 4 },
    itemInnerSpacing: { x: 4, y: 4 },
    cellPadding: { x: 4, y: 2 },
    indentSpacing: 21,
    scrollbarSize: 14,
    scrollbarRounding: 9,
    grabMinSize: 12,
    grabRounding: 0,
    tabRounding: 4,
    tabBorderSize: 0,
    fontSize: 13,
  };

  switch (preset) {
    case 'Light':
      return {
        preset: 'Light',
        ...baseGeometry,
        frameBorderSize: 1,
        colors: cloneColors(LIGHT_COLORS),
      };
    case 'Classic':
      return {
        preset: 'Classic',
        ...baseGeometry,
        windowRounding: 0,
        frameRounding: 0,
        colors: cloneColors(CLASSIC_COLORS),
      };
    case 'Midnight':
      return {
        preset: 'Midnight',
        ...baseGeometry,
        windowPadding: { x: 10, y: 10 },
        windowRounding: 6,
        childRounding: 4,
        popupRounding: 4,
        framePadding: { x: 6, y: 4 },
        frameRounding: 4,
        frameBorderSize: 1,
        itemSpacing: { x: 8, y: 6 },
        grabRounding: 3,
        tabRounding: 4,
        colors: cloneColors(MIDNIGHT_COLORS),
      };
    case 'Nordic':
      return {
        preset: 'Nordic',
        ...baseGeometry,
        windowPadding: { x: 10, y: 10 },
        windowRounding: 5,
        childRounding: 4,
        framePadding: { x: 6, y: 4 },
        frameRounding: 3,
        frameBorderSize: 1,
        itemSpacing: { x: 8, y: 5 },
        grabRounding: 3,
        colors: cloneColors(NORDIC_COLORS),
      };
    case 'Dark':
    default:
      return {
        preset: 'Dark',
        ...baseGeometry,
        colors: cloneColors(DARK_COLORS),
      };
  }
}

export const DEFAULT_VIEWPORT: ViewportConfig = {
  mode: 'edit',
  snapToGrid: true,
  gridSize: 8,
  showGrid: true,
  zoom: 1,
  pan: { x: 0, y: 0 },
};

export function createEmptyProjectState(name = 'Untitled ImGui Project'): ProjectState {
  const win = createWindowNode({
    id: 'win_main',
    label: 'Main Window',
    pos: { x: 48, y: 40 },
    size: { x: 380, y: 360 },
  });
  const introText = createWidgetNode('Text', win.id, {
    id: 'w_intro',
    label: 'IntroText',
    props: { text: 'Welcome to ImGui Live Studio.' },
  });
  win.children.push(introText.id);

  const nodes: Record<string, SceneNode> = {
    [win.id]: win,
    [introText.id]: introText,
  };

  return {
    schemaVersion: SCHEMA_VERSION,
    name,
    rootWindowIds: [win.id],
    nodes,
    selectedId: win.id,
    style: createStylePreset('Dark'),
    viewport: { ...DEFAULT_VIEWPORT, pan: { ...DEFAULT_VIEWPORT.pan } },
  };
}
