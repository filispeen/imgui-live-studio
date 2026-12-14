import {
  type CodeGeneratorOptions,
  DEFAULT_CODE_OPTIONS,
  EXPORT_LANGUAGES,
  type ExportLanguage,
  generateCode,
  getExportLanguageMeta,
} from '../codegen';
import { importImGuiCpp } from '../importer';
import {
  canAcceptChild,
  CONTAINER_TYPES,
  createEmptyProjectState,
  PALETTE_CATALOG,
} from '../model/defaults';
import {
  IMGUI_COLOR_SLOTS,
  type ImGuiColorSlot,
  type ImGuiStyleConfig,
  type ImGuiStylePresetId,
  type ImGuiWidgetProps,
  type ImGuiWindowFlags,
  type NodeType,
  type ProjectState,
  type RgbaColor,
  type SceneNode,
  type Vec2,
} from '../model/types';
import { parseAndValidateProjectJson, validateProjectState } from '../model/validation';
import { invokeTauriCommand, isTauriRuntime, listenTauriEvent } from '../platform/runtime';
import {
  createHistoryState,
  historyReducer,
  isDescendantOf,
  type ProjectAction,
} from '../store/projectStore';
import { PROJECT_TEMPLATES } from '../templates/presets';

export interface McpServerStatus {
  active: boolean;
  port: number;
  url: string;
  healthUrl: string;
  error: string | null;
}

export interface McpRequestEventPayload {
  requestId: string;
  tool: string;
  arguments: Record<string, unknown>;
}

export interface McpBridgeResponsePayload {
  requestId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface McpToolExecutionContext {
  getProject: () => ProjectState;
  dispatch: (action: ProjectAction) => void;
  resetRuntime: () => void;
}

const VALID_NODE_TYPES: ReadonlySet<string> = new Set(PALETTE_CATALOG.map((item) => item.type));
const VALID_PRESETS: readonly ImGuiStylePresetId[] = [
  'Dark',
  'Light',
  'Classic',
  'Midnight',
  'Nordic',
];
const VALID_COLOR_SLOTS: ReadonlySet<string> = new Set(IMGUI_COLOR_SLOTS);
const VALID_EXPORT_LANGUAGES: ReadonlySet<string> = new Set(
  EXPORT_LANGUAGES.map((item) => item.id),
);

type NumericStyleKey =
  | 'alpha'
  | 'disabledAlpha'
  | 'windowRounding'
  | 'windowBorderSize'
  | 'childRounding'
  | 'childBorderSize'
  | 'popupRounding'
  | 'popupBorderSize'
  | 'frameRounding'
  | 'frameBorderSize'
  | 'indentSpacing'
  | 'scrollbarSize'
  | 'scrollbarRounding'
  | 'grabMinSize'
  | 'grabRounding'
  | 'tabRounding'
  | 'tabBorderSize'
  | 'fontSize';

type Vec2StyleKey =
  | 'windowPadding'
  | 'framePadding'
  | 'itemSpacing'
  | 'itemInnerSpacing'
  | 'cellPadding';

const NUMERIC_STYLE_RANGES: Record<NumericStyleKey, [number, number]> = {
  alpha: [0.2, 1.0],
  disabledAlpha: [0.1, 1.0],
  windowRounding: [0, 24],
  windowBorderSize: [0, 4],
  childRounding: [0, 24],
  childBorderSize: [0, 4],
  popupRounding: [0, 24],
  popupBorderSize: [0, 4],
  frameRounding: [0, 20],
  frameBorderSize: [0, 4],
  indentSpacing: [0, 60],
  scrollbarSize: [4, 32],
  scrollbarRounding: [0, 20],
  grabMinSize: [4, 40],
  grabRounding: [0, 20],
  tabRounding: [0, 20],
  tabBorderSize: [0, 4],
  fontSize: [10, 24],
};

const VEC2_STYLE_RANGES: Record<Vec2StyleKey, [number, number]> = {
  windowPadding: [0, 40],
  framePadding: [0, 24],
  itemSpacing: [0, 32],
  itemInnerSpacing: [0, 24],
  cellPadding: [0, 24],
};

const STYLE_KEY_ALIASES: Record<string, NumericStyleKey | Vec2StyleKey> = {
  alpha: 'alpha',
  Alpha: 'alpha',
  disabledAlpha: 'disabledAlpha',
  DisabledAlpha: 'disabledAlpha',
  windowPadding: 'windowPadding',
  WindowPadding: 'windowPadding',
  windowRounding: 'windowRounding',
  WindowRounding: 'windowRounding',
  windowBorderSize: 'windowBorderSize',
  WindowBorderSize: 'windowBorderSize',
  childRounding: 'childRounding',
  ChildRounding: 'childRounding',
  childBorderSize: 'childBorderSize',
  ChildBorderSize: 'childBorderSize',
  popupRounding: 'popupRounding',
  PopupRounding: 'popupRounding',
  popupBorderSize: 'popupBorderSize',
  PopupBorderSize: 'popupBorderSize',
  framePadding: 'framePadding',
  FramePadding: 'framePadding',
  frameRounding: 'frameRounding',
  FrameRounding: 'frameRounding',
  frameBorderSize: 'frameBorderSize',
  FrameBorderSize: 'frameBorderSize',
  itemSpacing: 'itemSpacing',
  ItemSpacing: 'itemSpacing',
  itemInnerSpacing: 'itemInnerSpacing',
  ItemInnerSpacing: 'itemInnerSpacing',
  cellPadding: 'cellPadding',
  CellPadding: 'cellPadding',
  indentSpacing: 'indentSpacing',
  IndentSpacing: 'indentSpacing',
  scrollbarSize: 'scrollbarSize',
  ScrollbarSize: 'scrollbarSize',
  scrollbarRounding: 'scrollbarRounding',
  ScrollbarRounding: 'scrollbarRounding',
  grabMinSize: 'grabMinSize',
  GrabMinSize: 'grabMinSize',
  grabRounding: 'grabRounding',
  GrabRounding: 'grabRounding',
  tabRounding: 'tabRounding',
  TabRounding: 'tabRounding',
  tabBorderSize: 'tabBorderSize',
  TabBorderSize: 'tabBorderSize',
  fontSize: 'fontSize',
  FontSize: 'fontSize',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseVec2(value: unknown, fieldName: string): Vec2 {
  if (!isRecord(value) || !isFiniteNumber(value.x) || !isFiniteNumber(value.y)) {
    throw new Error(`Field "${fieldName}" must be an object with finite numeric { x, y }.`);
  }
  return { x: value.x, y: value.y };
}

function parseRgba(value: unknown, fieldName: string): RgbaColor {
  if (
    !isRecord(value) ||
    !isFiniteNumber(value.r) ||
    !isFiniteNumber(value.g) ||
    !isFiniteNumber(value.b) ||
    !isFiniteNumber(value.a)
  ) {
    throw new Error(`Color "${fieldName}" must be { r, g, b, a } with finite numbers in [0, 1].`);
  }
  if (
    value.r < 0 ||
    value.r > 1 ||
    value.g < 0 ||
    value.g > 1 ||
    value.b < 0 ||
    value.b > 1 ||
    value.a < 0 ||
    value.a > 1
  ) {
    throw new Error(`Color "${fieldName}" channels must be within [0, 1].`);
  }
  return { r: value.r, g: value.g, b: value.b, a: value.a };
}

function parseWindowFlagsPatch(value: unknown): Partial<ImGuiWindowFlags> {
  if (!isRecord(value)) {
    throw new Error('Window "flags" must be an object of boolean flags.');
  }
  const allowedKeys: ReadonlyArray<keyof ImGuiWindowFlags> = [
    'noTitleBar',
    'noResize',
    'noMove',
    'noCollapse',
    'noBackground',
    'menuBar',
  ];
  const patch: Partial<ImGuiWindowFlags> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!allowedKeys.includes(key as keyof ImGuiWindowFlags)) {
      throw new Error(`Unknown window flag "${key}".`);
    }
    if (typeof raw !== 'boolean') {
      throw new Error(`Window flag "${key}" must be a boolean.`);
    }
    patch[key as keyof ImGuiWindowFlags] = raw;
  }
  return patch;
}

