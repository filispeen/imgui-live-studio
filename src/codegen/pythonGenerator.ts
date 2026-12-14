import { createStylePreset } from '../model/defaults';
import {
  IMGUI_COLOR_SLOTS,
  type ImGuiColorSlot,
  type ImGuiStyleConfig,
  type ImGuiWidgetNode,
  type ImGuiWindowNode,
  type ProjectState,
  type RgbaColor,
  type SceneNode,
} from '../model/types';
import {
  sanitizeCppComment,
  WindowLabelDeduplicator,
} from './cppEscape';
import {
  type CppGeneratorOptions,
  DEFAULT_CPP_OPTIONS,
} from './cppGenerator';

const PYTHON_KEYWORDS: ReadonlySet<string> = new Set([
  'False', 'None', 'True', 'and', 'as', 'assert', 'async', 'await', 'break',
  'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for',
  'from', 'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not',
  'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
]);

const PYTHON_COLOR_SLOT_MAP: Record<ImGuiColorSlot, string> = {
  Text: 'text',
  TextDisabled: 'text_disabled',
  WindowBg: 'window_bg',
  ChildBg: 'child_bg',
  PopupBg: 'popup_bg',
  Border: 'border',
  BorderShadow: 'border_shadow',
  FrameBg: 'frame_bg',
  FrameBgHovered: 'frame_bg_hovered',
  FrameBgActive: 'frame_bg_active',
  TitleBg: 'title_bg',
  TitleBgActive: 'title_bg_active',
  TitleBgCollapsed: 'title_bg_collapsed',
  MenuBarBg: 'menu_bar_bg',
  ScrollbarBg: 'scrollbar_bg',
  ScrollbarGrab: 'scrollbar_grab',
  ScrollbarGrabHovered: 'scrollbar_grab_hovered',
  ScrollbarGrabActive: 'scrollbar_grab_active',
  CheckMark: 'check_mark',
  SliderGrab: 'slider_grab',
  SliderGrabActive: 'slider_grab_active',
  Button: 'button',
  ButtonHovered: 'button_hovered',
  ButtonActive: 'button_active',
  Header: 'header',
  HeaderHovered: 'header_hovered',
  HeaderActive: 'header_active',
  Separator: 'separator',
  SeparatorHovered: 'separator_hovered',
  SeparatorActive: 'separator_active',
  ResizeGrip: 'resize_grip',
  ResizeGripHovered: 'resize_grip_hovered',
  ResizeGripActive: 'resize_grip_active',
  Tab: 'tab',
  TabHovered: 'tab_hovered',
  TabActive: 'tab_selected',
  PlotLines: 'plot_lines',
  PlotLinesHovered: 'plot_lines_hovered',
  TextSelectedBg: 'text_selected_bg',
  TableHeaderBg: 'table_header_bg',
  TableBorderStrong: 'table_border_strong',
  TableBorderLight: 'table_border_light',
  TableRowBg: 'table_row_bg',
  TableRowBgAlt: 'table_row_bg_alt',
};

interface PythonStateBinding {
  varName: string;
  declaration: string;
  widgetId: string;
}

function colorsEqual(a: RgbaColor, b: RgbaColor): boolean {
  return (
    Math.abs(a.r - b.r) < 0.001 &&
    Math.abs(a.g - b.g) < 0.001 &&
    Math.abs(a.b - b.b) < 0.001 &&
    Math.abs(a.a - b.a) < 0.001
  );
}

function formatPyFloat(value: number): string {
  if (!Number.isFinite(value)) return '0.0';
  const rounded = Number(value.toFixed(3));
  const str = String(rounded);
  return str.includes('.') ? str : `${str}.0`;
}

function formatPyString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    switch (ch) {
      case '\\':
        out += '\\\\';
        break;
      case '"':
        out += '\\"';
        break;
      case '\n':
        out += '\\n';
        break;
      case '\r':
        out += '\\r';
        break;
      case '\t':
        out += '\\t';
        break;
      case '\0':
        out += '\\x00';
        break;
      default:
        out += ch;
        break;
    }
  }
  return `"${out}"`;
}

