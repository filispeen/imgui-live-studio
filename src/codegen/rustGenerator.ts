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

const RUST_KEYWORDS: ReadonlySet<string> = new Set([
  'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else',
  'enum', 'extern', 'false', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop',
  'match', 'mod', 'move', 'mut', 'pub', 'ref', 'return', 'self', 'Self', 'static',
  'struct', 'super', 'trait', 'true', 'type', 'unsafe', 'use', 'where', 'while',
  'abstract', 'become', 'box', 'do', 'final', 'macro', 'override', 'priv', 'try',
  'typeof', 'unsized', 'virtual', 'yield',
]);

const RUST_STYLE_COLOR_MAP: Record<ImGuiColorSlot, string> = {
  Text: 'Text',
  TextDisabled: 'TextDisabled',
  WindowBg: 'WindowBg',
  ChildBg: 'ChildBg',
  PopupBg: 'PopupBg',
  Border: 'Border',
  BorderShadow: 'BorderShadow',
  FrameBg: 'FrameBg',
  FrameBgHovered: 'FrameBgHovered',
  FrameBgActive: 'FrameBgActive',
  TitleBg: 'TitleBg',
  TitleBgActive: 'TitleBgActive',
  TitleBgCollapsed: 'TitleBgCollapsed',
  MenuBarBg: 'MenuBarBg',
  ScrollbarBg: 'ScrollbarBg',
  ScrollbarGrab: 'ScrollbarGrab',
  ScrollbarGrabHovered: 'ScrollbarGrabHovered',
  ScrollbarGrabActive: 'ScrollbarGrabActive',
  CheckMark: 'CheckMark',
  SliderGrab: 'SliderGrab',
  SliderGrabActive: 'SliderGrabActive',
  Button: 'Button',
  ButtonHovered: 'ButtonHovered',
  ButtonActive: 'ButtonActive',
  Header: 'Header',
  HeaderHovered: 'HeaderHovered',
  HeaderActive: 'HeaderActive',
  Separator: 'Separator',
  SeparatorHovered: 'SeparatorHovered',
  SeparatorActive: 'SeparatorActive',
  ResizeGrip: 'ResizeGrip',
  ResizeGripHovered: 'ResizeGripHovered',
  ResizeGripActive: 'ResizeGripActive',
  Tab: 'Tab',
  TabHovered: 'TabHovered',
  TabActive: 'TabActive',
  PlotLines: 'PlotLines',
  PlotLinesHovered: 'PlotLinesHovered',
  TextSelectedBg: 'TextSelectedBg',
  TableHeaderBg: 'TableHeaderBg',
  TableBorderStrong: 'TableBorderStrong',
  TableBorderLight: 'TableBorderLight',
  TableRowBg: 'TableRowBg',
  TableRowBgAlt: 'TableRowBgAlt',
};

interface RustStateBinding {
  varName: string;
  fieldDecl: string;
  defaultInit: string;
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

function formatRustFloat(value: number): string {
  if (!Number.isFinite(value)) return '0.0';
  const rounded = Number(value.toFixed(3));
  const str = String(rounded);
  return str.includes('.') ? str : `${str}.0`;
}

function formatRustString(raw: string): string {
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
        out += '\\0';
        break;
      default:
        out += ch;
        break;
    }
  }
  return `"${out}"`;
}

function sanitizeRustIdentifier(raw: string, fallback = 'field'): string {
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
  if (RUST_KEYWORDS.has(candidate)) {
    candidate = `${candidate}_val`;
  }
  return candidate;
}

function formatRustVec2(x: number, y: number): string {
  return `[${formatRustFloat(x)}, ${formatRustFloat(y)}]`;
}

