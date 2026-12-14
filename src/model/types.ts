export const SCHEMA_VERSION = 1 as const;

export interface Vec2 {
  x: number;
  y: number;
}

/** Normalized Dear ImGui RGBA color with channels in [0, 1] */
export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export type ContainerType =
  | 'Window'
  | 'CollapsingHeader'
  | 'TreeNode'
  | 'Child'
  | 'Group'
  | 'TabBar'
  | 'TabItem'
  | 'Table'
  | 'MenuBar'
  | 'Menu'
  | 'PopupModal';

export type LeafWidgetType =
  | 'Text'
  | 'TextColored'
  | 'TextWrapped'
  | 'BulletText'
  | 'Button'
  | 'Checkbox'
  | 'RadioButton'
  | 'SliderFloat'
  | 'SliderInt'
  | 'DragFloat'
  | 'InputText'
  | 'InputTextMultiline'
  | 'Combo'
  | 'ColorEdit4'
  | 'ProgressBar'
  | 'PlotLines'
  | 'Selectable'
  | 'MenuItem'
  | 'Image'
  | 'CustomCode';

export type LayoutPrimitiveType =
  | 'SameLine'
  | 'Separator'
  | 'Spacing'
  | 'Dummy';

export type WidgetType = Exclude<ContainerType, 'Window'> | LeafWidgetType | LayoutPrimitiveType;
export type NodeType = ContainerType | LeafWidgetType | LayoutPrimitiveType;

export type PaletteCategory = 'Containers' | 'Widgets' | 'Layout';

export interface ImGuiWindowFlags {
  noTitleBar: boolean;
  noResize: boolean;
  noMove: boolean;
  noCollapse: boolean;
  noBackground: boolean;
  menuBar: boolean;
}

export interface NodeBase {
  id: string;
  type: NodeType;
  label: string;
  visible: boolean;
  /** Optional custom C++ state variable identifier */
  cppVarName?: string;
}

export interface ImGuiWindowNode extends NodeBase {
  type: 'Window';
  pos: Vec2;
  size: Vec2;
  collapsed: boolean;
  flags: ImGuiWindowFlags;
  children: string[];
}

export interface ImGuiWidgetProps {
  /** Shared text / button / overlay content */
  text?: string;
  /** Colored text RGBA */
  color?: RgbaColor;
  /** Size for Button, Child, InputTextMultiline, ProgressBar, PlotLines, Dummy, PopupModal */
  size?: Vec2;
  /** Default boolean for Checkbox, Selectable, CollapsingHeader, TreeNode */
  checked?: boolean;
  /** Default open state for CollapsingHeader, TreeNode */
  defaultOpen?: boolean;
  /** RadioButton group name and integer value */
  radioGroup?: string;
  radioValue?: number;
  /** Numeric controls (SliderFloat, SliderInt, DragFloat) */
  value?: number;
  min?: number;
  max?: number;
  speed?: number;
  format?: string;
  /** Text input placeholder / buffer size / initial value */
  inputValue?: string;
  hint?: string;
  maxLength?: number;
  /** Combo items & selected index */
  items?: string[];
  selectedIndex?: number;
  /** ProgressBar fraction [0..1] and overlay text */
  fraction?: number;
  overlay?: string;
  /** PlotLines sample values and scale */
  plotValues?: number[];
  scaleMin?: number;
  scaleMax?: number;
  /** Child border toggle */
  border?: boolean;
  /** SameLine offset and spacing */
  offsetFromStartX?: number;
  spacing?: number;
  /** Table column headers & flags */
  columns?: string[];
  tableBorders?: boolean;
  tableRowBg?: boolean;
  tableResizable?: boolean;
  /** MenuItem shortcut, selected state, and enabled flag */
  shortcut?: string;
  selected?: boolean;
  enabled?: boolean;
  /** PopupModal initial open flag */
  openByDefault?: boolean;
  /** Image placeholder texture identifier, dimensions, and UV coordinates */
  textureId?: string;
  width?: number;
  height?: number;
  uv0?: Vec2;
  uv1?: Vec2;
  /** CustomCode raw C++ snippet */
  code?: string;
  /** Disabled state */
  disabled?: boolean;
  /** Full-width item (-FLT_MIN) */
  fullWidth?: boolean;
}

export interface ImGuiWidgetNode extends NodeBase {
  type: WidgetType;
  parentId: string;
  children: string[];
  props: ImGuiWidgetProps;
}

export type SceneNode = ImGuiWindowNode | ImGuiWidgetNode;

export const IMGUI_COLOR_SLOTS = [
  'Text',
  'TextDisabled',
  'WindowBg',
  'ChildBg',
  'PopupBg',
  'Border',
  'BorderShadow',
  'FrameBg',
  'FrameBgHovered',
  'FrameBgActive',
  'TitleBg',
  'TitleBgActive',
  'TitleBgCollapsed',
  'MenuBarBg',
  'ScrollbarBg',
  'ScrollbarGrab',
  'ScrollbarGrabHovered',
  'ScrollbarGrabActive',
  'CheckMark',
  'SliderGrab',
  'SliderGrabActive',
  'Button',
  'ButtonHovered',
  'ButtonActive',
  'Header',
  'HeaderHovered',
  'HeaderActive',
  'Separator',
  'SeparatorHovered',
  'SeparatorActive',
  'ResizeGrip',
  'ResizeGripHovered',
  'ResizeGripActive',
  'Tab',
  'TabHovered',
  'TabActive',
  'PlotLines',
  'PlotLinesHovered',
  'TableHeaderBg',
  'TableBorderStrong',
  'TableBorderLight',
  'TableRowBg',
  'TableRowBgAlt',
  'TextSelectedBg',
] as const;

export type ImGuiColorSlot = (typeof IMGUI_COLOR_SLOTS)[number];

export type ImGuiStylePresetId = 'Dark' | 'Light' | 'Classic' | 'Midnight' | 'Nordic';

export interface ImGuiStyleConfig {
  preset: ImGuiStylePresetId;
  alpha: number;
  disabledAlpha: number;
  windowPadding: Vec2;
  windowRounding: number;
  windowBorderSize: number;
  childRounding: number;
  childBorderSize: number;
  popupRounding: number;
  popupBorderSize: number;
  framePadding: Vec2;
  frameRounding: number;
  frameBorderSize: number;
  itemSpacing: Vec2;
  itemInnerSpacing: Vec2;
  cellPadding: Vec2;
  indentSpacing: number;
  scrollbarSize: number;
  scrollbarRounding: number;
  grabMinSize: number;
  grabRounding: number;
  tabRounding: number;
  tabBorderSize: number;
  fontSize: number;
  colors: Record<ImGuiColorSlot, RgbaColor>;
}

export type CanvasMode = 'edit' | 'interact';

export interface ViewportConfig {
  mode: CanvasMode;
  snapToGrid: boolean;
  gridSize: number;
  showGrid: boolean;
  zoom: number;
  pan: Vec2;
}

export interface ProjectState {
  schemaVersion: typeof SCHEMA_VERSION;
  name: string;
  rootWindowIds: string[];
  nodes: Record<string, SceneNode>;
  selectedId: string | null;
  style: ImGuiStyleConfig;
  viewport: ViewportConfig;
}

export interface ValidationError {
  path: string;
  message: string;
}

export type ValidationResult =
  | { ok: true; project: ProjectState }
  | { ok: false; errors: ValidationError[] };