function sanitizePyIdentifier(raw: string, fallback = 'field'): string {
  const cleaned = raw
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');

  let candidate = cleaned.length > 0 ? cleaned : fallback;
  if (/^[0-9]/.test(candidate)) {
    candidate = `v_${candidate}`;
  }
  if (PYTHON_KEYWORDS.has(candidate)) {
    candidate = `${candidate}_val`;
  }
  return candidate;
}

function formatPyVec2(x: number, y: number): string {
  return `ImVec2(${formatPyFloat(x)}, ${formatPyFloat(y)})`;
}

function formatPyVec4(c: RgbaColor): string {
  return `ImVec4(${formatPyFloat(c.r)}, ${formatPyFloat(c.g)}, ${formatPyFloat(c.b)}, ${formatPyFloat(c.a)})`;
}

function hasVisibleMenuBarChild(
  children: readonly string[],
  nodes: Record<string, SceneNode>,
): boolean {
  return children.some((cid) => {
    const child = nodes[cid];
    return Boolean(child && child.type === 'MenuBar' && child.visible);
  });
}

function emitPyWindowFlags(win: ImGuiWindowNode, hasMenuBarChild: boolean): string {
  const flags: string[] = [];
  if (win.flags.noTitleBar) flags.push('imgui.WindowFlags_.no_title_bar.value');
  if (win.flags.noResize) flags.push('imgui.WindowFlags_.no_resize.value');
  if (win.flags.noMove) flags.push('imgui.WindowFlags_.no_move.value');
  if (win.flags.noCollapse) flags.push('imgui.WindowFlags_.no_collapse.value');
  if (win.flags.noBackground) flags.push('imgui.WindowFlags_.no_background.value');
  if (win.flags.menuBar || hasMenuBarChild) flags.push('imgui.WindowFlags_.menu_bar.value');
  return flags.length > 0 ? flags.join(' | ') : 'imgui.WindowFlags_.none.value';
}

function collectPythonStateBindings(project: ProjectState): {
  bindings: PythonStateBinding[];
  widgetVarMap: Map<string, string>;
  radioGroupVarMap: Map<string, string>;
} {
  const usedNames = new Set<string>();
  const bindings: PythonStateBinding[] = [];
  const widgetVarMap = new Map<string, string>();
  const radioGroupVarMap = new Map<string, string>();

  const claimName = (preferred: string): string => {
    const base = sanitizePyIdentifier(preferred, 'field');
    if (!usedNames.has(base)) {
      usedNames.add(base);
      return base;
    }
    let idx = 2;
    while (usedNames.has(`${base}_${idx}`)) idx++;
    const unique = `${base}_${idx}`;
    usedNames.add(unique);
    return unique;
  };

  const visit = (nodeId: string): void => {
    const node = project.nodes[nodeId];
    if (!node || !node.visible) return;

    if (node.type !== 'Window') {
      const preferred = node.cppVarName || `${node.type}_${node.label}`;
      switch (node.type) {
        case 'Checkbox': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `${varName}: bool = ${node.props.checked ? 'True' : 'False'}`,
          });
          break;
        }
        case 'RadioButton': {
          const groupKey = node.props.radioGroup || 'radio_group';
          if (!radioGroupVarMap.has(groupKey)) {
            const varName = claimName(`radio_${groupKey}`);
            radioGroupVarMap.set(groupKey, varName);
            bindings.push({
              widgetId: node.id,
              varName,
              declaration: `${varName}: int = ${Math.round(node.props.radioValue ?? 0)}`,
            });
          }
          break;
        }
        case 'SliderFloat':
        case 'DragFloat': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `${varName}: float = ${formatPyFloat(node.props.value ?? 0)}`,
          });
          break;
        }
        case 'SliderInt': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `${varName}: int = ${Math.round(node.props.value ?? 0)}`,
          });
          break;
        }
        case 'InputText':
        case 'InputTextMultiline': {
          const varName = claimName(preferred);
          const rawValue = node.props.inputValue ?? '';
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `${varName}: str = ${formatPyString(rawValue)}`,
          });
          break;
        }
        case 'Combo': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `${varName}: int = ${Math.max(0, Math.round(node.props.selectedIndex ?? 0))}`,
          });
          break;
        }
        case 'ColorEdit4': {
          const varName = claimName(preferred);
          const c = node.props.color ?? { r: 0.26, g: 0.59, b: 0.98, a: 1 };
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `${varName}: list[float] = field(default_factory=lambda: [${formatPyFloat(c.r)}, ${formatPyFloat(c.g)}, ${formatPyFloat(c.b)}, ${formatPyFloat(c.a)}])`,
          });
          break;
        }
        case 'PlotLines': {
          const varName = claimName(preferred);
          const vals =
            node.props.plotValues && node.props.plotValues.length > 0
              ? node.props.plotValues
              : [0.2, 0.5, 0.8];
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `${varName}: list[float] = field(default_factory=lambda: [${vals.map(formatPyFloat).join(', ')}])`,
          });
          break;
        }
        case 'Selectable': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `${varName}: bool = ${node.props.checked ? 'True' : 'False'}`,
          });
          break;
        }
        case 'PopupModal': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `${varName}: bool = ${node.props.openByDefault ? 'True' : 'False'}`,
          });
          break;
        }
        case 'Image': {
          const texPreferred = node.cppVarName || node.props.textureId || `image_${node.label}`;
          const varName = claimName(texPreferred);
          widgetVarMap.set(node.id, varName);
          const texComment = node.props.textureId
            ? `  # textureId: ${sanitizeCppComment(node.props.textureId)}`
            : '';
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `${varName}: int = 0${texComment}`,
          });
          break;
        }
        default:
          break;
      }
    }

    for (const childId of node.children) {
      visit(childId);
    }
  };

  for (const winId of project.rootWindowIds) {
    visit(winId);
  }

  return { bindings, widgetVarMap, radioGroupVarMap };
}