function parseWidgetPropsPatch(value: unknown): Partial<ImGuiWidgetProps> {
  if (!isRecord(value)) {
    throw new Error('Widget "props" must be a JSON object.');
  }
  const patch: Partial<ImGuiWidgetProps> = {};
  if ('text' in value) {
    if (typeof value.text !== 'string') throw new Error('props.text must be a string.');
    patch.text = value.text;
  }
  if ('color' in value) {
    patch.color = parseRgba(value.color, 'props.color');
  }
  if ('size' in value) {
    patch.size = parseVec2(value.size, 'props.size');
  }
  if ('checked' in value) {
    if (typeof value.checked !== 'boolean') throw new Error('props.checked must be a boolean.');
    patch.checked = value.checked;
  }
  if ('defaultOpen' in value) {
    if (typeof value.defaultOpen !== 'boolean') {
      throw new Error('props.defaultOpen must be a boolean.');
    }
    patch.defaultOpen = value.defaultOpen;
  }
  if ('radioGroup' in value) {
    if (typeof value.radioGroup !== 'string') throw new Error('props.radioGroup must be a string.');
    patch.radioGroup = value.radioGroup;
  }
  if ('radioValue' in value) {
    if (!isFiniteNumber(value.radioValue)) {
      throw new Error('props.radioValue must be a finite number.');
    }
    patch.radioValue = value.radioValue;
  }
  if ('value' in value) {
    if (!isFiniteNumber(value.value)) throw new Error('props.value must be a finite number.');
    patch.value = value.value;
  }
  if ('min' in value) {
    if (!isFiniteNumber(value.min)) throw new Error('props.min must be a finite number.');
    patch.min = value.min;
  }
  if ('max' in value) {
    if (!isFiniteNumber(value.max)) throw new Error('props.max must be a finite number.');
    patch.max = value.max;
  }
  if ('speed' in value) {
    if (!isFiniteNumber(value.speed) || value.speed <= 0) {
      throw new Error('props.speed must be a positive finite number.');
    }
    patch.speed = value.speed;
  }
  if ('format' in value) {
    if (typeof value.format !== 'string') throw new Error('props.format must be a string.');
    patch.format = value.format;
  }
  if ('inputValue' in value) {
    if (typeof value.inputValue !== 'string') throw new Error('props.inputValue must be a string.');
    patch.inputValue = value.inputValue;
  }
  if ('hint' in value) {
    if (typeof value.hint !== 'string') throw new Error('props.hint must be a string.');
    patch.hint = value.hint;
  }
  if ('maxLength' in value) {
    if (!isFiniteNumber(value.maxLength) || value.maxLength < 16) {
      throw new Error('props.maxLength must be a finite number >= 16.');
    }
    patch.maxLength = Math.round(value.maxLength);
  }
  if ('items' in value) {
    if (!Array.isArray(value.items) || !value.items.every((item) => typeof item === 'string')) {
      throw new Error('props.items must be an array of strings.');
    }
    patch.items = [...value.items];
  }
  if ('selectedIndex' in value) {
    if (!isFiniteNumber(value.selectedIndex) || value.selectedIndex < 0) {
      throw new Error('props.selectedIndex must be a non-negative number.');
    }
    patch.selectedIndex = Math.round(value.selectedIndex);
  }
  if ('fraction' in value) {
    if (!isFiniteNumber(value.fraction) || value.fraction < 0 || value.fraction > 1) {
      throw new Error('props.fraction must be a number in [0, 1].');
    }
    patch.fraction = value.fraction;
  }
  if ('overlay' in value) {
    if (typeof value.overlay !== 'string') throw new Error('props.overlay must be a string.');
    patch.overlay = value.overlay;
  }
  if ('plotValues' in value) {
    if (
      !Array.isArray(value.plotValues) ||
      !value.plotValues.every((n) => isFiniteNumber(n))
    ) {
      throw new Error('props.plotValues must be an array of finite numbers.');
    }
    patch.plotValues = [...value.plotValues];
  }
  if ('scaleMin' in value) {
    if (!isFiniteNumber(value.scaleMin)) throw new Error('props.scaleMin must be a finite number.');
    patch.scaleMin = value.scaleMin;
  }
  if ('scaleMax' in value) {
    if (!isFiniteNumber(value.scaleMax)) throw new Error('props.scaleMax must be a finite number.');
    patch.scaleMax = value.scaleMax;
  }
  if ('border' in value) {
    if (typeof value.border !== 'boolean') throw new Error('props.border must be a boolean.');
    patch.border = value.border;
  }
  if ('offsetFromStartX' in value) {
    if (!isFiniteNumber(value.offsetFromStartX)) {
      throw new Error('props.offsetFromStartX must be a finite number.');
    }
    patch.offsetFromStartX = value.offsetFromStartX;
  }
  if ('spacing' in value) {
    if (!isFiniteNumber(value.spacing)) throw new Error('props.spacing must be a finite number.');
    patch.spacing = value.spacing;
  }
  if ('columns' in value) {
    if (
      !Array.isArray(value.columns) ||
      value.columns.length === 0 ||
      !value.columns.every((col) => typeof col === 'string')
    ) {
      throw new Error('props.columns must be a non-empty array of strings.');
    }
    patch.columns = [...value.columns];
  }
  if ('tableBorders' in value) {
    if (typeof value.tableBorders !== 'boolean') {
      throw new Error('props.tableBorders must be a boolean.');
    }
    patch.tableBorders = value.tableBorders;
  }
  if ('tableRowBg' in value) {
    if (typeof value.tableRowBg !== 'boolean') throw new Error('props.tableRowBg must be a boolean.');
    patch.tableRowBg = value.tableRowBg;
  }
  if ('tableResizable' in value) {
    if (typeof value.tableResizable !== 'boolean') {
      throw new Error('props.tableResizable must be a boolean.');
    }
    patch.tableResizable = value.tableResizable;
  }
  if ('disabled' in value) {
    if (typeof value.disabled !== 'boolean') throw new Error('props.disabled must be a boolean.');
    patch.disabled = value.disabled;
  }
  if ('fullWidth' in value) {
    if (typeof value.fullWidth !== 'boolean') throw new Error('props.fullWidth must be a boolean.');
    patch.fullWidth = value.fullWidth;
  }
  if ('shortcut' in value) {
    if (typeof value.shortcut !== 'string') throw new Error('props.shortcut must be a string.');
    patch.shortcut = value.shortcut;
  }
  if ('selected' in value) {
    if (typeof value.selected !== 'boolean') throw new Error('props.selected must be a boolean.');
    patch.selected = value.selected;
  }
  if ('enabled' in value) {
    if (typeof value.enabled !== 'boolean') throw new Error('props.enabled must be a boolean.');
    patch.enabled = value.enabled;
  }
  if ('openByDefault' in value) {
    if (typeof value.openByDefault !== 'boolean') {
      throw new Error('props.openByDefault must be a boolean.');
    }
    patch.openByDefault = value.openByDefault;
  }
  if ('textureId' in value) {
    if (typeof value.textureId !== 'string') throw new Error('props.textureId must be a string.');
    patch.textureId = value.textureId;
  }
  if ('width' in value) {
    if (!isFiniteNumber(value.width) || value.width < 1) {
      throw new Error('props.width must be a finite number >= 1.');
    }
    patch.width = value.width;
  }
  if ('height' in value) {
    if (!isFiniteNumber(value.height) || value.height < 1) {
      throw new Error('props.height must be a finite number >= 1.');
    }
    patch.height = value.height;
  }
  if ('uv0' in value) {
    patch.uv0 = parseVec2(value.uv0, 'props.uv0');
  }
  if ('uv1' in value) {
    patch.uv1 = parseVec2(value.uv1, 'props.uv1');
  }
  if ('code' in value) {
    if (typeof value.code !== 'string') throw new Error('props.code must be a string.');
    patch.code = value.code;
  }
  return patch;
}

