import {
  canAcceptChild,
  createStylePreset,
  DEFAULT_VIEWPORT,
  DEFAULT_WINDOW_FLAGS,
  getDefaultWidgetProps,
  isRootLevelType,
  PALETTE_CATALOG,
} from './defaults';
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
  type ProjectState,
  type RgbaColor,
  type SceneNode,
  SCHEMA_VERSION,
  type ValidationError,
  type ValidationResult,
  type Vec2,
  type WidgetType,
} from './types';

const VALID_NODE_TYPES: ReadonlySet<string> = new Set(PALETTE_CATALOG.map((item) => item.type));
const VALID_PRESETS: ReadonlySet<string> = new Set<ImGuiStylePresetId>([
  'Dark',
  'Light',
  'Classic',
  'Midnight',
  'Nordic',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateNumberRange(
  value: unknown,
  min: number,
  max: number,
  path: string,
  errors: ValidationError[],
): number {
  if (!isFiniteNumber(value)) {
    errors.push({ path, message: 'Expected a finite number.' });
    return min;
  }
  if (value < min || value > max) {
    errors.push({ path, message: `Value ${value} out of range [${min}, ${max}].` });
    return Math.min(max, Math.max(min, value));
  }
  return value;
}

function validateVec2(
  value: unknown,
  min: number,
  max: number,
  path: string,
  errors: ValidationError[],
): Vec2 {
  if (!isRecord(value)) {
    errors.push({ path, message: 'Expected a Vec2 object { x, y }.' });
    return { x: 0, y: 0 };
  }
  const x = validateNumberRange(value.x, min, max, `${path}.x`, errors);
  const y = validateNumberRange(value.y, min, max, `${path}.y`, errors);
  return { x, y };
}

function validateRgba(value: unknown, path: string, errors: ValidationError[]): RgbaColor {
  if (!isRecord(value)) {
    errors.push({ path, message: 'Expected an RGBA color object { r, g, b, a }.' });
    return { r: 1, g: 1, b: 1, a: 1 };
  }
  return {
    r: validateNumberRange(value.r, 0, 1, `${path}.r`, errors),
    g: validateNumberRange(value.g, 0, 1, `${path}.g`, errors),
    b: validateNumberRange(value.b, 0, 1, `${path}.b`, errors),
    a: validateNumberRange(value.a, 0, 1, `${path}.a`, errors),
  };
}

function validateWindowFlags(value: unknown, path: string, errors: ValidationError[]): ImGuiWindowFlags {
  if (!isRecord(value)) {
    errors.push({ path, message: 'Expected window flags object.' });
    return { ...DEFAULT_WINDOW_FLAGS };
  }
  const out: ImGuiWindowFlags = { ...DEFAULT_WINDOW_FLAGS };
  for (const key of Object.keys(DEFAULT_WINDOW_FLAGS) as Array<keyof ImGuiWindowFlags>) {
    if (key in value) {
      if (typeof value[key] !== 'boolean') {
        errors.push({ path: `${path}.${key}`, message: 'Expected boolean flag.' });
      } else {
        out[key] = value[key];
      }
    }
  }
  return out;
}

function validateWidgetProps(
  type: WidgetType,
  rawProps: unknown,
  path: string,
  errors: ValidationError[],
): ImGuiWidgetProps {
  const defaults = getDefaultWidgetProps(type);
  if (rawProps === undefined) return defaults;
  if (!isRecord(rawProps)) {
    errors.push({ path, message: 'Expected widget props object.' });
    return defaults;
  }

  const out: ImGuiWidgetProps = { ...defaults };

  if ('text' in rawProps && rawProps.text !== undefined) {
    if (typeof rawProps.text === 'string') out.text = rawProps.text;
    else errors.push({ path: `${path}.text`, message: 'Expected string.' });
  }
  if ('color' in rawProps && rawProps.color !== undefined) {
    out.color = validateRgba(rawProps.color, `${path}.color`, errors);
  }
  if ('size' in rawProps && rawProps.size !== undefined) {
    out.size = validateVec2(rawProps.size, -1, 4096, `${path}.size`, errors);
  }
  if ('checked' in rawProps && rawProps.checked !== undefined) {
    if (typeof rawProps.checked === 'boolean') out.checked = rawProps.checked;
    else errors.push({ path: `${path}.checked`, message: 'Expected boolean.' });
  }
  if ('defaultOpen' in rawProps && rawProps.defaultOpen !== undefined) {
    if (typeof rawProps.defaultOpen === 'boolean') out.defaultOpen = rawProps.defaultOpen;
    else errors.push({ path: `${path}.defaultOpen`, message: 'Expected boolean.' });
  }
  if ('radioGroup' in rawProps && rawProps.radioGroup !== undefined) {
    if (typeof rawProps.radioGroup === 'string') out.radioGroup = rawProps.radioGroup;
    else errors.push({ path: `${path}.radioGroup`, message: 'Expected string.' });
  }
  if ('radioValue' in rawProps && rawProps.radioValue !== undefined) {
    out.radioValue = validateNumberRange(rawProps.radioValue, -100000, 100000, `${path}.radioValue`, errors);
  }
  if ('value' in rawProps && rawProps.value !== undefined) {
    out.value = validateNumberRange(rawProps.value, -1e7, 1e7, `${path}.value`, errors);
  }
  if ('min' in rawProps && rawProps.min !== undefined) {
    out.min = validateNumberRange(rawProps.min, -1e7, 1e7, `${path}.min`, errors);
  }
  if ('max' in rawProps && rawProps.max !== undefined) {
    out.max = validateNumberRange(rawProps.max, -1e7, 1e7, `${path}.max`, errors);
  }
  if ('speed' in rawProps && rawProps.speed !== undefined) {
    out.speed = validateNumberRange(rawProps.speed, 0.0001, 1000, `${path}.speed`, errors);
  }
  if ('format' in rawProps && rawProps.format !== undefined) {
    if (typeof rawProps.format === 'string') out.format = rawProps.format;
    else errors.push({ path: `${path}.format`, message: 'Expected string.' });
  }
  if ('inputValue' in rawProps && rawProps.inputValue !== undefined) {
    if (typeof rawProps.inputValue === 'string') out.inputValue = rawProps.inputValue;
    else errors.push({ path: `${path}.inputValue`, message: 'Expected string.' });
  }
  if ('hint' in rawProps && rawProps.hint !== undefined) {
    if (typeof rawProps.hint === 'string') out.hint = rawProps.hint;
    else errors.push({ path: `${path}.hint`, message: 'Expected string.' });
  }
  if ('maxLength' in rawProps && rawProps.maxLength !== undefined) {
    out.maxLength = Math.round(validateNumberRange(rawProps.maxLength, 16, 16384, `${path}.maxLength`, errors));
  }
  if ('items' in rawProps && rawProps.items !== undefined) {
    if (Array.isArray(rawProps.items) && rawProps.items.every((i) => typeof i === 'string')) {
      out.items = [...rawProps.items];
    } else {
      errors.push({ path: `${path}.items`, message: 'Expected array of strings.' });
    }
  }
  if ('selectedIndex' in rawProps && rawProps.selectedIndex !== undefined) {
    out.selectedIndex = Math.round(validateNumberRange(rawProps.selectedIndex, 0, 1000, `${path}.selectedIndex`, errors));
  }
  if ('fraction' in rawProps && rawProps.fraction !== undefined) {
    out.fraction = validateNumberRange(rawProps.fraction, 0, 1, `${path}.fraction`, errors);
  }
  if ('overlay' in rawProps && rawProps.overlay !== undefined) {
    if (typeof rawProps.overlay === 'string') out.overlay = rawProps.overlay;
    else errors.push({ path: `${path}.overlay`, message: 'Expected string.' });
  }
  if ('plotValues' in rawProps && rawProps.plotValues !== undefined) {
    if (Array.isArray(rawProps.plotValues) && rawProps.plotValues.every((n) => isFiniteNumber(n))) {
      out.plotValues = [...rawProps.plotValues];
    } else {
      errors.push({ path: `${path}.plotValues`, message: 'Expected array of finite numbers.' });
    }
  }
  if ('scaleMin' in rawProps && rawProps.scaleMin !== undefined) {
    out.scaleMin = validateNumberRange(rawProps.scaleMin, -1e6, 1e6, `${path}.scaleMin`, errors);
  }
  if ('scaleMax' in rawProps && rawProps.scaleMax !== undefined) {
    out.scaleMax = validateNumberRange(rawProps.scaleMax, -1e6, 1e6, `${path}.scaleMax`, errors);
  }
  if ('border' in rawProps && rawProps.border !== undefined) {
    if (typeof rawProps.border === 'boolean') out.border = rawProps.border;
    else errors.push({ path: `${path}.border`, message: 'Expected boolean.' });
  }
  if ('offsetFromStartX' in rawProps && rawProps.offsetFromStartX !== undefined) {
    out.offsetFromStartX = validateNumberRange(rawProps.offsetFromStartX, 0, 2000, `${path}.offsetFromStartX`, errors);
  }
  if ('spacing' in rawProps && rawProps.spacing !== undefined) {
    out.spacing = validateNumberRange(rawProps.spacing, -1, 500, `${path}.spacing`, errors);
  }
  if ('columns' in rawProps && rawProps.columns !== undefined) {
    if (Array.isArray(rawProps.columns) && rawProps.columns.length > 0 && rawProps.columns.every((c) => typeof c === 'string')) {
      out.columns = [...rawProps.columns];
    } else {
      errors.push({ path: `${path}.columns`, message: 'Expected non-empty array of column names.' });
    }
  }
  if ('tableBorders' in rawProps && rawProps.tableBorders !== undefined) {
    if (typeof rawProps.tableBorders === 'boolean') out.tableBorders = rawProps.tableBorders;
    else errors.push({ path: `${path}.tableBorders`, message: 'Expected boolean.' });
  }
  if ('tableRowBg' in rawProps && rawProps.tableRowBg !== undefined) {
    if (typeof rawProps.tableRowBg === 'boolean') out.tableRowBg = rawProps.tableRowBg;
    else errors.push({ path: `${path}.tableRowBg`, message: 'Expected boolean.' });
  }
  if ('tableResizable' in rawProps && rawProps.tableResizable !== undefined) {
    if (typeof rawProps.tableResizable === 'boolean') out.tableResizable = rawProps.tableResizable;
    else errors.push({ path: `${path}.tableResizable`, message: 'Expected boolean.' });
  }
  if ('shortcut' in rawProps && rawProps.shortcut !== undefined) {
    if (typeof rawProps.shortcut === 'string') out.shortcut = rawProps.shortcut;
    else errors.push({ path: `${path}.shortcut`, message: 'Expected string.' });
  }
  if ('selected' in rawProps && rawProps.selected !== undefined) {
    if (typeof rawProps.selected === 'boolean') out.selected = rawProps.selected;
    else errors.push({ path: `${path}.selected`, message: 'Expected boolean.' });
  }
  if ('enabled' in rawProps && rawProps.enabled !== undefined) {
    if (typeof rawProps.enabled === 'boolean') out.enabled = rawProps.enabled;
    else errors.push({ path: `${path}.enabled`, message: 'Expected boolean.' });
  }
  if ('openByDefault' in rawProps && rawProps.openByDefault !== undefined) {
    if (typeof rawProps.openByDefault === 'boolean') out.openByDefault = rawProps.openByDefault;
    else errors.push({ path: `${path}.openByDefault`, message: 'Expected boolean.' });
  }
  if ('textureId' in rawProps && rawProps.textureId !== undefined) {
    if (typeof rawProps.textureId === 'string') out.textureId = rawProps.textureId;
    else errors.push({ path: `${path}.textureId`, message: 'Expected string.' });
  }
  if ('width' in rawProps && rawProps.width !== undefined) {
    out.width = validateNumberRange(rawProps.width, 1, 4096, `${path}.width`, errors);
  }
  if ('height' in rawProps && rawProps.height !== undefined) {
    out.height = validateNumberRange(rawProps.height, 1, 4096, `${path}.height`, errors);
  }
  if ('uv0' in rawProps && rawProps.uv0 !== undefined) {
    out.uv0 = validateVec2(rawProps.uv0, -10, 10, `${path}.uv0`, errors);
  }
  if ('uv1' in rawProps && rawProps.uv1 !== undefined) {
    out.uv1 = validateVec2(rawProps.uv1, -10, 10, `${path}.uv1`, errors);
  }
  if ('code' in rawProps && rawProps.code !== undefined) {
    if (typeof rawProps.code === 'string') out.code = rawProps.code;
    else errors.push({ path: `${path}.code`, message: 'Expected string.' });
  }
  if ('disabled' in rawProps && rawProps.disabled !== undefined) {
    if (typeof rawProps.disabled === 'boolean') out.disabled = rawProps.disabled;
    else errors.push({ path: `${path}.disabled`, message: 'Expected boolean.' });
  }
  if ('fullWidth' in rawProps && rawProps.fullWidth !== undefined) {
    if (typeof rawProps.fullWidth === 'boolean') out.fullWidth = rawProps.fullWidth;
    else errors.push({ path: `${path}.fullWidth`, message: 'Expected boolean.' });
  }

  return out;
}

function validateStyle(raw: unknown, path: string, errors: ValidationError[]): ImGuiStyleConfig {
  if (!isRecord(raw)) {
    errors.push({ path, message: 'Expected ImGuiStyleConfig object.' });
    return createStylePreset('Dark');
  }
  const presetRaw = raw.preset;
  const preset: ImGuiStylePresetId =
    typeof presetRaw === 'string' && VALID_PRESETS.has(presetRaw)
      ? (presetRaw as ImGuiStylePresetId)
      : 'Dark';
  if (typeof presetRaw !== 'string' || !VALID_PRESETS.has(presetRaw)) {
    errors.push({ path: `${path}.preset`, message: `Unknown style preset "${String(presetRaw)}".` });
  }

  const base = createStylePreset(preset);
  const colors: Record<ImGuiColorSlot, RgbaColor> = { ...base.colors };
  if (isRecord(raw.colors)) {
    for (const slot of IMGUI_COLOR_SLOTS) {
      if (slot in raw.colors) {
        colors[slot] = validateRgba(raw.colors[slot], `${path}.colors.${slot}`, errors);
      }
    }
  } else {
    errors.push({ path: `${path}.colors`, message: 'Expected style colors map.' });
  }

  return {
    preset,
    alpha: validateNumberRange(raw.alpha ?? base.alpha, 0.2, 1.0, `${path}.alpha`, errors),
    disabledAlpha: validateNumberRange(raw.disabledAlpha ?? base.disabledAlpha, 0.1, 1.0, `${path}.disabledAlpha`, errors),
    windowPadding: raw.windowPadding ? validateVec2(raw.windowPadding, 0, 40, `${path}.windowPadding`, errors) : base.windowPadding,
    windowRounding: validateNumberRange(raw.windowRounding ?? base.windowRounding, 0, 24, `${path}.windowRounding`, errors),
    windowBorderSize: validateNumberRange(raw.windowBorderSize ?? base.windowBorderSize, 0, 4, `${path}.windowBorderSize`, errors),
    childRounding: validateNumberRange(raw.childRounding ?? base.childRounding, 0, 24, `${path}.childRounding`, errors),
    childBorderSize: validateNumberRange(raw.childBorderSize ?? base.childBorderSize, 0, 4, `${path}.childBorderSize`, errors),
    popupRounding: validateNumberRange(raw.popupRounding ?? base.popupRounding, 0, 24, `${path}.popupRounding`, errors),
    popupBorderSize: validateNumberRange(raw.popupBorderSize ?? base.popupBorderSize, 0, 4, `${path}.popupBorderSize`, errors),
    framePadding: raw.framePadding ? validateVec2(raw.framePadding, 0, 24, `${path}.framePadding`, errors) : base.framePadding,
    frameRounding: validateNumberRange(raw.frameRounding ?? base.frameRounding, 0, 20, `${path}.frameRounding`, errors),
    frameBorderSize: validateNumberRange(raw.frameBorderSize ?? base.frameBorderSize, 0, 4, `${path}.frameBorderSize`, errors),
    itemSpacing: raw.itemSpacing ? validateVec2(raw.itemSpacing, 0, 32, `${path}.itemSpacing`, errors) : base.itemSpacing,
    itemInnerSpacing: raw.itemInnerSpacing ? validateVec2(raw.itemInnerSpacing, 0, 24, `${path}.itemInnerSpacing`, errors) : base.itemInnerSpacing,
    cellPadding: raw.cellPadding ? validateVec2(raw.cellPadding, 0, 24, `${path}.cellPadding`, errors) : base.cellPadding,
    indentSpacing: validateNumberRange(raw.indentSpacing ?? base.indentSpacing, 0, 60, `${path}.indentSpacing`, errors),
    scrollbarSize: validateNumberRange(raw.scrollbarSize ?? base.scrollbarSize, 4, 32, `${path}.scrollbarSize`, errors),
    scrollbarRounding: validateNumberRange(raw.scrollbarRounding ?? base.scrollbarRounding, 0, 20, `${path}.scrollbarRounding`, errors),
    grabMinSize: validateNumberRange(raw.grabMinSize ?? base.grabMinSize, 4, 40, `${path}.grabMinSize`, errors),
    grabRounding: validateNumberRange(raw.grabRounding ?? base.grabRounding, 0, 20, `${path}.grabRounding`, errors),
    tabRounding: validateNumberRange(raw.tabRounding ?? base.tabRounding, 0, 20, `${path}.tabRounding`, errors),
    tabBorderSize: validateNumberRange(raw.tabBorderSize ?? base.tabBorderSize, 0, 4, `${path}.tabBorderSize`, errors),
    fontSize: validateNumberRange(raw.fontSize ?? base.fontSize, 10, 24, `${path}.fontSize`, errors),
    colors,
  };
}

export function validateProjectState(raw: unknown): ValidationResult {
  const errors: ValidationError[] = [];

  if (!isRecord(raw)) {
    return {
      ok: false,
      errors: [{ path: '$', message: 'Project root must be a JSON object.' }],
    };
  }

  if (raw.schemaVersion !== SCHEMA_VERSION) {
    return {
      ok: false,
      errors: [
        {
          path: 'schemaVersion',
          message: `Unsupported schemaVersion "${String(raw.schemaVersion)}". Expected ${SCHEMA_VERSION}.`,
        },
      ],
    };
  }

  const name = typeof raw.name === 'string' && raw.name.trim().length > 0 ? raw.name.trim() : 'Imported Project';
  if (typeof raw.name !== 'string') {
    errors.push({ path: 'name', message: 'Expected string project name.' });
  }

  if (!Array.isArray(raw.rootWindowIds) || !raw.rootWindowIds.every((id) => typeof id === 'string')) {
    errors.push({ path: 'rootWindowIds', message: 'Expected array of window ID strings.' });
  }

  if (!isRecord(raw.nodes)) {
    return {
      ok: false,
      errors: [...errors, { path: 'nodes', message: 'Expected nodes dictionary object.' }],
    };
  }

  const rootWindowIds: string[] = Array.isArray(raw.rootWindowIds)
    ? raw.rootWindowIds.filter((id): id is string => typeof id === 'string')
    : [];
  const rootIdSet = new Set<string>(rootWindowIds);

  const parsedNodes: Record<string, SceneNode> = {};
  for (const [key, rawNode] of Object.entries(raw.nodes)) {
    const nodePath = `nodes.${key}`;
    if (!isRecord(rawNode)) {
      errors.push({ path: nodePath, message: 'Node must be an object.' });
      continue;
    }
    if (typeof rawNode.id !== 'string' || rawNode.id !== key) {
      errors.push({ path: `${nodePath}.id`, message: 'Node id must match its dictionary key.' });
      continue;
    }
    if (typeof rawNode.type !== 'string' || !VALID_NODE_TYPES.has(rawNode.type)) {
      errors.push({ path: `${nodePath}.type`, message: `Unknown node type "${String(rawNode.type)}".` });
      continue;
    }
    if (typeof rawNode.label !== 'string') {
      errors.push({ path: `${nodePath}.label`, message: 'Node label must be a string.' });
      continue;
    }
    const visible = typeof rawNode.visible === 'boolean' ? rawNode.visible : true;
    const cppVarName = typeof rawNode.cppVarName === 'string' ? rawNode.cppVarName : undefined;
    const children: string[] = Array.isArray(rawNode.children) && rawNode.children.every((c) => typeof c === 'string')
      ? [...rawNode.children]
      : [];
    if (!Array.isArray(rawNode.children)) {
      errors.push({ path: `${nodePath}.children`, message: 'Expected children array of node IDs.' });
    }

    const nodeType = rawNode.type as NodeType;
    if (nodeType === 'Window') {
      const winNode: ImGuiWindowNode = {
        id: rawNode.id,
        type: 'Window',
        label: rawNode.label,
        visible,
        cppVarName,
        pos: validateVec2(rawNode.pos, -4000, 8000, `${nodePath}.pos`, errors),
        size: validateVec2(rawNode.size, 160, 4000, `${nodePath}.size`, errors),
        collapsed: typeof rawNode.collapsed === 'boolean' ? rawNode.collapsed : false,
        flags: validateWindowFlags(rawNode.flags, `${nodePath}.flags`, errors),
        children,
      };
      parsedNodes[key] = winNode;
    } else {
      const isRootPopup = nodeType === 'PopupModal' && rootIdSet.has(rawNode.id);
      const rawParentId = rawNode.parentId;
      let parentId: string;
      if (isRootPopup && (rawParentId === undefined || rawParentId === null || rawParentId === '')) {
        parentId = '';
      } else if (typeof rawParentId === 'string' && rawParentId.length > 0) {
        parentId = rawParentId;
      } else {
        errors.push({ path: `${nodePath}.parentId`, message: 'Widget node must specify a valid parentId.' });
        continue;
      }
      const widgetNode: ImGuiWidgetNode = {
        id: rawNode.id,
        type: nodeType as WidgetType,
        parentId,
        label: rawNode.label,
        visible,
        cppVarName,
        children,
        props: validateWidgetProps(nodeType as WidgetType, rawNode.props, `${nodePath}.props`, errors),
      };
      parsedNodes[key] = widgetNode;
    }
  }

  // Validate rootWindowIds, references, parent-child admissibility, and cycle absence
  const visited = new Set<string>();
  const visiting = new Set<string>();

  function dfs(nodeId: string, expectedParentId: string | null): void {
    if (visiting.has(nodeId)) {
      errors.push({ path: `nodes.${nodeId}`, message: `Cycle detected involving node "${nodeId}".` });
      return;
    }
    if (visited.has(nodeId)) {
      errors.push({ path: `nodes.${nodeId}`, message: `Duplicate reference to node "${nodeId}" in hierarchy.` });
      return;
    }
    const node = parsedNodes[nodeId];
    if (!node) {
      errors.push({ path: `nodes.${nodeId}`, message: `Referenced node "${nodeId}" does not exist.` });
      return;
    }
    if (expectedParentId === null) {
      if (!isRootLevelType(node.type)) {
        errors.push({
          path: `rootWindowIds`,
          message: `Root node "${nodeId}" must have type "Window" or "PopupModal".`,
        });
      } else if (node.type === 'PopupModal' && node.parentId !== '') {
        errors.push({
          path: `nodes.${nodeId}.parentId`,
          message: `Root-level PopupModal "${nodeId}" must have an empty parentId.`,
        });
      }
    }
    if (expectedParentId !== null) {
      const parent = parsedNodes[expectedParentId];
      if (node.type === 'Window') {
        errors.push({ path: `nodes.${nodeId}`, message: 'Window cannot be nested inside another node.' });
      } else if (node.parentId !== expectedParentId) {
        errors.push({
          path: `nodes.${nodeId}.parentId`,
          message: `Parent mismatch: expected "${expectedParentId}", got "${node.parentId}".`,
        });
      }
      if (parent && !canAcceptChild(parent.type, node.type)) {
        errors.push({
          path: `nodes.${nodeId}`,
          message: `Node of type "${node.type}" cannot be placed inside "${parent.type}".`,
        });
      }
    }

    visiting.add(nodeId);
    for (const childId of node.children) {
      dfs(childId, nodeId);
    }
    visiting.delete(nodeId);
    visited.add(nodeId);
  }

  for (const winId of rootWindowIds) {
    dfs(winId, null);
  }

  // Check for orphan cycles or dangling nodes not reachable from roots
  for (const nodeId of Object.keys(parsedNodes)) {
    if (!visited.has(nodeId)) {
      errors.push({
        path: `nodes.${nodeId}`,
        message: `Node "${nodeId}" is unreachable from rootWindowIds (possible orphan or disconnected cycle).`,
      });
    }
  }

  const style = validateStyle(raw.style, 'style', errors);

  const viewport = isRecord(raw.viewport)
    ? {
        mode: raw.viewport.mode === 'interact' ? ('interact' as const) : ('edit' as const),
        snapToGrid: typeof raw.viewport.snapToGrid === 'boolean' ? raw.viewport.snapToGrid : DEFAULT_VIEWPORT.snapToGrid,
        gridSize: isFiniteNumber(raw.viewport.gridSize)
          ? Math.min(64, Math.max(4, Math.round(raw.viewport.gridSize)))
          : DEFAULT_VIEWPORT.gridSize,
        showGrid: typeof raw.viewport.showGrid === 'boolean' ? raw.viewport.showGrid : DEFAULT_VIEWPORT.showGrid,
        zoom: isFiniteNumber(raw.viewport.zoom)
          ? Math.min(2, Math.max(0.5, raw.viewport.zoom))
          : DEFAULT_VIEWPORT.zoom,
        pan: isRecord(raw.viewport.pan) && isFiniteNumber(raw.viewport.pan.x) && isFiniteNumber(raw.viewport.pan.y)
          ? { x: raw.viewport.pan.x, y: raw.viewport.pan.y }
          : { x: 0, y: 0 },
      }
    : { ...DEFAULT_VIEWPORT, pan: { ...DEFAULT_VIEWPORT.pan } };

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const selectedId =
    typeof raw.selectedId === 'string' && raw.selectedId in parsedNodes
      ? raw.selectedId
      : rootWindowIds[0] ?? null;

  return {
    ok: true,
    project: {
      schemaVersion: SCHEMA_VERSION,
      name,
      rootWindowIds,
      nodes: parsedNodes,
      selectedId,
      style,
      viewport,
    },
  };
}

export function parseAndValidateProjectJson(jsonText: string): ValidationResult {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    return validateProjectState(parsed);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid JSON syntax.';
    return {
      ok: false,
      errors: [{ path: '$', message: `JSON parse error: ${message}` }],
    };
  }
}
