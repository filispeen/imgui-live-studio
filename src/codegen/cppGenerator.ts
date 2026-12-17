import type { CodeSourceMap, SourceMapEntry } from '../codeSync/sourceMap';
import { createStylePreset } from '../model/defaults';
import {
  IMGUI_COLOR_SLOTS,
  type ImGuiStyleConfig,
  type ImGuiWidgetNode,
  type ImGuiWindowNode,
  type ProjectState,
  type RgbaColor,
  type SceneNode,
} from '../model/types';
import {
  formatCppLiteral,
  formatFloat,
  sanitizeCppComment,
  sanitizeCppIdentifier,
  WindowLabelDeduplicator,
} from './cppEscape';

export interface CppGeneratorOptions {
  includeHeaders: boolean;
  includeStyle: boolean;
  includeAllStyleFields: boolean;
  includeState: boolean;
  includeRenderFn: boolean;
}

export const DEFAULT_CPP_OPTIONS: CppGeneratorOptions = {
  includeHeaders: true,
  includeStyle: true,
  includeAllStyleFields: false,
  includeState: true,
  includeRenderFn: true,
};

interface StateBinding {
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

function formatImVec4(c: RgbaColor): string {
  return `ImVec4(${formatFloat(c.r)}, ${formatFloat(c.g)}, ${formatFloat(c.b)}, ${formatFloat(c.a)})`;
}

function formatImVec2(x: number, y: number): string {
  return `ImVec2(${formatFloat(x)}, ${formatFloat(y)})`;
}

function collectStateBindings(project: ProjectState): {
  bindings: StateBinding[];
  widgetVarMap: Map<string, string>;
  radioGroupVarMap: Map<string, string>;
} {
  const usedNames = new Set<string>();
  const bindings: StateBinding[] = [];
  const widgetVarMap = new Map<string, string>();
  const radioGroupVarMap = new Map<string, string>();

  const claimName = (preferred: string): string => {
    const base = sanitizeCppIdentifier(preferred, 'field');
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
      const preferred = node.cppVarName || `${node.type.toLowerCase()}_${node.label}`;
      switch (node.type) {
        case 'Checkbox': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `bool ${varName} = ${node.props.checked ? 'true' : 'false'};`,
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
              declaration: `int ${varName} = ${Math.round(node.props.radioValue ?? 0)};`,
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
            declaration: `float ${varName} = ${formatFloat(node.props.value ?? 0)};`,
          });
          break;
        }
        case 'SliderInt': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `int ${varName} = ${Math.round(node.props.value ?? 0)};`,
          });
          break;
        }
        case 'InputText':
        case 'InputTextMultiline': {
          const varName = claimName(preferred);
          const rawValue = node.props.inputValue ?? '';
          const utf8Bytes = new TextEncoder().encode(rawValue).length + 1;
          const maxLen = Math.max(32, Math.round(node.props.maxLength ?? 256), utf8Bytes);
          const initVal = formatCppLiteral(rawValue);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `char ${varName}[${maxLen}] = ${initVal};`,
          });
          break;
        }
        case 'Combo': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `int ${varName} = ${Math.max(0, Math.round(node.props.selectedIndex ?? 0))};`,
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
            declaration: `float ${varName}[4] = { ${formatFloat(c.r)}, ${formatFloat(c.g)}, ${formatFloat(c.b)}, ${formatFloat(c.a)} };`,
          });
          break;
        }
        case 'PlotLines': {
          const varName = claimName(preferred);
          const vals = node.props.plotValues && node.props.plotValues.length > 0
            ? node.props.plotValues
            : [0.2, 0.5, 0.8];
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `std::array<float, ${vals.length}> ${varName} = { ${vals.map(formatFloat).join(', ')} };`,
          });
          break;
        }
        case 'Selectable': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `bool ${varName} = ${node.props.checked ? 'true' : 'false'};`,
          });
          break;
        }
        case 'PopupModal': {
          const varName = claimName(preferred);
          widgetVarMap.set(node.id, varName);
          bindings.push({
            widgetId: node.id,
            varName,
            declaration: `bool ${varName} = ${node.props.openByDefault ? 'true' : 'false'};`,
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
            declaration: `ImTextureID ${varName} = {};${texComment}`,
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

function generateStyleBlock(style: ImGuiStyleConfig, includeAll: boolean): string[] {
  const lines: string[] = [];
  const basePresetCall =
    style.preset === 'Light'
      ? 'ImGui::StyleColorsLight();'
      : style.preset === 'Classic'
      ? 'ImGui::StyleColorsClassic();'
      : 'ImGui::StyleColorsDark();';

  const basePresetName =
    style.preset === 'Light' ? 'Light' : style.preset === 'Classic' ? 'Classic' : 'Dark';
  const baseline = createStylePreset(basePresetName);

  lines.push('inline void ApplyCustomStyle() {');
  lines.push(`    ${basePresetCall}`);
  lines.push('    ImGuiStyle& style = ImGui::GetStyle();');
  lines.push('');

  const fieldLines: string[] = [];
  const emitFloat = (field: string, cur: number, base: number) => {
    if (includeAll || Math.abs(cur - base) > 0.001) {
      fieldLines.push(`    style.${field} = ${formatFloat(cur)};`);
    }
  };
  const emitVec2 = (field: string, cur: { x: number; y: number }, base: { x: number; y: number }) => {
    if (includeAll || Math.abs(cur.x - base.x) > 0.001 || Math.abs(cur.y - base.y) > 0.001) {
      fieldLines.push(`    style.${field} = ${formatImVec2(cur.x, cur.y)};`);
    }
  };

  emitFloat('Alpha', style.alpha, baseline.alpha);
  emitFloat('DisabledAlpha', style.disabledAlpha, baseline.disabledAlpha);
  emitVec2('WindowPadding', style.windowPadding, baseline.windowPadding);
  emitFloat('WindowRounding', style.windowRounding, baseline.windowRounding);
  emitFloat('WindowBorderSize', style.windowBorderSize, baseline.windowBorderSize);
  emitFloat('ChildRounding', style.childRounding, baseline.childRounding);
  emitFloat('ChildBorderSize', style.childBorderSize, baseline.childBorderSize);
  emitFloat('PopupRounding', style.popupRounding, baseline.popupRounding);
  emitFloat('PopupBorderSize', style.popupBorderSize, baseline.popupBorderSize);
  emitVec2('FramePadding', style.framePadding, baseline.framePadding);
  emitFloat('FrameRounding', style.frameRounding, baseline.frameRounding);
  emitFloat('FrameBorderSize', style.frameBorderSize, baseline.frameBorderSize);
  emitVec2('ItemSpacing', style.itemSpacing, baseline.itemSpacing);
  emitVec2('ItemInnerSpacing', style.itemInnerSpacing, baseline.itemInnerSpacing);
  emitVec2('CellPadding', style.cellPadding, baseline.cellPadding);
  emitFloat('IndentSpacing', style.indentSpacing, baseline.indentSpacing);
  emitFloat('ScrollbarSize', style.scrollbarSize, baseline.scrollbarSize);
  emitFloat('ScrollbarRounding', style.scrollbarRounding, baseline.scrollbarRounding);
  emitFloat('GrabMinSize', style.grabMinSize, baseline.grabMinSize);
  emitFloat('GrabRounding', style.grabRounding, baseline.grabRounding);
  emitFloat('TabRounding', style.tabRounding, baseline.tabRounding);
  emitFloat('TabBorderSize', style.tabBorderSize, baseline.tabBorderSize);

  const colorLines: string[] = [];
  for (const slot of IMGUI_COLOR_SLOTS) {
    const cur = style.colors[slot];
    const base = baseline.colors[slot];
    if (includeAll || !colorsEqual(cur, base)) {
      colorLines.push(`    style.Colors[ImGuiCol_${slot}] = ${formatImVec4(cur)};`);
    }
  }

  if (fieldLines.length > 0) {
    lines.push(...fieldLines);
  }
  if (colorLines.length > 0) {
    lines.push('');
    lines.push(...colorLines);
  }
  if (fieldLines.length === 0 && colorLines.length === 0) {
    lines.push('    (void)style;');
  }

  lines.push('}');
  return lines;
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

function emitWindowFlags(win: ImGuiWindowNode, hasMenuBarChild: boolean): string {
  const flags: string[] = [];
  if (win.flags.noTitleBar) flags.push('ImGuiWindowFlags_NoTitleBar');
  if (win.flags.noResize) flags.push('ImGuiWindowFlags_NoResize');
  if (win.flags.noMove) flags.push('ImGuiWindowFlags_NoMove');
  if (win.flags.noCollapse) flags.push('ImGuiWindowFlags_NoCollapse');
  if (win.flags.noBackground) flags.push('ImGuiWindowFlags_NoBackground');
  if (win.flags.menuBar || hasMenuBarChild) flags.push('ImGuiWindowFlags_MenuBar');
  return flags.length > 0 ? flags.join(' | ') : 'ImGuiWindowFlags_None';
}

function emitWidgetNode(
  node: ImGuiWidgetNode,
  nodes: Record<string, SceneNode>,
  dedup: WindowLabelDeduplicator,
  widgetVarMap: Map<string, string>,
  radioGroupVarMap: Map<string, string>,
  depth: number,
  out: string[],
  sourceMap?: CodeSourceMap,
): void {
  if (!node.visible) return;
  const pad = '    '.repeat(depth);
  const startLine = out.length + 1;
  const entry: SourceMapEntry | null = sourceMap
    ? { nodeId: node.id, startLine, endLine: startLine }
    : null;
  if (entry && sourceMap) {
    sourceMap.push(entry);
  }

  const wrapDisabled = Boolean(node.props.disabled);
  if (wrapDisabled) {
    out.push(`${pad}ImGui::BeginDisabled(true);`);
  }

  if (node.props.fullWidth && node.type !== 'Button') {
    out.push(`${pad}ImGui::SetNextItemWidth(-FLT_MIN);`);
  }

  const uniqueLabel = formatCppLiteral(dedup.resolve(node.label, node.id));
  const varName = widgetVarMap.get(node.id);

  switch (node.type) {
    case 'CollapsingHeader': {
      const headerFlags = node.props.defaultOpen !== false ? 'ImGuiTreeNodeFlags_DefaultOpen' : 'ImGuiTreeNodeFlags_None';
      out.push(`${pad}if (ImGui::CollapsingHeader(${uniqueLabel}, ${headerFlags})) {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out, sourceMap);
        }
      }
      out.push(`${pad}}`);
      break;
    }

    case 'TreeNode': {
      const treeFlags = node.props.defaultOpen !== false ? 'ImGuiTreeNodeFlags_DefaultOpen' : 'ImGuiTreeNodeFlags_None';
      out.push(`${pad}if (ImGui::TreeNodeEx(${uniqueLabel}, ${treeFlags})) {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out, sourceMap);
        }
      }
      out.push(`${pad}    ImGui::TreePop();`);
      out.push(`${pad}}`);
      break;
    }

    case 'Child': {
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 120;
      const childFlags = node.props.border !== false ? 'ImGuiChildFlags_Border' : 'ImGuiChildFlags_None';
      const hasMenuBar = hasVisibleMenuBarChild(node.children, nodes);
      const winFlagsArg = hasMenuBar ? ', ImGuiWindowFlags_MenuBar' : '';
      out.push(`${pad}if (ImGui::BeginChild(${uniqueLabel}, ${formatImVec2(w, h)}, ${childFlags}${winFlagsArg})) {`);
      const orderedIds = hasMenuBar
        ? [
            ...node.children.filter((cid) => nodes[cid]?.type === 'MenuBar'),
            ...node.children.filter((cid) => nodes[cid]?.type !== 'MenuBar'),
          ]
        : node.children;
      for (const cid of orderedIds) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out, sourceMap);
        }
      }
      out.push(`${pad}}`);
      out.push(`${pad}ImGui::EndChild();`);
      break;
    }

    case 'Group': {
      out.push(`${pad}ImGui::BeginGroup();`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth, out, sourceMap);
        }
      }
      out.push(`${pad}ImGui::EndGroup();`);
      break;
    }

    case 'TabBar': {
      out.push(`${pad}if (ImGui::BeginTabBar(${uniqueLabel})) {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type === 'TabItem' && child.visible) {
          emitWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out, sourceMap);
        }
      }
      out.push(`${pad}    ImGui::EndTabBar();`);
      out.push(`${pad}}`);
      break;
    }

    case 'TabItem': {
      out.push(`${pad}if (ImGui::BeginTabItem(${uniqueLabel})) {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out, sourceMap);
        }
      }
      out.push(`${pad}    ImGui::EndTabItem();`);
      out.push(`${pad}}`);
      break;
    }

    case 'Table': {
      const cols = node.props.columns && node.props.columns.length > 0 ? node.props.columns : ['Col 1', 'Col 2'];
      const tableFlags: string[] = [];
      if (node.props.tableBorders) tableFlags.push('ImGuiTableFlags_Borders');
      if (node.props.tableRowBg) tableFlags.push('ImGuiTableFlags_RowBg');
      if (node.props.tableResizable) tableFlags.push('ImGuiTableFlags_Resizable');
      const flagExpr = tableFlags.length > 0 ? tableFlags.join(' | ') : 'ImGuiTableFlags_None';

      out.push(`${pad}if (ImGui::BeginTable(${uniqueLabel}, ${cols.length}, ${flagExpr})) {`);
      for (const colName of cols) {
        out.push(`${pad}    ImGui::TableSetupColumn(${formatCppLiteral(colName)});`);
      }
      out.push(`${pad}    ImGui::TableHeadersRow();`);

      const visibleChildren = node.children
        .map((cid) => nodes[cid])
        .filter((c): c is ImGuiWidgetNode => Boolean(c && c.type !== 'Window' && c.visible));

      for (let i = 0; i < visibleChildren.length; i++) {
        const colIdx = i % cols.length;
        if (colIdx === 0) {
          out.push(`${pad}    ImGui::TableNextRow();`);
        }
        out.push(`${pad}    ImGui::TableSetColumnIndex(${colIdx});`);
        emitWidgetNode(visibleChildren[i], nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out, sourceMap);
      }

      out.push(`${pad}    ImGui::EndTable();`);
      out.push(`${pad}}`);
      break;
    }

    case 'Text':
      out.push(`${pad}ImGui::TextUnformatted(${formatCppLiteral(node.props.text ?? node.label)});`);
      break;

    case 'TextColored': {
      const c = node.props.color ?? { r: 0.38, g: 0.78, b: 0.98, a: 1 };
      out.push(`${pad}ImGui::TextColored(${formatImVec4(c)}, "%s", ${formatCppLiteral(node.props.text ?? node.label)});`);
      break;
    }

    case 'TextWrapped':
      out.push(`${pad}ImGui::TextWrapped("%s", ${formatCppLiteral(node.props.text ?? node.label)});`);
      break;

    case 'BulletText':
      out.push(`${pad}ImGui::BulletText("%s", ${formatCppLiteral(node.props.text ?? node.label)});`);
      break;

    case 'Button': {
      const w = node.props.fullWidth ? -1 : (node.props.size?.x ?? 0);
      const h = node.props.size?.y ?? 0;
      const sizeArg = w !== 0 || h !== 0 ? `, ${formatImVec2(w, h)}` : '';
      out.push(`${pad}if (ImGui::Button(${uniqueLabel}${sizeArg})) {`);
      out.push(`${pad}    // Handle button action`);
      out.push(`${pad}}`);
      break;
    }

    case 'Checkbox':
      out.push(`${pad}ImGui::Checkbox(${uniqueLabel}, &state.${varName ?? 'checked'});`);
      break;

    case 'RadioButton': {
      const groupKey = node.props.radioGroup || 'radio_group';
      const radioVar = radioGroupVarMap.get(groupKey) ?? 'radio_group';
      const val = Math.round(node.props.radioValue ?? 0);
      out.push(`${pad}ImGui::RadioButton(${uniqueLabel}, &state.${radioVar}, ${val});`);
      break;
    }

    case 'SliderFloat': {
      const min = formatFloat(node.props.min ?? 0);
      const max = formatFloat(node.props.max ?? 1);
      const fmt = formatCppLiteral(node.props.format ?? '%.2f');
      out.push(`${pad}ImGui::SliderFloat(${uniqueLabel}, &state.${varName ?? 'val'}, ${min}, ${max}, ${fmt});`);
      break;
    }

    case 'SliderInt': {
      const min = Math.round(node.props.min ?? 0);
      const max = Math.round(node.props.max ?? 100);
      const fmt = formatCppLiteral(node.props.format ?? '%d');
      out.push(`${pad}ImGui::SliderInt(${uniqueLabel}, &state.${varName ?? 'val'}, ${min}, ${max}, ${fmt});`);
      break;
    }

    case 'DragFloat': {
      const speed = formatFloat(node.props.speed ?? 0.05);
      const min = formatFloat(node.props.min ?? -100);
      const max = formatFloat(node.props.max ?? 100);
      const fmt = formatCppLiteral(node.props.format ?? '%.2f');
      out.push(`${pad}ImGui::DragFloat(${uniqueLabel}, &state.${varName ?? 'val'}, ${speed}, ${min}, ${max}, ${fmt});`);
      break;
    }

    case 'InputText': {
      const field = varName ?? 'text_buf';
      if (node.props.hint && node.props.hint.length > 0) {
        out.push(
          `${pad}ImGui::InputTextWithHint(${uniqueLabel}, ${formatCppLiteral(node.props.hint)}, state.${field}, sizeof(state.${field}));`,
        );
      } else {
        out.push(`${pad}ImGui::InputText(${uniqueLabel}, state.${field}, sizeof(state.${field}));`);
      }
      break;
    }

    case 'InputTextMultiline': {
      const field = varName ?? 'multiline_buf';
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 72;
      out.push(
        `${pad}ImGui::InputTextMultiline(${uniqueLabel}, state.${field}, sizeof(state.${field}), ${formatImVec2(w, h)});`,
      );
      break;
    }

    case 'Combo': {
      const field = varName ?? 'combo_idx';
      const items = node.props.items && node.props.items.length > 0 ? node.props.items : ['Item 0'];
      const arrName = `${field}_items`;
      out.push(`${pad}static const char* ${arrName}[] = { ${items.map(formatCppLiteral).join(', ')} };`);
      out.push(`${pad}ImGui::Combo(${uniqueLabel}, &state.${field}, ${arrName}, IM_ARRAYSIZE(${arrName}));`);
      break;
    }

    case 'ColorEdit4':
      out.push(`${pad}ImGui::ColorEdit4(${uniqueLabel}, state.${varName ?? 'color'});`);
      break;

    case 'ProgressBar': {
      const frac = formatFloat(node.props.fraction ?? 0.5);
      const w = node.props.size?.x ?? -1;
      const h = node.props.size?.y ?? 0;
      const overlay = node.props.overlay ? `, ${formatCppLiteral(node.props.overlay)}` : '';
      out.push(`${pad}ImGui::ProgressBar(${frac}, ${formatImVec2(w, h)}${overlay});`);
      break;
    }

    case 'PlotLines': {
      const field = varName ?? 'plot_vals';
      const overlay = node.props.overlay ? formatCppLiteral(node.props.overlay) : 'nullptr';
      const min = formatFloat(node.props.scaleMin ?? 0);
      const max = formatFloat(node.props.scaleMax ?? 1);
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 56;
      out.push(
        `${pad}ImGui::PlotLines(${uniqueLabel}, state.${field}.data(), static_cast<int>(state.${field}.size()), 0, ${overlay}, ${min}, ${max}, ${formatImVec2(w, h)});`,
      );
      break;
    }

    case 'Selectable':
      out.push(`${pad}ImGui::Selectable(${uniqueLabel}, &state.${varName ?? 'selected'});`);
      break;

    case 'MenuBar': {
      out.push(`${pad}if (ImGui::BeginMenuBar()) {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out, sourceMap);
        }
      }
      out.push(`${pad}    ImGui::EndMenuBar();`);
      out.push(`${pad}}`);
      break;
    }

    case 'Menu': {
      out.push(`${pad}if (ImGui::BeginMenu(${uniqueLabel})) {`);
      for (const cid of node.children) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out, sourceMap);
        }
      }
      out.push(`${pad}    ImGui::EndMenu();`);
      out.push(`${pad}}`);
      break;
    }

    case 'MenuItem': {
      const hasShortcut = Boolean(node.props.shortcut && node.props.shortcut.length > 0);
      const isSelected = Boolean(node.props.selected);
      const isEnabled = node.props.enabled !== false;
      if (!hasShortcut && !isSelected && isEnabled) {
        out.push(`${pad}ImGui::MenuItem(${uniqueLabel});`);
      } else {
        const shortcutArg = hasShortcut ? formatCppLiteral(node.props.shortcut!) : 'nullptr';
        out.push(
          `${pad}ImGui::MenuItem(${uniqueLabel}, ${shortcutArg}, ${isSelected ? 'true' : 'false'}, ${isEnabled ? 'true' : 'false'});`,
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
        modalFlags.push('ImGuiWindowFlags_AlwaysAutoResize');
      }
      if (hasMenuBar) {
        modalFlags.push('ImGuiWindowFlags_MenuBar');
      }
      const modalFlagExpr = modalFlags.length > 0 ? modalFlags.join(' | ') : 'ImGuiWindowFlags_None';

      out.push(`${pad}if (state.${openVar} && !ImGui::IsPopupOpen(${uniqueLabel})) {`);
      out.push(`${pad}    ImGui::OpenPopup(${uniqueLabel});`);
      out.push(`${pad}}`);
      if (w > 0 || h > 0) {
        out.push(`${pad}ImGui::SetNextWindowSize(${formatImVec2(w, h)}, ImGuiCond_FirstUseEver);`);
      }
      out.push(`${pad}if (ImGui::BeginPopupModal(${uniqueLabel}, &state.${openVar}, ${modalFlagExpr})) {`);
      const orderedIds = hasMenuBar
        ? [
            ...node.children.filter((cid) => nodes[cid]?.type === 'MenuBar'),
            ...node.children.filter((cid) => nodes[cid]?.type !== 'MenuBar'),
          ]
        : node.children;
      for (const cid of orderedIds) {
        const child = nodes[cid];
        if (child && child.type !== 'Window') {
          emitWidgetNode(child, nodes, dedup, widgetVarMap, radioGroupVarMap, depth + 1, out, sourceMap);
        }
      }
      out.push(`${pad}    ImGui::EndPopup();`);
      out.push(`${pad}}`);
      break;
    }

    case 'Image': {
      const field = varName ?? 'image_tex';
      const w = Math.max(1, node.props.width ?? 160);
      const h = Math.max(1, node.props.height ?? 96);
      const uv0 = node.props.uv0 ?? { x: 0, y: 0 };
      const uv1 = node.props.uv1 ?? { x: 1, y: 1 };
      out.push(
        `${pad}ImGui::Image(state.${field}, ${formatImVec2(w, h)}, ${formatImVec2(uv0.x, uv0.y)}, ${formatImVec2(uv1.x, uv1.y)});`,
      );
      break;
    }

    case 'CustomCode': {
      const safeLabel = sanitizeCppComment(node.label);
      out.push(safeLabel.length > 0 ? `${pad}// CustomCode: ${safeLabel}` : `${pad}// CustomCode`);
      const rawCode = node.props.code ?? '';
      for (const rawLine of rawCode.split(/\r?\n/)) {
        if (rawLine.trim().length === 0) {
          out.push('');
        } else {
          out.push(`${pad}${rawLine}`);
        }
      }
      break;
    }

    case 'SameLine': {
      const offset = node.props.offsetFromStartX ?? 0;
      const spacing = node.props.spacing ?? -1;
      if (offset === 0 && spacing < 0) {
        out.push(`${pad}ImGui::SameLine();`);
      } else {
        out.push(`${pad}ImGui::SameLine(${formatFloat(offset)}, ${formatFloat(spacing)});`);
      }
      break;
    }

    case 'Separator':
      out.push(`${pad}ImGui::Separator();`);
      break;

    case 'Spacing':
      out.push(`${pad}ImGui::Spacing();`);
      break;

    case 'Dummy': {
      const w = node.props.size?.x ?? 0;
      const h = node.props.size?.y ?? 8;
      out.push(`${pad}ImGui::Dummy(${formatImVec2(w, h)});`);
      break;
    }
  }

  if (wrapDisabled) {
    out.push(`${pad}ImGui::EndDisabled();`);
  }

  if (entry) {
    entry.endLine = Math.max(startLine, out.length);
  }
}