function summarizeProject(project: ProjectState) {
  return {
    name: project.name,
    selectedId: project.selectedId,
    stylePreset: project.style.preset,
    rootWindowCount: project.rootWindowIds.length,
    nodeCount: Object.keys(project.nodes).length,
    windows: project.rootWindowIds
      .map((id) => project.nodes[id])
      .filter((node): node is SceneNode => Boolean(node))
      .map((node) => ({
        id: node.id,
        label: node.label,
        visible: node.visible,
        childCount: node.children.length,
      })),
  };
}

function handleListCapabilities() {
  const containerTypes = Array.from(CONTAINER_TYPES);
  return {
    widgetCount: PALETTE_CATALOG.length,
    widgetTypes: PALETTE_CATALOG.map((item) => ({
      type: item.type,
      category: item.category,
      isContainer: item.isContainer,
      description: item.shortDesc,
    })),
    nestingRules: {
      containerTypes,
      rules: [
        'Window nodes are top-level roots only and cannot be nested inside another node.',
        'PopupModal can live at the top-level root or directly inside a Window.',
        'MenuBar can be placed inside Window, Child, or PopupModal and accepts Menu (and CustomCode) children.',
        'Menu can be placed inside MenuBar or another Menu and accepts MenuItem, Menu, Separator (and CustomCode) children.',
        'MenuItem can only be placed directly inside a Menu.',
        'TabBar accepts TabItem (and CustomCode) direct children.',
        'TabItem can only be placed directly inside a TabBar.',
        'CustomCode is allowed inside any container.',
        'Other containers (Window, CollapsingHeader, TreeNode, Child, Group, TabItem, Table, PopupModal) accept general widgets and containers except Window, TabItem, Menu, and MenuItem (and PopupModal only nests directly inside Window).',
        'Leaf widgets, Image, CustomCode, and layout primitives cannot have children.',
      ],
    },
    stylePresets: [...VALID_PRESETS],
    colorSlots: [...IMGUI_COLOR_SLOTS],
    templates: PROJECT_TEMPLATES.map((tpl) => ({
      id: tpl.id,
      name: tpl.name,
      description: tpl.description,
      stylePreset: tpl.stylePreset,
    })),
    exportTargets: EXPORT_LANGUAGES.map((lang) => ({
      id: lang.id,
      label: lang.label,
      shortLabel: lang.shortLabel,
      extension: lang.extension,
      fileExtensions: [...lang.fileExtensions],
    })),
  };
}