function formatRustColor(c: RgbaColor): string {
  return `[${formatRustFloat(c.r)}, ${formatRustFloat(c.g)}, ${formatRustFloat(c.b)}, ${formatRustFloat(c.a)}]`;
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

function collectRustStateBindings(project: ProjectState): {
  bindings: RustStateBinding[];
  widgetVarMap: Map<string, string>;
  radioGroupVarMap: Map<string, string>;
} {
  const usedNames = new Set<string>();
  const bindings: RustStateBinding[] = [];
  const widgetVarMap = new Map<string, string>();
  const radioGroupVarMap = new Map<string, string>();

  const claimName = (preferred: string): string => {
    const base = sanitizeRustIdentifier(preferred, 'field');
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
            fieldDecl: `pub ${varName}: bool,`,
            defaultInit: `${varName}: ${node.props.checked ? 'true' : 'false'},`,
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
              fieldDecl: `pub ${varName}: i32,`,
              defaultInit: `${varName}: ${Math.round(node.props.radioValue ?? 0)},`,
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
            fieldDecl: `pub ${varName}: f32,`,
            defaultInit: `${varName}: ${formatRustFloat(node.props.value ?? 0)},`,
          });
          break;
        }
        case 'SliderInt': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            fieldDecl: `pub ${varName}: i32,`,
            defaultInit: `${varName}: ${Math.round(node.props.value ?? 0)},`,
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
            fieldDecl: `pub ${varName}: String,`,
            defaultInit: `${varName}: String::from(${formatRustString(rawValue)}),`,
          });
          break;
        }
        case 'Combo': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            fieldDecl: `pub ${varName}: usize,`,
            defaultInit: `${varName}: ${Math.max(0, Math.round(node.props.selectedIndex ?? 0))},`,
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
            fieldDecl: `pub ${varName}: [f32; 4],`,
            defaultInit: `${varName}: ${formatRustColor(c)},`,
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
            fieldDecl: `pub ${varName}: Vec<f32>,`,
            defaultInit: `${varName}: vec![${vals.map(formatRustFloat).join(', ')}],`,
          });
          break;
        }
        case 'Selectable': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            fieldDecl: `pub ${varName}: bool,`,
            defaultInit: `${varName}: ${node.props.checked ? 'true' : 'false'},`,
          });
          break;
        }
        case 'PopupModal': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            fieldDecl: `pub ${varName}: bool,`,
            defaultInit: `${varName}: ${node.props.openByDefault ? 'true' : 'false'},`,
          });
          break;
        }
        case 'Image': {
          const texPreferred = node.cppVarName || node.props.textureId || `image_${node.label}`;
          const varName = claimName(texPreferred);
          widgetVarMap.set(node.id, varName);
          const texComment = node.props.textureId
            ? ` // textureId: ${sanitizeCppComment(node.props.textureId)}`
            : '';
          bindings.push({
            widgetId: node.id,
            varName,
            fieldDecl: `pub ${varName}: TextureId,${texComment}`,
            defaultInit: `${varName}: TextureId::new(0),`,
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

function generateRustStyleBlock(style: ImGuiStyleConfig, includeAll: boolean): string[] {
  const lines: string[] = [];
  const basePresetCall =
    style.preset === 'Light'
      ? 'style.use_light_colors();'
      : style.preset === 'Classic'
      ? 'style.use_classic_colors();'
      : 'style.use_dark_colors();';

  const basePresetName =
    style.preset === 'Light' ? 'Light' : style.preset === 'Classic' ? 'Classic' : 'Dark';
  const baseline = createStylePreset(basePresetName);

  lines.push('pub fn apply_custom_style(style: &mut Style) {');
  lines.push(`    ${basePresetCall}`);
  lines.push('');

  const emitFloat = (field: string, cur: number, base: number) => {
    if (includeAll || Math.abs(cur - base) > 0.001) {
      lines.push(`    style.${field} = ${formatRustFloat(cur)};`);
    }
  };
  const emitVec2 = (
    field: string,
    cur: { x: number; y: number },
    base: { x: number; y: number },
  ) => {
    if (includeAll || Math.abs(cur.x - base.x) > 0.001 || Math.abs(cur.y - base.y) > 0.001) {
      lines.push(`    style.${field} = ${formatRustVec2(cur.x, cur.y)};`);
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

  const colorLines: string[] = [];
  for (const slot of IMGUI_COLOR_SLOTS) {
    const cur = style.colors[slot];
    const base = baseline.colors[slot];
    if (includeAll || !colorsEqual(cur, base)) {
      colorLines.push(
        `    style.colors[StyleColor::${RUST_STYLE_COLOR_MAP[slot]} as usize] = ${formatRustColor(cur)};`,
      );
    }
  }

  if (colorLines.length > 0) {
    lines.push('');
    lines.push(...colorLines);
  }

  lines.push('}');
  return lines;
}

function emitRustWidgetNode(
  node: ImGuiWidgetNode,
  nodes: Record<string, SceneNode>,
  dedup: WindowLabelDeduplicator,
  widgetVarMap: Map<string, string>,
  radioGroupVarMap: Map<string, string>,
  depth: number,
  out: string[],
): void {
  if (!node.visible) return;
  const wrapDisabled = Boolean(node.props.disabled);
  const wrapFullWidth = Boolean(node.props.fullWidth && node.type !== 'Button');
  const needsScope = wrapDisabled || wrapFullWidth;

  const outerPad = '    '.repeat(depth);
  const innerDepth = needsScope ? depth + 1 : depth;
  const pad = '    '.repeat(innerDepth);

  if (needsScope) {
    out.push(`${outerPad}{`);
    if (wrapDisabled) {
      out.push(`${pad}let _disabled = ui.begin_disabled(true);`);
    }
    if (wrapFullWidth) {
      out.push(`${pad}let _width = ui.push_item_width(-1.0);`);
    }
  }

  const uniqueLabel = formatRustString(dedup.resolve(node.label, node.id));
  const varName = widgetVarMap.get(node.id);

  switch (node.type) {
    case 'CollapsingHeader': {
      const flags =
        node.props.defaultOpen !== false
          ? 'TreeNodeFlags::DEFAULT_OPEN'
          : 'TreeNodeFlags::empty()';
      out.push(`${pad}if ui.collapsing_header(${uniqueLabel}, ${flags}) {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitRustWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, innerDepth + 1, out);
        }
      }
      out.push(`${pad}}`);
      break;
    }

    case 'TreeNode': {
      const openChain = node.props.defaultOpen !== false ? '.opened(true, Condition::FirstUseEver)' : '';
      out.push(`${pad}ui.tree_node_config(${uniqueLabel})${openChain}.build(|| {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitRustWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, innerDepth + 1, out);
        }
      }
      out.push(`${pad}});`);
      break;
    }

    case 'Child': {
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 120;
      const borderArg = node.props.border !== false ? 'true' : 'false';
      const hasMenuBar = hasVisibleMenuBarChild(node.children, nodes);
      const menuChain = hasMenuBar ? '.flags(WindowFlags::MENU_BAR)' : '';
      out.push(
        `${pad}ui.child_window(${uniqueLabel}).size(${formatRustVec2(w, h)}).border(${borderArg})${menuChain}.build(|| {`,
      );
      const orderedIds = hasMenuBar
        ? [
            ...node.children.filter((cid) => nodes[cid]?.type === 'MenuBar'),
            ...node.children.filter((cid) => nodes[cid]?.type !== 'MenuBar'),
          ]
        : node.children;
      for (const cid of orderedIds) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitRustWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, innerDepth + 1, out);
        }
      }
      out.push(`${pad}});`);
      break;
    }

    case 'Group': {
      out.push(`${pad}let _group = ui.begin_group();`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitRustWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, innerDepth, out);
        }
      }
      out.push(`${pad}_group.end();`);
      break;
    }

    case 'TabBar': {
      out.push(`${pad}if let Some(_tab_bar) = ui.tab_bar(${uniqueLabel}) {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type === 'TabItem' && child.visible) {
          emitRustWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, innerDepth + 1, out);
        }
      }
      out.push(`${pad}}`);
      break;
    }

    case 'TabItem': {
      out.push(`${pad}if let Some(_tab_item) = ui.tab_item(${uniqueLabel}) {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitRustWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, innerDepth + 1, out);
        }
      }
      out.push(`${pad}}`);
      break;
    }

    case 'Table': {
      const cols =
        node.props.columns && node.props.columns.length > 0 ? node.props.columns : ['Col 1', 'Col 2'];
      const tableFlags: string[] = [];
      if (node.props.tableBorders) tableFlags.push('TableFlags::BORDERS');
      if (node.props.tableRowBg) tableFlags.push('TableFlags::ROW_BG');
      if (node.props.tableResizable) tableFlags.push('TableFlags::RESIZABLE');
      const flagExpr = tableFlags.length > 0 ? tableFlags.join(' | ') : 'TableFlags::empty()';

      out.push(
        `${pad}if let Some(_table) = ui.begin_table_with_flags(${uniqueLabel}, ${cols.length}, ${flagExpr}) {`,
      );
      for (const colName of cols) {
        out.push(`${pad}    ui.table_setup_column(${formatRustString(colName)});`);
      }
      out.push(`${pad}    ui.table_headers_row();`);

      const visibleChildren = node.children
        .map((cid) => nodes[cid])
        .filter((c): c is ImGuiWidgetNode => Boolean(c && c.type !== 'Window' && c.visible));

      for (let i = 0; i < visibleChildren.length; i++) {
        const colIdx = i % cols.length;
        if (colIdx === 0) {
          out.push(`${pad}    ui.table_next_row();`);
        }
        out.push(`${pad}    ui.table_set_column_index(${colIdx});`);
        emitRustWidgetNode(
          visibleChildren[i],
          nodes,
          dedup,
          widgetVarMap,
          radioGroupVarMap,
          innerDepth + 1,
          out,
        );
      }

      out.push(`${pad}}`);
      break;
    }

    case 'Text':
      out.push(`${pad}ui.text(${formatRustString(node.props.text ?? node.label)});`);
      break;

    case 'TextColored': {
      const c = node.props.color ?? { r: 0.38, g: 0.78, b: 0.98, a: 1 };
      out.push(
        `${pad}ui.text_colored(${formatRustColor(c)}, ${formatRustString(node.props.text ?? node.label)});`,
      );
      break;
    }

    case 'TextWrapped':
      out.push(`${pad}ui.text_wrapped(${formatRustString(node.props.text ?? node.label)});`);
      break;

    case 'BulletText':
      out.push(`${pad}ui.bullet_text(${formatRustString(node.props.text ?? node.label)});`);
      break;

    case 'Button': {
      const w = node.props.fullWidth ? -1 : (node.props.size?.x ?? 0);
      const h = node.props.size?.y ?? 0;
      if (w !== 0 || h !== 0) {
        out.push(`${pad}if ui.button_with_size(${uniqueLabel}, ${formatRustVec2(w, h)}) {`);
      } else {
        out.push(`${pad}if ui.button(${uniqueLabel}) {`);
      }
      out.push(`${pad}    // Handle button action`);
      out.push(`${pad}}`);
      break;
    }

    case 'Checkbox':
      out.push(`${pad}ui.checkbox(${uniqueLabel}, &mut state.${varName ?? 'checked'});`);
      break;

    case 'RadioButton': {
      const groupKey = node.props.radioGroup || 'radio_group';
      const radioVar = radioGroupVarMap.get(groupKey) ?? 'radio_group';
      const val = Math.round(node.props.radioValue ?? 0);
      out.push(`${pad}ui.radio_button(${uniqueLabel}, &mut state.${radioVar}, ${val});`);
      break;
    }

    case 'SliderFloat': {
      const min = formatRustFloat(node.props.min ?? 0);
      const max = formatRustFloat(node.props.max ?? 1);
      const fmt = node.props.format && node.props.format !== '%.2f'
        ? `.display_format(${formatRustString(node.props.format)})`
        : '';
      out.push(
        `${pad}ui.slider_config(${uniqueLabel}, ${min}, ${max})${fmt}.build(&mut state.${varName ?? 'val'});`,
      );
      break;
    }

    case 'SliderInt': {
      const min = Math.round(node.props.min ?? 0);
      const max = Math.round(node.props.max ?? 100);
      const fmt = node.props.format && node.props.format !== '%d'
        ? `.display_format(${formatRustString(node.props.format)})`
        : '';
      out.push(
        `${pad}ui.slider_config(${uniqueLabel}, ${min}, ${max})${fmt}.build(&mut state.${varName ?? 'val'});`,
      );
      break;
    }

    case 'DragFloat': {
      const speed = formatRustFloat(node.props.speed ?? 0.05);
      const min = formatRustFloat(node.props.min ?? -100);
      const max = formatRustFloat(node.props.max ?? 100);
      out.push(
        `${pad}ui.drag_config(${uniqueLabel}).speed(${speed}).range(${min}, ${max}).build(&mut state.${varName ?? 'val'});`,
      );
      break;
    }

    case 'InputText': {
      const field = varName ?? 'text_buf';
      if (node.props.hint && node.props.hint.length > 0) {
        out.push(
          `${pad}ui.input_text(${uniqueLabel}, &mut state.${field}).hint(${formatRustString(node.props.hint)}).build();`,
        );
      } else {
        out.push(`${pad}ui.input_text(${uniqueLabel}, &mut state.${field}).build();`);
      }
      break;
    }

    case 'InputTextMultiline': {
      const field = varName ?? 'multiline_buf';
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 72;
      out.push(
        `${pad}ui.input_text_multiline(${uniqueLabel}, &mut state.${field}, ${formatRustVec2(w, h)}).build();`,
      );
      break;
    }

    case 'Combo': {
      const field = varName ?? 'combo_idx';
      const items = node.props.items && node.props.items.length > 0 ? node.props.items : ['Item 0'];
      const arrName = `${field}_items`;
      out.push(`${pad}let ${arrName} = [${items.map(formatRustString).join(', ')}];`);
      out.push(`${pad}ui.combo_simple_string(${uniqueLabel}, &mut state.${field}, &${arrName});`);
      break;
    }

    case 'ColorEdit4':
      out.push(`${pad}ui.color_edit4(${uniqueLabel}, &mut state.${varName ?? 'color'});`);
      break;

    case 'ProgressBar': {
      const frac = formatRustFloat(node.props.fraction ?? 0.5);
      const w = node.props.size?.x ?? -1;
      const h = node.props.size?.y ?? 0;
      const overlayChain = node.props.overlay
        ? `.overlay_text(${formatRustString(node.props.overlay)})`
        : '';
      out.push(
        `${pad}ProgressBar::new(${frac}).size(${formatRustVec2(w, h)})${overlayChain}.build(ui);`,
      );
      break;
    }

    case 'PlotLines': {
      const field = varName ?? 'plot_vals';
      const overlayChain = node.props.overlay
        ? `.overlay_text(${formatRustString(node.props.overlay)})`
        : '';
      const min = formatRustFloat(node.props.scaleMin ?? 0);
      const max = formatRustFloat(node.props.scaleMax ?? 1);
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 56;
      out.push(
        `${pad}ui.plot_lines(${uniqueLabel}, &state.${field})${overlayChain}.scale_min(${min}).scale_max(${max}).graph_size(${formatRustVec2(w, h)}).build();`,
      );
      break;
    }

    case 'Selectable':
      out.push(
        `${pad}ui.selectable_config(${uniqueLabel}).selected(state.${varName ?? 'selected'}).build();`,
      );
      break;

    case 'MenuBar': {
      out.push(`${pad}ui.menu_bar(|| {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitRustWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, innerDepth + 1, out);
        }
      }
      out.push(`${pad}});`);
      break;
    }

    case 'Menu': {
      out.push(`${pad}ui.menu(${uniqueLabel}, || {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitRustWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, innerDepth + 1, out);
        }
      }
      out.push(`${pad}});`);
      break;
    }

    case 'MenuItem': {
      const hasShortcut = Boolean(node.props.shortcut && node.props.shortcut.length > 0);
      const isSelected = Boolean(node.props.selected);
      const isEnabled = node.props.enabled !== false;
      if (!hasShortcut && !isSelected && isEnabled) {
        out.push(`${pad}ui.menu_item(${uniqueLabel});`);
      } else {
        let chain = `ui.menu_item_config(${uniqueLabel})`;
        if (hasShortcut) {
          chain += `.shortcut(${formatRustString(node.props.shortcut!)})`;
        }
        if (isSelected) {
          chain += '.selected(true)';
        }
        if (!isEnabled) {
          chain += '.enabled(false)';
        }
        out.push(`${pad}${chain}.build();`);
      }
      break;
    }

    case 'PopupModal': {
      const openVar = varName ?? 'popup_open';
      const hasMenuBar = hasVisibleMenuBarChild(node.children, nodes);
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 0;
      const autoResizeChain = w <= 0 && h <= 0 ? '.always_auto_resize(true)' : '';
      const menuChain = hasMenuBar ? '.menu_bar(true)' : '';

      out.push(`${pad}if state.${openVar} && !ui.is_popup_open(${uniqueLabel}) {`);
      out.push(`${pad}    ui.open_popup(${uniqueLabel});`);
      out.push(`${pad}}`);
      out.push(
        `${pad}ui.modal_popup_config(${uniqueLabel}).opened(&mut state.${openVar})${autoResizeChain}${menuChain}.build(|| {`,
      );
      const orderedIds = hasMenuBar
        ? [
            ...node.children.filter((cid) => nodes[cid]?.type === 'MenuBar'),
            ...node.children.filter((cid) => nodes[cid]?.type !== 'MenuBar'),
          ]
        : node.children;
      for (const cid of orderedIds) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitRustWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, innerDepth + 1, out);
        }
      }
      out.push(`${pad}});`);
      break;
    }

    case 'Image': {
      const field = varName ?? 'image_tex';
      const w = Math.max(1, node.props.width ?? 160);
      const h = Math.max(1, node.props.height ?? 96);
      const uv0 = node.props.uv0 ?? { x: 0, y: 0 };
      const uv1 = node.props.uv1 ?? { x: 1, y: 1 };
      out.push(
        `${pad}Image::new(state.${field}, ${formatRustVec2(w, h)}).uv0(${formatRustVec2(uv0.x, uv0.y)}).uv1(${formatRustVec2(uv1.x, uv1.y)}).build(ui);`,
      );
      break;
    }

    case 'CustomCode': {
      const safeLabel = sanitizeCppComment(node.label);
      out.push(safeLabel.length > 0 ? `${pad}// CustomCode: ${safeLabel}` : `${pad}// CustomCode`);
      const rawCode = node.props.code ?? '';
      for (const rawLine of rawCode.split(/\r?\n/)) {
        const trimmed = rawLine.trim();
        if (trimmed.length === 0) continue;
        out.push(`${pad}// [C++ CustomCode] ${sanitizeCppComment(rawLine)}`);
      }
      break;
    }

    case 'SameLine': {
      const offset = node.props.offsetFromStartX ?? 0;
      const spacing = node.props.spacing ?? -1;
      if (offset === 0 && spacing < 0) {
        out.push(`${pad}ui.same_line();`);
      } else {
        out.push(
          `${pad}ui.same_line_with_spacing(${formatRustFloat(offset)}, ${formatRustFloat(spacing)});`,
        );
      }
      break;
    }

    case 'Separator':
      out.push(`${pad}ui.separator();`);
      break;

    case 'Spacing':
      out.push(`${pad}ui.spacing();`);
      break;

    case 'Dummy': {
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 8;
      out.push(`${pad}ui.dummy(${formatRustVec2(w, h)});`);
      break;
    }
  }

  if (needsScope) {
    out.push(`${outerPad}}`);
  }
}