export interface CppCodeWithSourceMap {
  code: string;
  sourceMap: CodeSourceMap;
}

export function generateCppCodeWithSourceMap(
  project: ProjectState,
  options: CppGeneratorOptions = DEFAULT_CPP_OPTIONS,
): CppCodeWithSourceMap {
  const lines: string[] = [];
  const sourceMap: CodeSourceMap = [];
  const { bindings, widgetVarMap, radioGroupVarMap } = collectStateBindings(project);

  if (options.includeHeaders) {
    const safeProjectTitle = sanitizeCppComment(project.name);
    lines.push('// Generated by ImGui Live Studio (C++17 / Dear ImGui)');
    lines.push(`// Project: ${safeProjectTitle}`);
    lines.push('#include "imgui.h"');
    lines.push('#include <array>');
    lines.push('#include <cfloat>');
    lines.push('');
  }

  if (options.includeState) {
    lines.push('struct AppState {');
    if (bindings.length === 0) {
      lines.push('    // No interactive widget state bindings yet');
    } else {
      for (const b of bindings) {
        lines.push(`    ${b.declaration}`);
      }
    }
    lines.push('};');
    lines.push('');
  }

  if (options.includeStyle) {
    lines.push(...generateStyleBlock(project.style, options.includeAllStyleFields));
    lines.push('');
  }

  if (options.includeRenderFn) {
    lines.push('inline void RenderUI(AppState& state) {');
    if (bindings.length === 0) {
      lines.push('    (void)state;');
    }

    const visibleRoots = project.rootWindowIds
      .map((id) => project.nodes[id])
      .filter((n): n is SceneNode => Boolean(n && (n.type === 'Window' || n.type === 'PopupModal') && n.visible));

    if (visibleRoots.length === 0) {
      lines.push('    // Add a Window node to generate ImGui::Begin/End blocks');
    } else {
      const rootDedup = new WindowLabelDeduplicator();
      visibleRoots.forEach((rootNode, idx) => {
        if (idx > 0) lines.push('');
        if (rootNode.type === 'Window') {
          const winStartLine = lines.length + 1;
          const winEntry: SourceMapEntry = {
            nodeId: rootNode.id,
            startLine: winStartLine,
            endLine: winStartLine,
          };
          sourceMap.push(winEntry);

          const hasMenuBarChild = hasVisibleMenuBarChild(rootNode.children, project.nodes);
          const winLabel = formatCppLiteral(rootDedup.resolve(rootNode.label, rootNode.id));
          const flagExpr = emitWindowFlags(rootNode, hasMenuBarChild);
          lines.push(
            `    ImGui::SetNextWindowPos(${formatImVec2(rootNode.pos.x, rootNode.pos.y)}, ImGuiCond_FirstUseEver);`,
          );
          lines.push(
            `    ImGui::SetNextWindowSize(${formatImVec2(rootNode.size.x, rootNode.size.y)}, ImGuiCond_FirstUseEver);`,
          );
          lines.push(`    if (ImGui::Begin(${winLabel}, nullptr, ${flagExpr})) {`);

          if (rootNode.flags.menuBar && !hasMenuBarChild) {
            lines.push('        if (ImGui::BeginMenuBar()) {');
            lines.push('            if (ImGui::BeginMenu("File")) {');
            lines.push('                ImGui::MenuItem("Save Layout");');
            lines.push('                ImGui::EndMenu();');
            lines.push('            }');
            lines.push('            ImGui::EndMenuBar();');
            lines.push('        }');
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
              emitWidgetNode(
                child,
                project.nodes,
                dedup,
                widgetVarMap,
                radioGroupVarMap,
                2,
                lines,
                sourceMap,
              );
            }
          }

          lines.push('    }');
          lines.push('    ImGui::End();');
          winEntry.endLine = lines.length;
        } else {
          emitWidgetNode(
            rootNode,
            project.nodes,
            rootDedup,
            widgetVarMap,
            radioGroupVarMap,
            1,
            lines,
            sourceMap,
          );
        }
      });
    }

    lines.push('}');
  }

  return {
    code: `${lines.join('\n').trimEnd()}\n`,
    sourceMap,
  };
}

export function generateCppCode(
  project: ProjectState,
  options: CppGeneratorOptions = DEFAULT_CPP_OPTIONS,
): string {
  return generateCppCodeWithSourceMap(project, options).code;
}