function handleCreateProject(
  args: Record<string, unknown>,
  ctx: McpToolExecutionContext,
) {
  const templateQuery = typeof args.template === 'string' ? args.template.trim() : '';
  const nameOverride = typeof args.name === 'string' ? args.name.trim() : '';

  let nextProject: ProjectState;
  let templateId: string | null = null;

  if (templateQuery.length > 0) {
    const lower = templateQuery.toLowerCase();
    const matched = PROJECT_TEMPLATES.find(
      (tpl) => tpl.id.toLowerCase() === lower || tpl.name.toLowerCase() === lower,
    );
    if (!matched) {
      const available = PROJECT_TEMPLATES.map((t) => `${t.id} (${t.name})`).join(', ');
      throw new Error(`Unknown template "${templateQuery}". Available templates: ${available}.`);
    }
    nextProject = matched.build();
    templateId = matched.id;
    if (nameOverride.length > 0) {
      nextProject = { ...nextProject, name: nameOverride };
    }
  } else {
    nextProject = createEmptyProjectState(nameOverride.length > 0 ? nameOverride : undefined);
  }

  ctx.dispatch({ type: 'LOAD_PROJECT', project: nextProject });
  ctx.resetRuntime();

  return {
    created: true,
    template: templateId,
    summary: summarizeProject(ctx.getProject()),
  };
}