function buildRustWindowChain(win: ImGuiWindowNode, hasMenuBarChild: boolean): string {
  const parts: string[] = [
    `.position(${formatRustVec2(win.pos.x, win.pos.y)}, Condition::FirstUseEver)`,
    `.size(${formatRustVec2(win.size.x, win.size.y)}, Condition::FirstUseEver)`,
  ];
  if (win.flags.noTitleBar) parts.push('.title_bar(false)');
  if (win.flags.noResize) parts.push('.resizable(false)');
  if (win.flags.noMove) parts.push('.movable(false)');
  if (win.flags.noCollapse) parts.push('.collapsible(false)');
  if (win.flags.noBackground) parts.push('.draw_background(false)');
  if (win.flags.menuBar || hasMenuBarChild) parts.push('.menu_bar(true)');
  return parts.join('');
}

export function generateRustCode(
  project: ProjectState,
  options: CppGeneratorOptions = DEFAULT_CPP_OPTIONS,
): string {
  const lines: string[] = [];
  const { bindings, widgetVarMap, radioGroupVarMap } = collectRustStateBindings(project);

  if (options.includeHeaders) {
    const safeProjectTitle = sanitizeCppComment(project.name);
    lines.push('// Generated by ImGui Live Studio (Rust / imgui-rs)');
    lines.push(`// Project: ${safeProjectTitle}`);
    lines.push('use imgui::*;');
    lines.push('');
  }

  if (options.includeState) {
    lines.push('pub struct AppState {');
    if (bindings.length === 0) {
      lines.push('    // No interactive widget state bindings yet');
    } else {
      for (const b of bindings) {
        lines.push(`    ${b.fieldDecl}`);
      }
    }
    lines.push('}');
    lines.push('');
    lines.push('impl Default for AppState {');
    lines.push('    fn default() -> Self {');
    lines.push('        Self {');
    for (const b of bindings) {
      lines.push(`            ${b.defaultInit}`);
    }
    lines.push('        }');
    lines.push('    }');
    lines.push('}');
    lines.push('');
  }

  if (options.includeStyle) {
    lines.push(...generateRustStyleBlock(project.style, options.includeAllStyleFields));
    lines.push('');
  }

  if (options.includeRenderFn) {
    lines.push('pub fn render_ui(ui: &Ui, state: &mut AppState) {');
    if (bindings.length === 0) {
      lines.push('    let _ = state;');
    }

    const visibleRoots = project.rootWindowIds
      .map((id) => project.nodes[id])
      .filter((n): n is SceneNode =>
        Boolean(n && (n.type === 'Window' || n.type === 'PopupModal') && n.visible),
      );

    if (visibleRoots.length === 0) {
      lines.push('    // Add a Window node to generate ui.window(...) blocks');
    } else {
      const rootDedup = new WindowLabelDeduplicator();
      visibleRoots.forEach((rootNode, idx) => {
        if (idx > 0) lines.push('');
        if (rootNode.type === 'Window') {
          const hasMenuBarChild = hasVisibleMenuBarChild(rootNode.children, project.nodes);
          const winLabel = formatRustString(rootDedup.resolve(rootNode.label, rootNode.id));
          const chain = buildRustWindowChain(rootNode, hasMenuBarChild);
          lines.push(`    ui.window(${winLabel})${chain}.build(|| {`);

          if (rootNode.flags.menuBar && !hasMenuBarChild) {
            lines.push('        ui.menu_bar(|| {');
            lines.push('            ui.menu("File", || {');
            lines.push('                ui.menu_item("Save Layout");');
            lines.push('            });');
            lines.push('        });');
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
              emitRustWidgetNode(child, project.nodes, dedup, widgetVarMap, radioGroupVarMap, 2, lines);
            }
          }

          lines.push('    });');
        } else {
          emitRustWidgetNode(rootNode, project.nodes, rootDedup, widgetVarMap, radioGroupVarMap, 1, lines);
        }
      });
    }

    lines.push('}');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}