function generatePythonStyleBlock(style: ImGuiStyleConfig, includeAll: boolean): string[] {
  const lines: string[] = [];
  const basePresetCall =
    style.preset === 'Light'
      ? 'imgui.style_colors_light()'
      : style.preset === 'Classic'
      ? 'imgui.style_colors_classic()'
      : 'imgui.style_colors_dark()';

  const basePresetName =
    style.preset === 'Light' ? 'Light' : style.preset === 'Classic' ? 'Classic' : 'Dark';
  const baseline = createStylePreset(basePresetName);

  lines.push('def apply_custom_style() -> None:');
  lines.push(`    ${basePresetCall}`);
  lines.push('    style = imgui.get_style()');

  const emitFloat = (field: string, cur: number, base: number) => {
    if (includeAll || Math.abs(cur - base) > 0.001) {
      lines.push(`    style.${field} = ${formatPyFloat(cur)}`);
    }
  };
  const emitVec2 = (
    field: string,
    cur: { x: number; y: number },
    base: { x: number; y: number },
  ) => {
    if (includeAll || Math.abs(cur.x - base.x) > 0.001 || Math.abs(cur.y - base.y) > 0.001) {
      lines.push(`    style.${field} = ${formatPyVec2(cur.x, cur.y)}`);
    }
  };

  emitFloat('alpha', style.alpha, baseline.alpha);
  emitFloat('disabled_alpha', style.disabledAlpha, baseline.disabledAlpha);
  emitVec2('window_padding', style.windowPadding, baseline.windowPadding);
  emitFloat('window_rounding', style.windowRounding, baseline.windowRounding);
  emitFloat('window_border_size', style.windowBorderSize, baseline.windowBorderSize);
  emitFloat('child_rounding', style.childRounding, baseline.childRounding);
  emitFloat('child_border_size', style.childBorderSize, baseline.childBorderSize);
  emitFloat('popup_rounding', style.popupRounding, baseline.popupRounding);
  emitFloat('popup_border_size', style.popupBorderSize, baseline.popupBorderSize);
  emitVec2('frame_padding', style.framePadding, baseline.framePadding);
  emitFloat('frame_rounding', style.frameRounding, baseline.frameRounding);
  emitFloat('frame_border_size', style.frameBorderSize, baseline.frameBorderSize);
  emitVec2('item_spacing', style.itemSpacing, baseline.itemSpacing);
  emitVec2('item_inner_spacing', style.itemInnerSpacing, baseline.itemInnerSpacing);
  emitVec2('cell_padding', style.cellPadding, baseline.cellPadding);
  emitFloat('indent_spacing', style.indentSpacing, baseline.indentSpacing);
  emitFloat('scrollbar_size', style.scrollbarSize, baseline.scrollbarSize);
  emitFloat('scrollbar_rounding', style.scrollbarRounding, baseline.scrollbarRounding);
  emitFloat('grab_min_size', style.grabMinSize, baseline.grabMinSize);
  emitFloat('grab_rounding', style.grabRounding, baseline.grabRounding);
  emitFloat('tab_rounding', style.tabRounding, baseline.tabRounding);
  emitFloat('tab_border_size', style.tabBorderSize, baseline.tabBorderSize);

  for (const slot of IMGUI_COLOR_SLOTS) {
    const cur = style.colors[slot];
    const base = baseline.colors[slot];
    if (includeAll || !colorsEqual(cur, base)) {
      lines.push(
        `    style.set_color_(imgui.Col_.${PYTHON_COLOR_SLOT_MAP[slot]}.value, ${formatPyVec4(cur)})`,
      );
    }
  }

  return lines;
}