function applySingleTreeMutation(
  opArgs: Record<string, unknown>,
  ctx: McpToolExecutionContext,
): Record<string, unknown> {
  const operation = opArgs.operation;
  if (typeof operation !== 'string') {
    throw new Error('Tree mutation requires an "operation" string.');
  }

  const project = ctx.getProject();

  switch (operation) {
    case 'add': {
      const nodeType = opArgs.nodeType;
      if (typeof nodeType !== 'string' || !VALID_NODE_TYPES.has(nodeType)) {
        throw new Error(`Invalid nodeType "${String(nodeType)}".`);
      }
      const typedNodeType = nodeType as NodeType;
      const targetParentId =
        typeof opArgs.targetParentId === 'string' ? opArgs.targetParentId : undefined;

      if (typedNodeType === 'Window') {
        if (targetParentId) {
          throw new Error('Window nodes cannot be nested inside a targetParentId.');
        }
      } else if (targetParentId !== undefined) {
        const parent = project.nodes[targetParentId];
        if (!parent) {
          throw new Error(`Target parent "${targetParentId}" does not exist.`);
        }
        if (!canAcceptChild(parent.type, typedNodeType)) {
          throw new Error(
            `Invalid nesting: "${typedNodeType}" cannot be placed inside "${parent.type}".`,
          );
        }
      } else if (typedNodeType === 'TabItem') {
        const hasTabBar = Object.values(project.nodes).some((node) => node.type === 'TabBar');
        if (!hasTabBar) {
          throw new Error(
            'Invalid nesting: "TabItem" requires an existing TabBar parent container.',
          );
        }
      } else if (typedNodeType === 'Menu') {
        const hasMenuContainer = Object.values(project.nodes).some(
          (node) => node.type === 'MenuBar' || node.type === 'Menu',
        );
        if (!hasMenuContainer) {
          throw new Error(
            'Invalid nesting: "Menu" requires an existing MenuBar or Menu parent container.',
          );
        }
      } else if (typedNodeType === 'MenuItem') {
        const hasMenu = Object.values(project.nodes).some((node) => node.type === 'Menu');
        if (!hasMenu) {
          throw new Error(
            'Invalid nesting: "MenuItem" requires an existing Menu parent container.',
          );
        }
      } else if (typedNodeType !== 'PopupModal' && project.rootWindowIds.length === 0) {
        throw new Error('Cannot add widget because the project has no root Window.');
      }

      const prevNodeIds = new Set(Object.keys(project.nodes));
      ctx.dispatch({
        type: 'ADD_NODE',
        nodeType: typedNodeType,
        targetParentId,
      });

      const afterAdd = ctx.getProject();
      const createdId =
        afterAdd.selectedId && !prevNodeIds.has(afterAdd.selectedId)
          ? afterAdd.selectedId
          : Object.keys(afterAdd.nodes).find((id) => !prevNodeIds.has(id));

      if (!createdId) {
        throw new Error(`Failed to add node of type "${typedNodeType}".`);
      }

      if (
        typeof opArgs.label === 'string' ||
        typeof opArgs.visible === 'boolean' ||
        typeof opArgs.cppVarName === 'string'
      ) {
        ctx.dispatch({
          type: 'UPDATE_NODE_META',
          nodeId: createdId,
          patch: {
            ...(typeof opArgs.label === 'string' ? { label: opArgs.label } : {}),
            ...(typeof opArgs.visible === 'boolean' ? { visible: opArgs.visible } : {}),
            ...(typeof opArgs.cppVarName === 'string' ? { cppVarName: opArgs.cppVarName } : {}),
          },
        });
      }

      if (typedNodeType === 'Window') {
        const winPatch: {
          pos?: Vec2;
          size?: Vec2;
          collapsed?: boolean;
          flags?: Partial<ImGuiWindowFlags>;
        } = {};
        if ('pos' in opArgs && opArgs.pos !== undefined) {
          winPatch.pos = parseVec2(opArgs.pos, 'pos');
        }
        if ('size' in opArgs && opArgs.size !== undefined) {
          winPatch.size = parseVec2(opArgs.size, 'size');
        }
        if (typeof opArgs.collapsed === 'boolean') {
          winPatch.collapsed = opArgs.collapsed;
        }
        if ('flags' in opArgs && opArgs.flags !== undefined) {
          winPatch.flags = parseWindowFlagsPatch(opArgs.flags);
        }
        if (Object.keys(winPatch).length > 0) {
          ctx.dispatch({ type: 'UPDATE_WINDOW', nodeId: createdId, patch: winPatch });
        }
      } else if ('props' in opArgs && opArgs.props !== undefined) {
        const propsPatch = parseWidgetPropsPatch(opArgs.props);
        if (Object.keys(propsPatch).length > 0) {
          ctx.dispatch({ type: 'UPDATE_WIDGET_PROPS', nodeId: createdId, patch: propsPatch });
        }
      }

      const finalState = ctx.getProject();
      return {
        operation: 'add',
        nodeId: createdId,
        node: finalState.nodes[createdId],
      };
    }

    case 'update': {
      const nodeId = opArgs.nodeId;
      if (typeof nodeId !== 'string' || !project.nodes[nodeId]) {
        throw new Error(`Node "${String(nodeId)}" does not exist.`);
      }
      const existing = project.nodes[nodeId];

      if (
        typeof opArgs.label === 'string' ||
        typeof opArgs.visible === 'boolean' ||
        typeof opArgs.cppVarName === 'string'
      ) {
        ctx.dispatch({
          type: 'UPDATE_NODE_META',
          nodeId,
          patch: {
            ...(typeof opArgs.label === 'string' ? { label: opArgs.label } : {}),
            ...(typeof opArgs.visible === 'boolean' ? { visible: opArgs.visible } : {}),
            ...(typeof opArgs.cppVarName === 'string' ? { cppVarName: opArgs.cppVarName } : {}),
          },
        });
      }

      if (existing.type === 'Window') {
        const winPatch: {
          pos?: Vec2;
          size?: Vec2;
          collapsed?: boolean;
          flags?: Partial<ImGuiWindowFlags>;
        } = {};
        if ('pos' in opArgs && opArgs.pos !== undefined) {
          winPatch.pos = parseVec2(opArgs.pos, 'pos');
        }
        if ('size' in opArgs && opArgs.size !== undefined) {
          winPatch.size = parseVec2(opArgs.size, 'size');
        }
        if (typeof opArgs.collapsed === 'boolean') {
          winPatch.collapsed = opArgs.collapsed;
        }
        if ('flags' in opArgs && opArgs.flags !== undefined) {
          winPatch.flags = parseWindowFlagsPatch(opArgs.flags);
        }
        if (Object.keys(winPatch).length > 0) {
          ctx.dispatch({ type: 'UPDATE_WINDOW', nodeId, patch: winPatch });
        }
      } else if ('props' in opArgs && opArgs.props !== undefined) {
        const propsPatch = parseWidgetPropsPatch(opArgs.props);
        if (Object.keys(propsPatch).length > 0) {
          ctx.dispatch({ type: 'UPDATE_WIDGET_PROPS', nodeId, patch: propsPatch });
        }
      }

      return {
        operation: 'update',
        nodeId,
        node: ctx.getProject().nodes[nodeId],
      };
    }

    case 'move': {
      const nodeId = opArgs.nodeId;
      const targetParentId = opArgs.targetParentId;
      if (typeof nodeId !== 'string' || !project.nodes[nodeId]) {
        throw new Error(`Node "${String(nodeId)}" does not exist.`);
      }
      if (typeof targetParentId !== 'string' || !project.nodes[targetParentId]) {
        throw new Error(`Target parent "${String(targetParentId)}" does not exist.`);
      }
      const node = project.nodes[nodeId];
      const targetParent = project.nodes[targetParentId];
      if (node.type === 'Window') {
        throw new Error('Window nodes cannot be moved inside another container.');
      }
      if (!canAcceptChild(targetParent.type, node.type)) {
        throw new Error(
          `Invalid nesting: "${node.type}" cannot be moved inside "${targetParent.type}".`,
        );
      }
      if (isDescendantOf(project.nodes, nodeId, targetParentId)) {
        throw new Error('Invalid move: cannot move a node into itself or its own descendant.');
      }
      const targetIndex = isFiniteNumber(opArgs.targetIndex)
        ? Math.round(opArgs.targetIndex)
        : undefined;

      ctx.dispatch({ type: 'MOVE_NODE', nodeId, targetParentId, targetIndex });
      return {
        operation: 'move',
        nodeId,
        targetParentId,
        node: ctx.getProject().nodes[nodeId],
      };
    }

    case 'reorder': {
      const nodeId = opArgs.nodeId;
      const direction = opArgs.direction;
      if (typeof nodeId !== 'string' || !project.nodes[nodeId]) {
        throw new Error(`Node "${String(nodeId)}" does not exist.`);
      }
      if (direction !== 'up' && direction !== 'down') {
        throw new Error('Reorder requires direction "up" or "down".');
      }
      ctx.dispatch({ type: 'REORDER_NODE', nodeId, direction });
      return { operation: 'reorder', nodeId, direction };
    }

    case 'duplicate': {
      const nodeId = opArgs.nodeId;
      if (typeof nodeId !== 'string' || !project.nodes[nodeId]) {
        throw new Error(`Node "${String(nodeId)}" does not exist.`);
      }
      ctx.dispatch({ type: 'DUPLICATE_NODE', nodeId });
      const afterDup = ctx.getProject();
      return {
        operation: 'duplicate',
        sourceNodeId: nodeId,
        duplicatedNodeId: afterDup.selectedId,
      };
    }

    case 'delete': {
      const nodeId = opArgs.nodeId;
      if (typeof nodeId !== 'string' || !project.nodes[nodeId]) {
        throw new Error(`Node "${String(nodeId)}" does not exist.`);
      }
      ctx.dispatch({ type: 'DELETE_NODE', nodeId });
      return {
        operation: 'delete',
        deletedNodeId: nodeId,
        selectedId: ctx.getProject().selectedId,
      };
    }

    case 'select': {
      const nodeId =
        opArgs.nodeId === null
          ? null
          : typeof opArgs.nodeId === 'string'
          ? opArgs.nodeId
          : undefined;
      if (nodeId === undefined) {
        throw new Error('Select requires "nodeId" (string or null).');
      }
      if (nodeId !== null && !project.nodes[nodeId]) {
        throw new Error(`Node "${nodeId}" does not exist.`);
      }
      ctx.dispatch({ type: 'SELECT_NODE', nodeId });
      return { operation: 'select', selectedId: ctx.getProject().selectedId };
    }

    default:
      throw new Error(`Unsupported tree operation "${operation}".`);
  }
}

function handleMutateTree(args: Record<string, unknown>, ctx: McpToolExecutionContext) {
  if (Array.isArray(args.operations)) {
    const results: Array<Record<string, unknown>> = [];
    for (const entry of args.operations) {
      if (!isRecord(entry)) {
        throw new Error('Every entry in "operations" must be an object.');
      }
      results.push(applySingleTreeMutation(entry, ctx));
    }
    return {
      applied: results.length,
      results,
      summary: summarizeProject(ctx.getProject()),
    };
  }

  const single = applySingleTreeMutation(args, ctx);
  return {
    ...single,
    summary: summarizeProject(ctx.getProject()),
  };
}

function handleSetStyle(args: Record<string, unknown>, ctx: McpToolExecutionContext) {
  if ('preset' in args && args.preset !== undefined) {
    if (
      typeof args.preset !== 'string' ||
      !VALID_PRESETS.includes(args.preset as ImGuiStylePresetId)
    ) {
      throw new Error(
        `Invalid style preset "${String(args.preset)}". Valid presets: ${VALID_PRESETS.join(', ')}.`,
      );
    }
    ctx.dispatch({
      type: 'APPLY_STYLE_PRESET',
      preset: args.preset as ImGuiStylePresetId,
    });
  }

  if ('fields' in args && args.fields !== undefined) {
    if (!isRecord(args.fields)) {
      throw new Error('"fields" must be an object mapping style properties to values.');
    }
    const patch: Partial<Omit<ImGuiStyleConfig, 'colors'>> = {};
    for (const [rawKey, rawVal] of Object.entries(args.fields)) {
      const canonical = STYLE_KEY_ALIASES[rawKey];
      if (!canonical) {
        throw new Error(`Unknown ImGuiStyle field "${rawKey}".`);
      }
      if (canonical in VEC2_STYLE_RANGES) {
        const key = canonical as Vec2StyleKey;
        const [min, max] = VEC2_STYLE_RANGES[key];
        const vec = parseVec2(rawVal, rawKey);
        if (vec.x < min || vec.x > max || vec.y < min || vec.y > max) {
          throw new Error(`Style field "${rawKey}" components must be within [${min}, ${max}].`);
        }
        patch[key] = vec;
      } else {
        const key = canonical as NumericStyleKey;
        const [min, max] = NUMERIC_STYLE_RANGES[key];
        if (!isFiniteNumber(rawVal) || rawVal < min || rawVal > max) {
          throw new Error(`Style field "${rawKey}" must be a number within [${min}, ${max}].`);
        }
        patch[key] = rawVal;
      }
    }
    if (Object.keys(patch).length > 0) {
      ctx.dispatch({ type: 'UPDATE_STYLE_FIELDS', patch });
    }
  }

  if ('colors' in args && args.colors !== undefined) {
    if (!isRecord(args.colors)) {
      throw new Error('"colors" must be an object mapping ImGuiCol_* slots to RGBA colors.');
    }
    for (const [rawSlot, rawColor] of Object.entries(args.colors)) {
      const normalizedSlot = rawSlot.startsWith('ImGuiCol_')
        ? rawSlot.slice('ImGuiCol_'.length)
        : rawSlot;
      if (!VALID_COLOR_SLOTS.has(normalizedSlot)) {
        throw new Error(`Unknown ImGuiCol color slot "${rawSlot}".`);
      }
      const color = parseRgba(rawColor, rawSlot);
      ctx.dispatch({
        type: 'UPDATE_STYLE_COLOR',
        slot: normalizedSlot as ImGuiColorSlot,
        color,
      });
    }
  }

  return {
    updated: true,
    style: ctx.getProject().style,
  };
}