function emitPythonWidgetNode(
  node: ImGuiWidgetNode,
  nodes: Record<string, SceneNode>,
  dedup: WindowLabelDeduplicator,
  widgetVarMap: Map<string, string>,
  radioGroupVarMap: Map<string, string>,
  depth: number,
  out: string[],
): void {
  if (!node.visible) return;
  const pad = '    '.repeat(depth);

  const wrapDisabled = Boolean(node.props.disabled);
  if (wrapDisabled) {
    out.push(`${pad}imgui.begin_disabled(True)`);
  }

  if (node.props.fullWidth && node.type !== 'Button') {
    out.push(`${pad}imgui.set_next_item_width(-1.0)`);
  }

  const uniqueLabel = formatPyString(dedup.resolve(node.label, node.id));
  const varName = widgetVarMap.get(node.id);

  switch (node.type) {
    case 'CollapsingHeader': {
      const flags =
        node.props.defaultOpen !== false
          ? 'imgui.TreeNodeFlags_.default_open.value'
          : 'imgui.TreeNodeFlags_.none.value';
      out.push(`${pad}if imgui.collapsing_header(${uniqueLabel}, ${flags}):`);
      const before = out.length;
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitPythonWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out);
        }
      }
      if (out.length === before) {
        out.push(`${pad}    pass`);
      }
      break;
    }

    case 'TreeNode': {
      const flags =
        node.props.defaultOpen !== false
          ? 'imgui.TreeNodeFlags_.default_open.value'
          : 'imgui.TreeNodeFlags_.none.value';
      out.push(`${pad}if imgui.tree_node_ex(${uniqueLabel}, ${flags}):`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitPythonWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out);
        }
      }
      out.push(`${pad}    imgui.tree_pop()`);
      break;
    }

    case 'Child': {
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 120;
      const childFlags =
        node.props.border !== false
          ? 'imgui.ChildFlags_.borders.value'
          : 'imgui.ChildFlags_.none.value';
      const hasMenuBar = hasVisibleMenuBarChild(node.children, nodes);
      const winFlags = hasMenuBar
        ? 'imgui.WindowFlags_.menu_bar.value'
        : 'imgui.WindowFlags_.none.value';
      out.push(
        `${pad}if imgui.begin_child(${uniqueLabel}, ${formatPyVec2(w, h)}, ${childFlags}, ${winFlags}):`,
      );
      const before = out.length;
      const orderedIds = hasMenuBar
        ? [
            ...node.children.filter((cid) => nodes[cid]?.type === 'MenuBar'),
            ...node.children.filter((cid) => nodes[cid]?.type !== 'MenuBar'),
          ]
        : node.children;
      for (const cid of orderedIds) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitPythonWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out);
        }
      }
      if (out.length === before) {
        out.push(`${pad}    pass`);
      }
      out.push(`${pad}imgui.end_child()`);
      break;
    }

    case 'Group': {
      out.push(`${pad}imgui.begin_group()`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitPythonWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth, out);
        }
      }
      out.push(`${pad}imgui.end_group()`);
      break;
    }

    case 'TabBar': {
      out.push(`${pad}if imgui.begin_tab_bar(${uniqueLabel}):`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type === 'TabItem' && child.visible) {
          emitPythonWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out);
        }
      }
      out.push(`${pad}    imgui.end_tab_bar()`);
      break;
    }

    case 'TabItem': {
      out.push(`${pad}if imgui.begin_tab_item(${uniqueLabel})[0]:`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitPythonWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out);
        }
      }
      out.push(`${pad}    imgui.end_tab_item()`);
      break;
    }

    case 'Table': {
      const cols =
        node.props.columns && node.props.columns.length > 0 ? node.props.columns : ['Col 1', 'Col 2'];
      const tableFlags: string[] = [];
      if (node.props.tableBorders) tableFlags.push('imgui.TableFlags_.borders.value');
      if (node.props.tableRowBg) tableFlags.push('imgui.TableFlags_.row_bg.value');
      if (node.props.tableResizable) tableFlags.push('imgui.TableFlags_.resizable.value');
      const flagExpr = tableFlags.length > 0 ? tableFlags.join(' | ') : 'imgui.TableFlags_.none.value';

      out.push(`${pad}if imgui.begin_table(${uniqueLabel}, ${cols.length}, ${flagExpr}):`);
      for (const colName of cols) {
        out.push(`${pad}    imgui.table_setup_column(${formatPyString(colName)})`);
      }
      out.push(`${pad}    imgui.table_headers_row()`);

      const visibleChildren = node.children
        .map((cid) => nodes[cid])
        .filter((c): c is ImGuiWidgetNode => Boolean(c && c.type !== 'Window' && c.visible));

      for (let i = 0; i < visibleChildren.length; i++) {
        const colIdx = i % cols.length;
        if (colIdx === 0) {
          out.push(`${pad}    imgui.table_next_row()`);
        }
        out.push(`${pad}    imgui.table_set_column_index(${colIdx})`);
        emitPythonWidgetNode(
          visibleChildren[i],
          nodes,
          dedup,
          widgetVarMap,
          radioGroupVarMap,
          depth + 1,
          out,
        );
      }

      out.push(`${pad}    imgui.end_table()`);
      break;
    }

    case 'Text':
      out.push(`${pad}imgui.text_unformatted(${formatPyString(node.props.text ?? node.label)})`);
      break;

    case 'TextColored': {
      const c = node.props.color ?? { r: 0.38, g: 0.78, b: 0.98, a: 1 };
      out.push(
        `${pad}imgui.text_colored(${formatPyVec4(c)}, ${formatPyString(node.props.text ?? node.label)})`,
      );
      break;
    }

    case 'TextWrapped':
      out.push(`${pad}imgui.text_wrapped(${formatPyString(node.props.text ?? node.label)})`);
      break;

    case 'BulletText':
      out.push(`${pad}imgui.bullet_text(${formatPyString(node.props.text ?? node.label)})`);
      break;

    case 'Button': {
      const w = node.props.fullWidth ? -1 : (node.props.size?.x ?? 0);
      const h = node.props.size?.y ?? 0;
      const sizeArg = w !== 0 || h !== 0 ? `, ${formatPyVec2(w, h)}` : '';
      out.push(`${pad}if imgui.button(${uniqueLabel}${sizeArg}):`);
      out.push(`${pad}    pass  # Handle button action`);
      break;
    }

    case 'Checkbox': {
      const field = varName ?? 'checked';
      out.push(`${pad}_, state.${field} = imgui.checkbox(${uniqueLabel}, state.${field})`);
      break;
    }

    case 'RadioButton': {
      const groupKey = node.props.radioGroup || 'radio_group';
      const radioVar = radioGroupVarMap.get(groupKey) ?? 'radio_group';
      const val = Math.round(node.props.radioValue ?? 0);
      out.push(`${pad}if imgui.radio_button(${uniqueLabel}, state.${radioVar} == ${val}):`);
      out.push(`${pad}    state.${radioVar} = ${val}`);
      break;
    }

    case 'SliderFloat': {
      const field = varName ?? 'val';
      const min = formatPyFloat(node.props.min ?? 0);
      const max = formatPyFloat(node.props.max ?? 1);
      const fmt = formatPyString(node.props.format ?? '%.2f');
      out.push(
        `${pad}_, state.${field} = imgui.slider_float(${uniqueLabel}, state.${field}, ${min}, ${max}, ${fmt})`,
      );
      break;
    }

    case 'SliderInt': {
      const field = varName ?? 'val';
      const min = Math.round(node.props.min ?? 0);
      const max = Math.round(node.props.max ?? 100);
      const fmt = formatPyString(node.props.format ?? '%d');
      out.push(
        `${pad}_, state.${field} = imgui.slider_int(${uniqueLabel}, state.${field}, ${min}, ${max}, ${fmt})`,
      );
      break;
    }

    case 'DragFloat': {
      const field = varName ?? 'val';
      const speed = formatPyFloat(node.props.speed ?? 0.05);
      const min = formatPyFloat(node.props.min ?? -100);
      const max = formatPyFloat(node.props.max ?? 100);
      const fmt = formatPyString(node.props.format ?? '%.2f');
      out.push(
        `${pad}_, state.${field} = imgui.drag_float(${uniqueLabel}, state.${field}, ${speed}, ${min}, ${max}, ${fmt})`,
      );
      break;
    }

    case 'InputText': {
      const field = varName ?? 'text_buf';
      if (node.props.hint && node.props.hint.length > 0) {
        out.push(
          `${pad}_, state.${field} = imgui.input_text_with_hint(${uniqueLabel}, ${formatPyString(node.props.hint)}, state.${field})`,
        );
      } else {
        out.push(`${pad}_, state.${field} = imgui.input_text(${uniqueLabel}, state.${field})`);
      }
      break;
    }

    case 'InputTextMultiline': {
      const field = varName ?? 'multiline_buf';
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 72;
      out.push(
        `${pad}_, state.${field} = imgui.input_text_multiline(${uniqueLabel}, state.${field}, ${formatPyVec2(w, h)})`,
      );
      break;
    }

    case 'Combo': {
      const field = varName ?? 'combo_idx';
      const items = node.props.items && node.props.items.length > 0 ? node.props.items : ['Item 0'];
      const arrName = `${field}_items`;
      out.push(`${pad}${arrName} = [${items.map(formatPyString).join(', ')}]`);
      out.push(`${pad}_, state.${field} = imgui.combo(${uniqueLabel}, state.${field}, ${arrName})`);
      break;
    }

    case 'ColorEdit4': {
      const field = varName ?? 'color';
      out.push(`${pad}_, state.${field} = imgui.color_edit4(${uniqueLabel}, state.${field})`);
      break;
    }

    case 'ProgressBar': {
      const frac = formatPyFloat(node.props.fraction ?? 0.5);
      const w = node.props.size?.x ?? -1;
      const h = node.props.size?.y ?? 0;
      const overlay = node.props.overlay ? `, ${formatPyString(node.props.overlay)}` : '';
      out.push(`${pad}imgui.progress_bar(${frac}, ${formatPyVec2(w, h)}${overlay})`);
      break;
    }

    case 'PlotLines': {
      const field = varName ?? 'plot_vals';
      const overlay = node.props.overlay ? formatPyString(node.props.overlay) : 'None';
      const min = formatPyFloat(node.props.scaleMin ?? 0);
      const max = formatPyFloat(node.props.scaleMax ?? 1);
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 56;
      out.push(
        `${pad}imgui.plot_lines(${uniqueLabel}, state.${field}, 0, ${overlay}, ${min}, ${max}, ${formatPyVec2(w, h)})`,
      );
      break;
    }

    case 'Selectable': {
      const field = varName ?? 'selected';
      out.push(`${pad}_, state.${field} = imgui.selectable(${uniqueLabel}, state.${field})`);
      break;
    }

    case 'MenuBar': {
      out.push(`${pad}if imgui.begin_menu_bar():`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitPythonWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out);
        }
      }
      out.push(`${pad}    imgui.end_menu_bar()`);
      break;
    }

    case 'Menu': {
      out.push(`${pad}if imgui.begin_menu(${uniqueLabel}):`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitPythonWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out);
        }
      }
      out.push(`${pad}    imgui.end_menu()`);
      break;
    }

    case 'MenuItem': {
      const hasShortcut = Boolean(node.props.shortcut && node.props.shortcut.length > 0);
      const isSelected = Boolean(node.props.selected);
      const isEnabled = node.props.enabled !== false;
      if (!hasShortcut && !isSelected && isEnabled) {
        out.push(`${pad}imgui.menu_item_simple(${uniqueLabel})`);
      } else {
        const shortcutArg = hasShortcut ? formatPyString(node.props.shortcut!) : '""';
        out.push(
          `${pad}imgui.menu_item_simple(${uniqueLabel}, ${shortcutArg}, ${isSelected ? 'True' : 'False'}, ${isEnabled ? 'True' : 'False'})`,
        );
      }
      break;
    }

    case 'PopupModal': {
      const openVar = varName ?? 'popup_open';
      const hasMenuBar = hasVisibleMenuBarChild(node.children, nodes);
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 0;
      const modalFlags: string[] = [];
      if (w <= 0 && h <= 0) {
        modalFlags.push('imgui.WindowFlags_.always_auto_resize.value');
      }
      if (hasMenuBar) {
        modalFlags.push('imgui.WindowFlags_.menu_bar.value');
      }
      const modalFlagExpr =
        modalFlags.length > 0 ? modalFlags.join(' | ') : 'imgui.WindowFlags_.none.value';

      out.push(`${pad}if state.${openVar} and not imgui.is_popup_open(${uniqueLabel}):`);
      out.push(`${pad}    imgui.open_popup(${uniqueLabel})`);
      if (w > 0 || h > 0) {
        out.push(
          `${pad}imgui.set_next_window_size(${formatPyVec2(w, h)}, imgui.Cond_.first_use_ever.value)`,
        );
      }
      out.push(
        `${pad}opened, state.${openVar} = imgui.begin_popup_modal(${uniqueLabel}, state.${openVar}, ${modalFlagExpr})`,
      );
      out.push(`${pad}if opened:`);
      const orderedIds = hasMenuBar
        ? [
            ...node.children.filter((cid) => nodes[cid]?.type === 'MenuBar'),
            ...node.children.filter((cid) => nodes[cid]?.type !== 'MenuBar'),
          ]
        : node.children;
      for (const cid of orderedIds) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitPythonWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out);
        }
      }
      out.push(`${pad}    imgui.end_popup()`);
      break;
    }

    case 'Image': {
      const field = varName ?? 'image_tex';
      const w = Math.max(1, node.props.width ?? 160);
      const h = Math.max(1, node.props.height ?? 96);
      const uv0 = node.props.uv0 ?? { x: 0, y: 0 };
      const uv1 = node.props.uv1 ?? { x: 1, y: 1 };
      out.push(
        `${pad}imgui.image(state.${field}, ${formatPyVec2(w, h)}, ${formatPyVec2(uv0.x, uv0.y)}, ${formatPyVec2(uv1.x, uv1.y)})`,
      );
      break;
    }

    case 'CustomCode': {
      const safeLabel = sanitizeCppComment(node.label);
      out.push(safeLabel.length > 0 ? `${pad}# CustomCode: ${safeLabel}` : `${pad}# CustomCode`);
      const rawCode = node.props.code ?? '';
      let emittedAny = false;
      for (const rawLine of rawCode.split(/\r?\n/)) {
        if (rawLine.trim().length === 0) continue;
        out.push(`${pad}# [C++ CustomCode] ${sanitizeCppComment(rawLine)}`);
        emittedAny = true;
      }
      if (!emittedAny) {
        out.push(`${pad}# (empty custom code block)`);
      }
      break;
    }

    case 'SameLine': {
      const offset = node.props.offsetFromStartX ?? 0;
      const spacing = node.props.spacing ?? -1;
      if (offset === 0 && spacing < 0) {
        out.push(`${pad}imgui.same_line()`);
      } else {
        out.push(`${pad}imgui.same_line(${formatPyFloat(offset)}, ${formatPyFloat(spacing)})`);
      }
      break;
    }

    case 'Separator':
      out.push(`${pad}imgui.separator()`);
      break;

    case 'Spacing':
      out.push(`${pad}imgui.spacing()`);
      break;

    case 'Dummy': {
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 8;
      out.push(`${pad}imgui.dummy(${formatPyVec2(w, h)})`);
      break;
    }
  }

  if (wrapDisabled) {
    out.push(`${pad}imgui.end_disabled()`);
  }
}