function parseCodeGeneratorOptions(args: Record<string, unknown>): CodeGeneratorOptions {
  return {
    includeHeaders:
      typeof args.headers === 'boolean' ? args.headers : DEFAULT_CODE_OPTIONS.includeHeaders,
    includeState:
      typeof args.state === 'boolean' ? args.state : DEFAULT_CODE_OPTIONS.includeState,
    includeStyle:
      typeof args.style === 'boolean' ? args.style : DEFAULT_CODE_OPTIONS.includeStyle,
    includeAllStyleFields:
      typeof args.fullStyle === 'boolean'
        ? args.fullStyle
        : DEFAULT_CODE_OPTIONS.includeAllStyleFields,
    includeRenderFn:
      typeof args.renderUi === 'boolean' ? args.renderUi : DEFAULT_CODE_OPTIONS.includeRenderFn,
  };
}

function handleExportCode(
  args: Record<string, unknown>,
  ctx: McpToolExecutionContext,
  forcedLanguage?: ExportLanguage,
) {
  let language: ExportLanguage;
  if (forcedLanguage) {
    language = forcedLanguage;
  } else if (args.language === undefined || args.language === null) {
    language = 'cpp';
  } else if (
    typeof args.language === 'string' &&
    VALID_EXPORT_LANGUAGES.has(args.language)
  ) {
    language = args.language as ExportLanguage;
  } else {
    throw new Error(
      `Invalid language "${String(args.language)}". Valid export targets: ${EXPORT_LANGUAGES.map((l) => l.id).join(', ')}.`,
    );
  }

  const options = parseCodeGeneratorOptions(args);
  const project = ctx.getProject();
  const meta = getExportLanguageMeta(language);
  const code = generateCode(project, language, options);

  return {
    language,
    extension: meta.extension,
    projectName: project.name,
    options,
    code,
  };
}