export function generatePythonCode(
  project: ProjectState,
  options: CppGeneratorOptions = DEFAULT_CPP_OPTIONS,
): string {
  const lines: string[] = [];
  const { bindings, widgetVarMap, radioGroupVarMap } = collectPythonStateBindings(project);

  if (options.includeHeaders) {
    const safeProjectTitle = sanitizeCppComment(project.name);
    lines.push('# Generated by ImGui Live Studio (Python / imgui-bundle)');
    lines.push(`# Project: ${safeProjectTitle}`);
    lines.push('from dataclasses import dataclass, field');
    lines.push('from imgui_bundle import imgui, ImVec2, ImVec4');
    lines.push('');
    lines.push('');
  }

  if (options.includeState) {
    lines.push('@dataclass');
    lines.push('class AppState:');
    if (bindings.length === 0) {
      lines.push('    pass  # No interactive widget state bindings yet');
    } else {
      for (const b of bindings) {
        lines.push(`    ${b.declaration}`);
      }
    }
    lines.push('');
    lines.push('');
  }

  if (options.includeStyle) {
    lines.push(...generatePythonStyleBlock(project.style, options.includeAllStyleFields));
    lines.push('');
    lines.push('');
  }

  if (options.includeRenderFn) {
    lines.push('def render_ui(state: AppState) -> None:');

    const visibleRoots = project.rootWindowIds
      .map((id) => project.nodes[id])
      .filter((n): n is SceneNode =>
        Boolean(n && (n.type === 'Window' || n.type === 'PopupModal') && n.visible),
      );

    if (visibleRoots.length === 0) {
      lines.push('    pass  # Add a Window node to generate imgui.begin/end blocks');
    } else {
      const rootDedup = new WindowLabelDeduplicator();
      visibleRoots.forEach((rootNode, idx) => {
        if (idx > 0) lines.push('');
        if (rootNode.type === 'Window') {
          const hasMenuBarChild = hasVisibleMenuBarChild(rootNode.children, project.nodes);
          const winLabel = formatPyString(rootDedup.resolve(rootNode.label, rootNode.id));
          const flagExpr = emitPyWindowFlags(rootNode, hasMenuBarChild);
          lines.push(
            `    imgui.set_next_window_pos(${formatPyVec2(rootNode.pos.x, rootNode.pos.y)}, imgui.Cond_.first_use_ever.value)`,
          );
          lines.push(
            `    imgui.set_next_window_size(${formatPyVec2(rootNode.size.x, rootNode.size.y)}, imgui.Cond_.first_use_ever.value)`,
          );
          lines.push(`    expanded, _ = imgui.begin(${winLabel}, None, ${flagExpr})`);
          lines.push('    if expanded:');

          const bodyStart = lines.length;
          if (rootNode.flags.menuBar && !hasMenuBarChild) {
            lines.push('        if imgui.begin_menu_bar():');
            lines.push('            if imgui.begin_menu("File"):');
            lines.push('                imgui.menu_item_simple("Save Layout")');
            lines.push('                imgui.end_menu()');
            lines.push('            imgui.end_menu_bar()');
          }

          const dedup = new WindowLabelDeduplicator();
          const orderedChildIds = hasMenuBarChild
            ? [
                ...rootNode.children.filter((cid) => project.nodes[cid]?.type === 'MenuBar'),
                ...rootNode.children.filter((cid) => project.nodes[cid]?.type !== 'MenuBar'),
              ]
            : rootNode.children;

          for (const childId of orderedChildIds) {
            const child = project.nodes[childId];
            if (child && child.type !== 'Window') {
              emitPythonWidgetNode(child, project.nodes, dedup, widgetVarMap, radioGroupVarMap, 2, lines);
            }
          }

          if (lines.length === bodyStart) {
            lines.push('        pass');
          }
          lines.push('    imgui.end()');
        } else {
          emitPythonWidgetNode(rootNode, project.nodes, rootDedup, widgetVarMap, radioGroupVarMap, 1, lines);
        }
      });
    }
  }

  return `${lines.join('\n').trimEnd()}\n`;
}