function handleImportCpp(args: Record<string, unknown>, ctx: McpToolExecutionContext) {
  if (typeof args.code !== 'string') {
    throw new Error('Missing required "code" string parameter for imgui_import_cpp.');
  }

  let mode: 'replace' | 'append' = 'replace';
  if (args.mode !== undefined && args.mode !== null) {
    if (args.mode !== 'replace' && args.mode !== 'append') {
      throw new Error(
        `Invalid import mode "${String(args.mode)}". Expected "replace" or "append".`,
      );
    }
    mode = args.mode;
  }

  let applyStyle: boolean;
  if (args.applyStyle !== undefined && args.applyStyle !== null) {
    if (typeof args.applyStyle !== 'boolean') {
      throw new Error('Field "applyStyle" must be a boolean.');
    }
    applyStyle = args.applyStyle;
  } else {
    applyStyle = mode === 'replace';
  }

  const parsed = importImGuiCpp(args.code);
  if (!parsed.ok) {
    throw new Error(`${parsed.error.code}: ${parsed.error.message}`);
  }

  ctx.dispatch({
    type: mode === 'replace' ? 'IMPORT_CPP_REPLACE' : 'IMPORT_CPP_APPEND',
    project: parsed.project,
    applyStyle,
  });
  ctx.resetRuntime();

  return {
    imported: true,
    mode,
    applyStyle,
    summary: summarizeProject(ctx.getProject()),
    stats: parsed.stats,
    warnings: parsed.warnings,
  };
}

function handleLoadJson(args: Record<string, unknown>, ctx: McpToolExecutionContext) {
  if (!('json' in args)) {
    throw new Error('Missing required "json" parameter.');
  }

  const validation =
    typeof args.json === 'string'
      ? parseAndValidateProjectJson(args.json)
      : validateProjectState(args.json);

  if (!validation.ok) {
    const details = validation.errors
      .slice(0, 6)
      .map((err) => `${err.path}: ${err.message}`)
      .join('; ');
    throw new Error(`Invalid project JSON: ${details}`);
  }

  ctx.dispatch({ type: 'LOAD_PROJECT', project: validation.project });
  ctx.resetRuntime();

  return {
    loaded: true,
    summary: summarizeProject(ctx.getProject()),
  };
}

export function executeMcpTool(
  tool: string,
  args: Record<string, unknown>,
  ctx: McpToolExecutionContext,
): unknown {
  switch (tool) {
    case 'imgui_list_capabilities':
      return handleListCapabilities();
    case 'imgui_get_state': {
      const project = ctx.getProject();
      return {
        summary: summarizeProject(project),
        project,
      };
    }
    case 'imgui_create_project':
      return handleCreateProject(args, ctx);
    case 'imgui_mutate_tree':
      return handleMutateTree(args, ctx);
    case 'imgui_set_style':
      return handleSetStyle(args, ctx);
    case 'imgui_export_cpp':
      return handleExportCode(args, ctx, 'cpp');
    case 'imgui_export_code':
      return handleExportCode(args, ctx);
    case 'imgui_import_cpp':
      return handleImportCpp(args, ctx);
    case 'imgui_load_json':
      return handleLoadJson(args, ctx);
    default:
      throw new Error(`Unknown MCP tool "${tool}".`);
  }
}

export interface SyncBridgeSession {
  ctx: McpToolExecutionContext;
  commit: () => void;
}

export function createSyncBridgeSession(
  getLatestProject: () => ProjectState,
  reactDispatch: (action: ProjectAction) => void,
  resetRuntime: () => void,
): SyncBridgeSession {
  const initialProject = getLatestProject();
  let workingProject = initialProject;
  let dirty = false;

  return {
    ctx: {
      getProject: () => workingProject,
      dispatch: (action: ProjectAction) => {
        const nextProject = historyReducer(createHistoryState(workingProject), action).present;
        if (nextProject !== workingProject) {
          workingProject = nextProject;
          dirty = true;
        }
      },
      resetRuntime,
    },
    commit: () => {
      if (dirty && workingProject !== initialProject) {
        reactDispatch({ type: 'LOAD_PROJECT', project: workingProject });
      }
    },
  };
}

export async function fetchMcpServerStatus(): Promise<McpServerStatus | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invokeTauriCommand<McpServerStatus>('get_mcp_status');
}

export async function subscribeToMcpBridge(
  getLatestProject: () => ProjectState,
  reactDispatch: (action: ProjectAction) => void,
  resetRuntime: () => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }

  return listenTauriEvent<McpRequestEventPayload>('mcp:request', async (payload) => {
    const requestId = payload?.requestId;
    if (typeof requestId !== 'string' || requestId.length === 0) {
      return;
    }

    const args = isRecord(payload.arguments) ? payload.arguments : {};
    const session = createSyncBridgeSession(getLatestProject, reactDispatch, resetRuntime);

    let response: McpBridgeResponsePayload;
    try {
      const result = executeMcpTool(payload.tool, args, session.ctx);
      session.commit();
      response = {
        requestId,
        ok: true,
        result,
      };
    } catch (err) {
      response = {
        requestId,
        ok: false,
        error: err instanceof Error ? err.message : 'Unexpected MCP tool execution failure.',
      };
    }

    try {
      await invokeTauriCommand<boolean>('mcp_respond', { response });
    } catch {
      // Ignore IPC reply errors if the backend already timed out or exited
    }
  });
}
