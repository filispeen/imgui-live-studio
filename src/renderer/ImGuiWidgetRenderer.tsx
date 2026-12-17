import React, { useRef } from 'react';
import type {
  CanvasMode,
  ImGuiWidgetNode,
  RgbaColor,
  SceneNode,
} from '../model/types';
import {
  groupChildrenIntoRows,
  hexToRgba,
  rgbaToCss,
  rgbaToHex,
} from './imguiStyleVars';
import type { SelectionClickModifiers } from '../components/LeftSidebar';
import {
  getRuntimeActiveTab,
  getRuntimeBool,
  getRuntimeColor,
  getRuntimeComboIndex,
  getRuntimeMenuOpen,
  getRuntimeNumber,
  getRuntimePopupOpen,
  getRuntimeRadioGroup,
  getRuntimeString,
  type ImGuiRuntimeState,
} from './runtimeState';

function hasSelectedDescendant(
  nodes: Record<string, SceneNode>,
  ancestorId: string,
  selectedId: string | null,
): boolean {
  if (!selectedId || selectedId === ancestorId) return false;
  let cursor: SceneNode | undefined = nodes[selectedId];
  while (cursor && cursor.type !== 'Window' && cursor.parentId !== '') {
    if (cursor.parentId === ancestorId) return true;
    cursor = nodes[cursor.parentId];
  }
  return false;
}

export interface WidgetRendererProps {
  nodeId: string;
  nodes: Record<string, SceneNode>;
  mode: CanvasMode;
  selectedId: string | null;
  selectedIds?: readonly string[];
  codeHighlightedNodeId?: string | null;
  hoveredId?: string | null;
  hoveredParentId?: string | null;
  onHoverNode?: (id: string | null) => void;
  onSelect: (id: string, modifiers?: SelectionClickModifiers) => void;
  runtime: ImGuiRuntimeState;
  onUpdateRuntime: (updater: (prev: ImGuiRuntimeState) => ImGuiRuntimeState) => void;
}

function formatImGuiNumber(value: number, format?: string, isInt = false): string {
  if (isInt) return String(Math.round(value));
  const match = format?.match(/%\.(\d+)f/);
  const decimals = match ? Math.min(6, Math.max(0, parseInt(match[1], 10))) : 2;
  return value.toFixed(decimals);
}

export const ImGuiChildrenRenderer: React.FC<{
  childIds: readonly string[];
  nodes: Record<string, SceneNode>;
  mode: CanvasMode;
  selectedId: string | null;
  selectedIds?: readonly string[];
  codeHighlightedNodeId?: string | null;
  hoveredId?: string | null;
  hoveredParentId?: string | null;
  onHoverNode?: (id: string | null) => void;
  onSelect: (id: string, modifiers?: SelectionClickModifiers) => void;
  runtime: ImGuiRuntimeState;
  onUpdateRuntime: (updater: (prev: ImGuiRuntimeState) => ImGuiRuntimeState) => void;
}> = ({
  childIds,
  nodes,
  mode,
  selectedId,
  selectedIds = [],
  codeHighlightedNodeId = null,
  hoveredId = null,
  hoveredParentId = null,
  onHoverNode,
  onSelect,
  runtime,
  onUpdateRuntime,
}) => {
  const rows = groupChildrenIntoRows(childIds, nodes);

  return (
    <div className="imgui-vstack">
      {rows.map((row, rowIdx) => {
        if (!row.isHorizontal && row.items.length === 1) {
          return (
            <ImGuiWidgetRenderer
              key={row.items[0].nodeId}
              nodeId={row.items[0].nodeId}
              nodes={nodes}
              mode={mode}
              selectedId={selectedId}
              selectedIds={selectedIds}
              codeHighlightedNodeId={codeHighlightedNodeId}
              hoveredId={hoveredId}
              hoveredParentId={hoveredParentId}
              onHoverNode={onHoverNode}
              onSelect={onSelect}
              runtime={runtime}
              onUpdateRuntime={onUpdateRuntime}
            />
          );
        }
        return (
          <div key={`row_${rowIdx}_${row.items[0]?.nodeId ?? rowIdx}`} className="imgui-hstack">
            {row.items.map((item) => (
              <div
                key={item.nodeId}
                className="imgui-hstack-item"
                style={
                  item.spacing !== undefined && item.spacing >= 0
                    ? { marginLeft: `${item.spacing}px` }
                    : undefined
                }
              >
                <ImGuiWidgetRenderer
                  nodeId={item.nodeId}
                  nodes={nodes}
                  mode={mode}
                  selectedId={selectedId}
                  selectedIds={selectedIds}
                  codeHighlightedNodeId={codeHighlightedNodeId}
                  hoveredId={hoveredId}
                  hoveredParentId={hoveredParentId}
                  onHoverNode={onHoverNode}
                  onSelect={onSelect}
                  runtime={runtime}
                  onUpdateRuntime={onUpdateRuntime}
                />
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
};

export const ImGuiWidgetRenderer: React.FC<WidgetRendererProps> = ({
  nodeId,
  nodes,
  mode,
  selectedId,
  selectedIds = [],
  codeHighlightedNodeId = null,
  hoveredId = null,
  hoveredParentId = null,
  onHoverNode,
  onSelect,
  runtime,
  onUpdateRuntime,
}) => {
  const node = nodes[nodeId];
  const dragOriginRef = useRef<{ x: number; startVal: number } | null>(null);

  if (!node || node.type === 'Window' || !node.visible) return null;

  const widget: ImGuiWidgetNode = node;
  const isEdit = mode === 'edit';
  const isPrimarySelected = isEdit && selectedId === widget.id;
  const isMultiSelected = isEdit && !isPrimarySelected && selectedIds.includes(widget.id);
  const isSelected = isPrimarySelected || isMultiSelected;
  const isHovered = isEdit && hoveredId === widget.id;
  const isHoveredParent = isEdit && hoveredParentId === widget.id;
  const isCodeHighlighted = codeHighlightedNodeId === widget.id;
  const isDisabled = Boolean(widget.props.disabled);

  const handleWrapperClick = (e: React.MouseEvent) => {
    if (!isEdit) return;
    e.stopPropagation();
    onSelect(widget.id, {
      ctrlOrMeta: e.ctrlKey || e.metaKey,
      shift: e.shiftKey,
    });
  };

  const handleWrapperMouseOver = (e: React.MouseEvent) => {
    if (!isEdit) return;
    e.stopPropagation();
    onHoverNode?.(widget.id);
  };

  const wrapperClass = [
    'imgui-node-wrap',
    isEdit ? 'imgui-node-editable' : '',
    isPrimarySelected ? 'imgui-node-selected' : '',
    isMultiSelected ? 'imgui-node-multi-selected' : '',
    isHovered ? 'imgui-node-hovered' : '',
    isHoveredParent ? 'imgui-node-parent-hovered' : '',
    isCodeHighlighted ? 'imgui-node-code-hover' : '',
    isDisabled ? 'imgui-node-disabled' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const renderContent = (): React.ReactNode => {
    switch (widget.type) {
      case 'CollapsingHeader': {
        const isOpen = isEdit
          ? widget.props.defaultOpen !== false
          : getRuntimeBool(runtime, widget, widget.props.defaultOpen !== false);
        return (
          <div className="imgui-collapsing-header">
            <button
              type="button"
              className="imgui-header-bar"
              aria-expanded={isOpen}
              onClick={(e) => {
                if (isEdit) return;
                e.stopPropagation();
                onUpdateRuntime((prev) => ({
                  ...prev,
                  booleans: { ...prev.booleans, [widget.id]: !isOpen },
                }));
              }}
            >
              <span className="imgui-caret" aria-hidden="true">
                {isOpen ? '▾' : '▸'}
              </span>
              <span className="imgui-label-text">{widget.label}</span>
            </button>
            {isOpen && (
              <div className="imgui-header-body">
                {widget.children.length > 0 ? (
                  <ImGuiChildrenRenderer
                    childIds={widget.children}
                    nodes={nodes}
                    mode={mode}
                    selectedId={selectedId}
                    selectedIds={selectedIds}
                    codeHighlightedNodeId={codeHighlightedNodeId}
                    hoveredId={hoveredId}
                    hoveredParentId={hoveredParentId}
                    onHoverNode={onHoverNode}
                    onSelect={onSelect}
                    runtime={runtime}
                    onUpdateRuntime={onUpdateRuntime}
                  />
                ) : (
                  isEdit && <div className="imgui-empty-slot">Empty CollapsingHeader</div>
                )}
              </div>
            )}
          </div>
        );
      }

      case 'TreeNode': {
        const isOpen = isEdit
          ? widget.props.defaultOpen !== false
          : getRuntimeBool(runtime, widget, widget.props.defaultOpen !== false);
        return (
          <div className="imgui-tree-node">
            <button
              type="button"
              className="imgui-tree-toggle"
              aria-expanded={isOpen}
              onClick={(e) => {
                if (isEdit) return;
                e.stopPropagation();
                onUpdateRuntime((prev) => ({
                  ...prev,
                  booleans: { ...prev.booleans, [widget.id]: !isOpen },
                }));
              }}
            >
              <span className="imgui-caret" aria-hidden="true">
                {isOpen ? '▾' : '▸'}
              </span>
              <span className="imgui-label-text">{widget.label}</span>
            </button>
            {isOpen && (
              <div className="imgui-tree-indent">
                {widget.children.length > 0 ? (
                  <ImGuiChildrenRenderer
                    childIds={widget.children}
                    nodes={nodes}
                    mode={mode}
                    selectedId={selectedId}
                    selectedIds={selectedIds}
                    codeHighlightedNodeId={codeHighlightedNodeId}
                    hoveredId={hoveredId}
                    hoveredParentId={hoveredParentId}
                    onHoverNode={onHoverNode}
                    onSelect={onSelect}
                    runtime={runtime}
                    onUpdateRuntime={onUpdateRuntime}
                  />
                ) : (
                  isEdit && <div className="imgui-empty-slot">Empty TreeNode</div>
                )}
              </div>
            )}
          </div>
        );
      }

      case 'Child': {
        const w = widget.props.size?.x ?? 0;
        const h = widget.props.size?.y ?? 120;
        const hasBorder = widget.props.border !== false;
        const menuBarIds = widget.children.filter((cid) => {
          const c = nodes[cid];
          return c && c.type === 'MenuBar' && c.visible;
        });
        const bodyChildIds = widget.children.filter((cid) => {
          const c = nodes[cid];
          return !c || c.type !== 'MenuBar';
        });
        return (
          <div
            className={`imgui-child-region ${hasBorder ? 'imgui-child-bordered' : ''} ${
              menuBarIds.length > 0 ? 'imgui-child-with-menubar' : ''
            }`}
            style={{
              width: w > 0 ? `${w}px` : '100%',
              height: h > 0 ? `${h}px` : 'auto',
              minHeight: h > 0 ? `${h}px` : '48px',
            }}
          >
            {menuBarIds.map((mbId) => (
              <ImGuiWidgetRenderer
                key={mbId}
                nodeId={mbId}
                nodes={nodes}
                mode={mode}
                selectedId={selectedId}
                selectedIds={selectedIds}
                codeHighlightedNodeId={codeHighlightedNodeId}
                hoveredId={hoveredId}
                hoveredParentId={hoveredParentId}
                onHoverNode={onHoverNode}
                onSelect={onSelect}
                runtime={runtime}
                onUpdateRuntime={onUpdateRuntime}
              />
            ))}
            <div className={menuBarIds.length > 0 ? 'imgui-child-body-inner' : undefined}>
              {bodyChildIds.length > 0 ? (
                <ImGuiChildrenRenderer
                  childIds={bodyChildIds}
                  nodes={nodes}
                  mode={mode}
                  selectedId={selectedId}
                  selectedIds={selectedIds}
                  codeHighlightedNodeId={codeHighlightedNodeId}
                  hoveredId={hoveredId}
                  hoveredParentId={hoveredParentId}
                  onHoverNode={onHoverNode}
                  onSelect={onSelect}
                  runtime={runtime}
                  onUpdateRuntime={onUpdateRuntime}
                />
              ) : (
                menuBarIds.length === 0 &&
                isEdit && <div className="imgui-empty-slot">Empty Child ({widget.label})</div>
              )}
            </div>
          </div>
        );
      }

      case 'Group': {
        return (
          <div className={`imgui-group ${isEdit ? 'imgui-group-edit' : ''}`}>
            {widget.children.length > 0 ? (
              <ImGuiChildrenRenderer
                childIds={widget.children}
                nodes={nodes}
                mode={mode}
                selectedId={selectedId}
                selectedIds={selectedIds}
                codeHighlightedNodeId={codeHighlightedNodeId}
                hoveredId={hoveredId}
                hoveredParentId={hoveredParentId}
                onHoverNode={onHoverNode}
                onSelect={onSelect}
                runtime={runtime}
                onUpdateRuntime={onUpdateRuntime}
              />
            ) : (
              isEdit && <div className="imgui-empty-slot">Empty Group</div>
            )}
          </div>
        );
      }

      case 'TabBar': {
        const visibleTabs = widget.children.filter((cid) => {
          const c = nodes[cid];
          return c && c.type === 'TabItem' && c.visible;
        });
        const selectedTabInTree = visibleTabs.find((tid) => {
          if (selectedId === tid) return true;
          // Also activate the tab containing the currently selected descendant in Edit Mode
          const tabNode = nodes[tid];
          if (!tabNode || !selectedId) return false;
          let cursor: SceneNode | undefined = nodes[selectedId];
          while (cursor && cursor.type !== 'Window' && cursor.parentId !== '') {
            if (cursor.parentId === tid) return true;
            cursor = nodes[cursor.parentId];
          }
          return false;
        });
        const activeTabId = isEdit
          ? (selectedTabInTree ?? getRuntimeActiveTab(runtime, widget.id, visibleTabs))
          : getRuntimeActiveTab(runtime, widget.id, visibleTabs);

        const activeTabNode = activeTabId ? nodes[activeTabId] : null;
        const isActiveTabHovered = Boolean(isEdit && activeTabNode && hoveredId === activeTabNode.id);
        const isActiveTabParentHovered = Boolean(
          isEdit && activeTabNode && hoveredParentId === activeTabNode.id,
        );

        return (
          <div className="imgui-tabbar">
            <div className="imgui-tabbar-strip" role="tablist" aria-label={widget.label}>
              {visibleTabs.map((tabId) => {
                const tabNode = nodes[tabId];
                if (!tabNode || tabNode.type !== 'TabItem') return null;
                const active = tabId === activeTabId;
                const isTabHovered = isEdit && hoveredId === tabId;
                const isTabParentHovered = isEdit && hoveredParentId === tabId;
                return (
                  <button
                    key={tabId}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-imgui-node-id={tabId}
                    data-hover-role={
                      isTabHovered ? 'target' : isTabParentHovered ? 'parent' : undefined
                    }
                    className={[
                      'imgui-tab-btn',
                      active ? 'imgui-tab-active' : '',
                      isEdit && (selectedId === tabId || selectedIds.includes(tabId))
                        ? 'imgui-tab-selected-outline'
                        : '',
                      isTabHovered ? 'imgui-tab-hovered' : '',
                      isTabParentHovered ? 'imgui-tab-parent-hovered' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onMouseOver={(e) => {
                      if (!isEdit) return;
                      e.stopPropagation();
                      onHoverNode?.(tabId);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateRuntime((prev) => ({
                        ...prev,
                        activeTabs: { ...prev.activeTabs, [widget.id]: tabId },
                      }));
                      if (isEdit) {
                        onSelect(tabId, {
                          ctrlOrMeta: e.ctrlKey || e.metaKey,
                          shift: e.shiftKey,
                        });
                      }
                    }}
                  >
                    {tabNode.label}
                  </button>
                );
              })}
            </div>
            <div
              className={[
                'imgui-tabbar-panel',
                isActiveTabHovered ? 'imgui-node-hovered' : '',
                isActiveTabParentHovered ? 'imgui-node-parent-hovered' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              role="tabpanel"
              data-hover-role={
                isActiveTabHovered ? 'target' : isActiveTabParentHovered ? 'parent' : undefined
              }
              onMouseOver={(e) => {
                if (!isEdit || !activeTabNode) return;
                e.stopPropagation();
                onHoverNode?.(activeTabNode.id);
              }}
            >
              {activeTabNode && activeTabNode.type === 'TabItem' ? (
                activeTabNode.children.length > 0 ? (
                  <ImGuiChildrenRenderer
                    childIds={activeTabNode.children}
                    nodes={nodes}
                    mode={mode}
                    selectedId={selectedId}
                    selectedIds={selectedIds}
                    codeHighlightedNodeId={codeHighlightedNodeId}
                    hoveredId={hoveredId}
                    hoveredParentId={hoveredParentId}
                    onHoverNode={onHoverNode}
                    onSelect={onSelect}
                    runtime={runtime}
                    onUpdateRuntime={onUpdateRuntime}
                  />
                ) : (
                  isEdit && <div className="imgui-empty-slot">Empty TabItem ({activeTabNode.label})</div>
                )
              ) : (
                isEdit && <div className="imgui-empty-slot">No TabItems in TabBar</div>
              )}
            </div>
          </div>
        );
      }

      case 'TabItem': {
        // Rendered inside TabBar directly; fallback only if orphaned
        return (
          <div className="imgui-tab-orphan">
            <span>{widget.label}</span>
          </div>
        );
      }

      case 'Table': {
        const columns = widget.props.columns && widget.props.columns.length > 0
          ? widget.props.columns
          : ['Column A', 'Column B'];
        const colCount = columns.length;
        const visibleChildren = widget.children.filter((cid) => nodes[cid]?.visible);
        const rows: string[][] = [];
        for (let i = 0; i < visibleChildren.length; i += colCount) {
          rows.push(visibleChildren.slice(i, i + colCount));
        }

        return (
          <div
            className={`imgui-table-wrap ${widget.props.tableBorders ? 'imgui-table-bordered' : ''} ${
              widget.props.tableRowBg ? 'imgui-table-row-bg' : ''
            }`}
          >
            <table className="imgui-table">
              <thead>
                <tr>
                  {columns.map((col, idx) => (
                    <th key={`${col}_${idx}`}>{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.length > 0 ? (
                  rows.map((cells, rIdx) => (
                    <tr key={`tr_${rIdx}`}>
                      {columns.map((_, cIdx) => {
                        const cellNodeId = cells[cIdx];
                        return (
                          <td key={`td_${rIdx}_${cIdx}`}>
                            {cellNodeId ? (
                              <ImGuiWidgetRenderer
                                nodeId={cellNodeId}
                                nodes={nodes}
                                mode={mode}
                                selectedId={selectedId}
                                selectedIds={selectedIds}
                                codeHighlightedNodeId={codeHighlightedNodeId}
                                hoveredId={hoveredId}
                                hoveredParentId={hoveredParentId}
                                onHoverNode={onHoverNode}
                                onSelect={onSelect}
                                runtime={runtime}
                                onUpdateRuntime={onUpdateRuntime}
                              />
                            ) : null}
                          </td>
                        );
                      })}
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={colCount} className="imgui-empty-slot">
                      Add child widgets to populate table cells
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        );
      }

      case 'Text':
        return <div className="imgui-text">{widget.props.text ?? widget.label}</div>;

      case 'TextColored':
        return (
          <div
            className="imgui-text"
            style={{ color: rgbaToCss(widget.props.color ?? { r: 0.4, g: 0.8, b: 1, a: 1 }) }}
          >
            {widget.props.text ?? widget.label}
          </div>
        );

      case 'TextWrapped':
        return <div className="imgui-text imgui-text-wrapped">{widget.props.text ?? widget.label}</div>;

      case 'BulletText':
        return (
          <div className="imgui-bullet-text">
            <span className="imgui-bullet-dot" aria-hidden="true">
              •
            </span>
            <span>{widget.props.text ?? widget.label}</span>
          </div>
        );

      case 'Button': {
        const w = widget.props.size?.x ?? 0;
        const h = widget.props.size?.y ?? 0;
        const clicks = runtime.buttonClicks[widget.id] ?? 0;
        return (
          <button
            type="button"
            disabled={isDisabled}
            className={`imgui-button ${widget.props.fullWidth ? 'imgui-full-width' : ''}`}
            style={{
              width: widget.props.fullWidth ? '100%' : w > 0 ? `${w}px` : undefined,
              height: h > 0 ? `${h}px` : undefined,
            }}
            onClick={(e) => {
              if (isEdit) return;
              e.stopPropagation();
              onUpdateRuntime((prev) => ({
                ...prev,
                buttonClicks: {
                  ...prev.buttonClicks,
                  [widget.id]: (prev.buttonClicks[widget.id] ?? 0) + 1,
                },
              }));
            }}
          >
            <span>{widget.label}</span>
            {!isEdit && clicks > 0 && (
              <span className="imgui-btn-click-count" aria-label={`Clicked ${clicks} times`}>
                ({clicks})
              </span>
            )}
          </button>
        );
      }

      case 'Checkbox': {
        const checked = isEdit
          ? Boolean(widget.props.checked)
          : getRuntimeBool(runtime, widget, Boolean(widget.props.checked));
        return (
          <label className="imgui-checkbox-row">
            <input
              type="checkbox"
              className="imgui-sr-input"
              checked={checked}
              disabled={isDisabled || isEdit}
              onChange={() => {
                if (isEdit) return;
                onUpdateRuntime((prev) => ({
                  ...prev,
                  booleans: { ...prev.booleans, [widget.id]: !checked },
                }));
              }}
            />
            <span className="imgui-checkbox-box" aria-hidden="true">
              {checked && (
                <svg viewBox="0 0 12 12" className="imgui-checkmark-svg">
                  <path
                    d="M2.2 6.3 4.8 8.9 9.8 3.2"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              )}
            </span>
            <span className="imgui-label-text">{widget.label}</span>
          </label>
        );
      }

      case 'RadioButton': {
        const group = widget.props.radioGroup ?? 'group';
        const myVal = widget.props.radioValue ?? 0;
        const checked = isEdit
          ? Boolean(widget.props.checked)
          : getRuntimeRadioGroup(runtime, group, widget.props.checked ? myVal : -1) === myVal;
        return (
          <label className="imgui-checkbox-row">
            <input
              type="radio"
              className="imgui-sr-input"
              name={`imgui_radio_${group}`}
              checked={checked}
              disabled={isDisabled || isEdit}
              onChange={() => {
                if (isEdit) return;
                onUpdateRuntime((prev) => ({
                  ...prev,
                  radioGroups: { ...prev.radioGroups, [group]: myVal },
                }));
              }}
            />
            <span className="imgui-radio-circle" aria-hidden="true">
              {checked && <span className="imgui-radio-dot" />}
            </span>
            <span className="imgui-label-text">{widget.label}</span>
          </label>
        );
      }

      case 'SliderFloat':
      case 'SliderInt': {
        const isInt = widget.type === 'SliderInt';
        const min = widget.props.min ?? 0;
        const max = widget.props.max ?? (isInt ? 100 : 1);
        const safeMax = max > min ? max : min + 1;
        const current = isEdit
          ? (widget.props.value ?? min)
          : getRuntimeNumber(runtime, widget, widget.props.value ?? min);
        const clamped = Math.min(safeMax, Math.max(min, current));
        const pct = ((clamped - min) / (safeMax - min)) * 100;

        return (
          <div className="imgui-control-row">
            <div className="imgui-slider-track">
              <div
                className="imgui-slider-grab"
                style={{ left: `calc(${pct}% - var(--imgui-grab-min-size) * ${pct / 100})` }}
              />
              <span className="imgui-slider-value tabular-nums">
                {formatImGuiNumber(clamped, widget.props.format, isInt)}
              </span>
              <input
                type="range"
                aria-label={widget.label}
                className="imgui-slider-native"
                min={min}
                max={safeMax}
                step={isInt ? 1 : (safeMax - min) / 200}
                value={clamped}
                disabled={isDisabled || isEdit}
                onChange={(e) => {
                  if (isEdit) return;
                  const nextVal = isInt ? Math.round(Number(e.target.value)) : Number(e.target.value);
                  onUpdateRuntime((prev) => ({
                    ...prev,
                    numbers: { ...prev.numbers, [widget.id]: nextVal },
                  }));
                }}
              />
            </div>
            <span className="imgui-inline-label">{widget.label}</span>
          </div>
        );
      }

      case 'DragFloat': {
        const min = widget.props.min ?? -100;
        const max = widget.props.max ?? 100;
        const speed = widget.props.speed ?? 0.05;
        const current = isEdit
          ? (widget.props.value ?? 0)
          : getRuntimeNumber(runtime, widget, widget.props.value ?? 0);

        return (
          <div className="imgui-control-row">
            <div
              className="imgui-drag-box tabular-nums"
              onPointerDown={(e) => {
                if (isEdit || isDisabled) return;
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                dragOriginRef.current = { x: e.clientX, startVal: current };
              }}
              onPointerMove={(e) => {
                if (!dragOriginRef.current || isEdit) return;
                const dx = e.clientX - dragOriginRef.current.x;
                const next = Math.min(max, Math.max(min, dragOriginRef.current.startVal + dx * speed));
                onUpdateRuntime((prev) => ({
                  ...prev,
                  numbers: { ...prev.numbers, [widget.id]: next },
                }));
              }}
              onPointerUp={(e) => {
                if (dragOriginRef.current) {
                  dragOriginRef.current = null;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }
              }}
              title={isEdit ? widget.label : 'Drag horizontally to scrub value'}
            >
              {formatImGuiNumber(current, widget.props.format, false)}
            </div>
            <span className="imgui-inline-label">{widget.label}</span>
          </div>
        );
      }

      case 'InputText': {
        const val = isEdit
          ? (widget.props.inputValue ?? '')
          : getRuntimeString(runtime, widget, widget.props.inputValue ?? '');
        return (
          <div className="imgui-control-row">
            <input
              type="text"
              aria-label={widget.label}
              className="imgui-text-input"
              value={val}
              placeholder={widget.props.hint ?? ''}
              readOnly={isEdit}
              disabled={isDisabled}
              maxLength={widget.props.maxLength ?? 256}
              onClick={(e) => {
                if (!isEdit) e.stopPropagation();
              }}
              onChange={(e) => {
                if (isEdit) return;
                const nextVal = e.target.value;
                onUpdateRuntime((prev) => ({
                  ...prev,
                  strings: { ...prev.strings, [widget.id]: nextVal },
                }));
              }}
            />
            <span className="imgui-inline-label">{widget.label}</span>
          </div>
        );
      }

      case 'InputTextMultiline': {
        const val = isEdit
          ? (widget.props.inputValue ?? '')
          : getRuntimeString(runtime, widget, widget.props.inputValue ?? '');
        const h = widget.props.size?.y ?? 72;
        return (
          <div className="imgui-control-row imgui-control-row-top">
            <textarea
              aria-label={widget.label}
              className="imgui-text-input imgui-textarea"
              style={{ height: h > 0 ? `${h}px` : '72px' }}
              value={val}
              readOnly={isEdit}
              disabled={isDisabled}
              onClick={(e) => {
                if (!isEdit) e.stopPropagation();
              }}
              onChange={(e) => {
                if (isEdit) return;
                const nextVal = e.target.value;
                onUpdateRuntime((prev) => ({
                  ...prev,
                  strings: { ...prev.strings, [widget.id]: nextVal },
                }));
              }}
            />
            <span className="imgui-inline-label">{widget.label}</span>
          </div>
        );
      }

      case 'Combo': {
        const items = widget.props.items && widget.props.items.length > 0 ? widget.props.items : ['Item 0'];
        const rawIdx = isEdit
          ? (widget.props.selectedIndex ?? 0)
          : getRuntimeComboIndex(runtime, widget, widget.props.selectedIndex ?? 0);
        const safeIdx = Math.min(items.length - 1, Math.max(0, rawIdx));
        return (
          <div className="imgui-control-row">
            <div className="imgui-combo-wrap">
              <select
                aria-label={widget.label}
                className="imgui-combo-select"
                value={safeIdx}
                disabled={isDisabled || isEdit}
                onClick={(e) => {
                  if (!isEdit) e.stopPropagation();
                }}
                onChange={(e) => {
                  if (isEdit) return;
                  const idx = Number(e.target.value);
                  onUpdateRuntime((prev) => ({
                    ...prev,
                    comboIndices: { ...prev.comboIndices, [widget.id]: idx },
                  }));
                }}
              >
                {items.map((opt, idx) => (
                  <option key={`${opt}_${idx}`} value={idx}>
                    {opt}
                  </option>
                ))}
              </select>
              <span className="imgui-combo-arrow" aria-hidden="true">
                ▾
              </span>
            </div>
            <span className="imgui-inline-label">{widget.label}</span>
          </div>
        );
      }

      case 'ColorEdit4': {
        const fallbackColor: RgbaColor = widget.props.color ?? { r: 0.26, g: 0.59, b: 0.98, a: 1 };
        const color = isEdit ? fallbackColor : getRuntimeColor(runtime, widget, fallbackColor);
        return (
          <div className="imgui-control-row">
            <div className="imgui-color-edit-group">
              <span className="imgui-color-cell tabular-nums">R:{Math.round(color.r * 255)}</span>
              <span className="imgui-color-cell tabular-nums">G:{Math.round(color.g * 255)}</span>
              <span className="imgui-color-cell tabular-nums">B:{Math.round(color.b * 255)}</span>
              <span className="imgui-color-cell tabular-nums">A:{Math.round(color.a * 255)}</span>
              <label
                className="imgui-color-swatch"
                title={`RGBA(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)}, ${Math.round(color.a * 255)})`}
              >
                <span
                  className="imgui-color-swatch-fill"
                  style={{ backgroundColor: rgbaToCss(color) }}
                  aria-hidden="true"
                />
                <input
                  type="color"
                  aria-label={`${widget.label} color`}
                  className="imgui-sr-input"
                  value={rgbaToHex(color)}
                  disabled={isDisabled || isEdit}
                  onChange={(e) => {
                    if (isEdit) return;
                    const next = hexToRgba(e.target.value, color.a);
                    onUpdateRuntime((prev) => ({
                      ...prev,
                      colors: { ...prev.colors, [widget.id]: next },
                    }));
                  }}
                />
              </label>
            </div>
            <span className="imgui-inline-label">{widget.label}</span>
          </div>
        );
      }

      case 'ProgressBar': {
        const fraction = Math.min(1, Math.max(0, widget.props.fraction ?? 0.5));
        const overlay = widget.props.overlay ?? `${Math.round(fraction * 100)}%`;
        return (
          <div className="imgui-progress-bar" role="progressbar" aria-valuenow={Math.round(fraction * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div className="imgui-progress-fill" style={{ width: `${fraction * 100}%` }} />
            <span className="imgui-progress-text tabular-nums">{overlay}</span>
          </div>
        );
      }

      case 'PlotLines': {
        const values = widget.props.plotValues && widget.props.plotValues.length > 1
          ? widget.props.plotValues
          : [0.2, 0.5, 0.4, 0.8, 0.6];
        const min = widget.props.scaleMin ?? Math.min(...values);
        const max = widget.props.scaleMax ?? Math.max(...values);
        const range = max > min ? max - min : 1;
        const h = widget.props.size?.y ?? 56;
        const points = values
          .map((v, idx) => {
            const x = (idx / (values.length - 1)) * 100;
            const y = 100 - ((Math.min(max, Math.max(min, v)) - min) / range) * 86 - 7;
            return `${x.toFixed(1)},${y.toFixed(1)}`;
          })
          .join(' ');

        return (
          <div className="imgui-control-row imgui-control-row-top">
            <div className="imgui-plot-box" style={{ height: `${Math.max(32, h)}px` }}>
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="imgui-plot-svg">
                <polyline points={points} fill="none" stroke="var(--imgui-col-plot-lines)" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
              </svg>
              {widget.props.overlay && (
                <span className="imgui-plot-overlay">{widget.props.overlay}</span>
              )}
            </div>
            <span className="imgui-inline-label">{widget.label}</span>
          </div>
        );
      }

      case 'Selectable': {
        const selected = isEdit
          ? Boolean(widget.props.checked)
          : getRuntimeBool(runtime, widget, Boolean(widget.props.checked));
        return (
          <button
            type="button"
            className={`imgui-selectable ${selected ? 'imgui-selectable-active' : ''}`}
            disabled={isDisabled}
            onClick={(e) => {
              if (isEdit) return;
              e.stopPropagation();
              onUpdateRuntime((prev) => ({
                ...prev,
                booleans: { ...prev.booleans, [widget.id]: !selected },
              }));
            }}
          >
            {widget.label}
          </button>
        );
      }

      case 'MenuBar': {
        const visibleChildren = widget.children.filter((cid) => nodes[cid]?.visible);
        return (
          <div
            className="imgui-menu-bar imgui-menu-bar-node"
            role="menubar"
            aria-label={widget.label}
          >
            {visibleChildren.length > 0 ? (
              visibleChildren.map((cid) => (
                <ImGuiWidgetRenderer
                  key={cid}
                  nodeId={cid}
                  nodes={nodes}
                  mode={mode}
                  selectedId={selectedId}
                  selectedIds={selectedIds}
                  codeHighlightedNodeId={codeHighlightedNodeId}
                  hoveredId={hoveredId}
                  hoveredParentId={hoveredParentId}
                  onHoverNode={onHoverNode}
                  onSelect={onSelect}
                  runtime={runtime}
                  onUpdateRuntime={onUpdateRuntime}
                />
              ))
            ) : (
              isEdit && <span className="imgui-menu-empty-hint">Empty MenuBar — add Menu</span>
            )}
          </div>
        );
      }

      case 'Menu': {
        const parentNode = nodes[widget.parentId];
        const isSubmenu = parentNode?.type === 'Menu';
        const runtimeOpen = getRuntimeMenuOpen(runtime, widget.id);
        const isOpen = isEdit
          ? selectedId === widget.id ||
            hasSelectedDescendant(nodes, widget.id, selectedId) ||
            runtimeOpen
          : runtimeOpen;

        const handleMenuClick = (e: React.MouseEvent) => {
          e.stopPropagation();
          if (isEdit) {
            onSelect(widget.id, {
              ctrlOrMeta: e.ctrlKey || e.metaKey,
              shift: e.shiftKey,
            });
          }
          if (isDisabled) return;
          onUpdateRuntime((prev) => {
            const nextMenus = { ...prev.openMenus };
            if (!isSubmenu && parentNode) {
              for (const siblingId of parentNode.children) {
                if (siblingId !== widget.id) {
                  nextMenus[siblingId] = false;
                }
              }
            }
            nextMenus[widget.id] = !runtimeOpen;
            return { ...prev, openMenus: nextMenus };
          });
        };

        return (
          <div className={`imgui-menu-host ${isSubmenu ? 'imgui-menu-submenu-host' : ''}`}>
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={isOpen}
              disabled={isDisabled}
              className={
                isSubmenu
                  ? `imgui-menu-row-btn ${isOpen ? 'imgui-menu-trigger-open' : ''}`
                  : `imgui-menu-trigger ${isOpen ? 'imgui-menu-trigger-open' : ''}`
              }
              onClick={handleMenuClick}
            >
              <span>{widget.label}</span>
              {isSubmenu && (
                <span className="imgui-menu-submenu-arrow" aria-hidden="true">
                  ▸
                </span>
              )}
            </button>

            {isOpen && (
              <div
                role="menu"
                aria-label={widget.label}
                className={`imgui-menu-dropdown ${isSubmenu ? 'imgui-menu-dropdown-sub' : ''}`}
              >
                {widget.children.length > 0 ? (
                  widget.children.map((cid) => (
                    <ImGuiWidgetRenderer
                      key={cid}
                      nodeId={cid}
                      nodes={nodes}
                      mode={mode}
                      selectedId={selectedId}
                      selectedIds={selectedIds}
                      codeHighlightedNodeId={codeHighlightedNodeId}
                      hoveredId={hoveredId}
                      hoveredParentId={hoveredParentId}
                      onHoverNode={onHoverNode}
                      onSelect={onSelect}
                      runtime={runtime}
                      onUpdateRuntime={onUpdateRuntime}
                    />
                  ))
                ) : (
                  <div className="imgui-empty-slot">Empty Menu</div>
                )}
              </div>
            )}
          </div>
        );
      }

      case 'MenuItem': {
        const itemEnabled = widget.props.enabled !== false && !isDisabled;
        const selected = isEdit
          ? Boolean(widget.props.selected)
          : getRuntimeBool(runtime, widget, Boolean(widget.props.selected));
        return (
          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={selected}
            disabled={!itemEnabled}
            className={`imgui-menu-row-btn ${!itemEnabled ? 'imgui-menu-row-disabled' : ''}`}
            onClick={(e) => {
              if (isEdit) return;
              e.stopPropagation();
              if (!itemEnabled) return;
              onUpdateRuntime((prev) => ({
                ...prev,
                booleans: { ...prev.booleans, [widget.id]: !selected },
                buttonClicks: {
                  ...prev.buttonClicks,
                  [widget.id]: (prev.buttonClicks[widget.id] ?? 0) + 1,
                },
              }));
            }}
          >
            <span className="imgui-menu-row-label">{widget.label}</span>
            <span className="imgui-menu-row-meta">
              {widget.props.shortcut && (
                <span className="imgui-menu-shortcut">{widget.props.shortcut}</span>
              )}
              {selected && (
                <span className="imgui-menu-check" aria-hidden="true">
                  ✓
                </span>
              )}
            </span>
          </button>
        );
      }

      case 'PopupModal': {
        const modalW = widget.props.size?.x ?? 0;
        const modalH = widget.props.size?.y ?? 0;
        const isOpen = isEdit ? true : getRuntimePopupOpen(runtime, widget);
        const menuBarIds = widget.children.filter((cid) => {
          const c = nodes[cid];
          return c && c.type === 'MenuBar' && c.visible;
        });
        const bodyChildIds = widget.children.filter((cid) => {
          const c = nodes[cid];
          return !c || c.type !== 'MenuBar';
        });

        if (!isEdit && !isOpen) {
          return (
            <button
              type="button"
              disabled={isDisabled}
              className="imgui-button imgui-popup-trigger-btn"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateRuntime((prev) => ({
                  ...prev,
                  openPopups: { ...prev.openPopups, [widget.id]: true },
                }));
              }}
            >
              Open {widget.label}
            </button>
          );
        }

        const modalCard = (
          <div
            role="dialog"
            aria-modal={!isEdit}
            aria-label={widget.label}
            className={`imgui-popup-modal ${!isEdit ? 'imgui-popup-modal-live' : ''}`}
            style={{
              width: modalW > 0 ? `${modalW}px` : undefined,
              height: modalH > 0 ? `${modalH}px` : undefined,
            }}
            onClick={(e) => {
              if (!isEdit) e.stopPropagation();
            }}
          >
            <div className="imgui-popup-title-bar">
              <span className="imgui-title-text">{widget.label}</span>
              {isEdit ? (
                <span className="imgui-popup-badge">
                  {widget.props.openByDefault ? 'Modal · Open' : 'Modal'}
                </span>
              ) : (
                <button
                  type="button"
                  aria-label={`Close ${widget.label}`}
                  className="imgui-popup-close-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateRuntime((prev) => ({
                      ...prev,
                      openPopups: { ...prev.openPopups, [widget.id]: false },
                    }));
                  }}
                >
                  ×
                </button>
              )}
            </div>

            {menuBarIds.map((mbId) => (
              <ImGuiWidgetRenderer
                key={mbId}
                nodeId={mbId}
                nodes={nodes}
                mode={mode}
                selectedId={selectedId}
                selectedIds={selectedIds}
                codeHighlightedNodeId={codeHighlightedNodeId}
                hoveredId={hoveredId}
                hoveredParentId={hoveredParentId}
                onHoverNode={onHoverNode}
                onSelect={onSelect}
                runtime={runtime}
                onUpdateRuntime={onUpdateRuntime}
              />
            ))}

            <div className="imgui-popup-body">
              {bodyChildIds.length > 0 ? (
                <ImGuiChildrenRenderer
                  childIds={bodyChildIds}
                  nodes={nodes}
                  mode={mode}
                  selectedId={selectedId}
                  selectedIds={selectedIds}
                  codeHighlightedNodeId={codeHighlightedNodeId}
                  hoveredId={hoveredId}
                  hoveredParentId={hoveredParentId}
                  onHoverNode={onHoverNode}
                  onSelect={onSelect}
                  runtime={runtime}
                  onUpdateRuntime={onUpdateRuntime}
                />
              ) : (
                menuBarIds.length === 0 && (
                  <div className="imgui-empty-slot">Empty PopupModal — add widgets inside</div>
                )
              )}
            </div>
          </div>
        );

        if (!isEdit) {
          return (
            <div
              className="imgui-popup-backdrop"
              onClick={(e) => {
                e.stopPropagation();
                onUpdateRuntime((prev) => ({
                  ...prev,
                  openPopups: { ...prev.openPopups, [widget.id]: false },
                }));
              }}
            >
              {modalCard}
            </div>
          );
        }

        return modalCard;
      }

      case 'Image': {
        const w = Math.max(16, Math.round(widget.props.width ?? 160));
        const h = Math.max(16, Math.round(widget.props.height ?? 96));
        const texId = widget.props.textureId?.trim() || 'texture_0';
        const uv0 = widget.props.uv0 ?? { x: 0, y: 0 };
        const uv1 = widget.props.uv1 ?? { x: 1, y: 1 };
        const hasCustomUv =
          uv0.x !== 0 || uv0.y !== 0 || uv1.x !== 1 || uv1.y !== 1;
        return (
          <div
            className="imgui-image-placeholder"
            style={{
              width: `${w}px`,
              maxWidth: '100%',
              height: `${h}px`,
            }}
            aria-label={`Image placeholder ${texId} (${w} by ${h})`}
          >
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="imgui-image-crosshair"
              aria-hidden="true"
            >
              <line x1="0" y1="0" x2="100" y2="100" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <line x1="100" y1="0" x2="0" y2="100" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            </svg>
            <div className="imgui-image-meta">
              <span className="imgui-image-texid">{texId}</span>
              <span className="imgui-image-dims tabular-nums">
                {w}×{h}
                {hasCustomUv ? ` · UV(${uv0.x},${uv0.y})→(${uv1.x},${uv1.y})` : ''}
              </span>
            </div>
          </div>
        );
      }

      case 'CustomCode': {
        const rawCode = widget.props.code ?? '';
        const lines = rawCode.split(/\r?\n/);
        const previewLines = lines.slice(0, 4).join('\n');
        const truncated = lines.length > 4;
        return (
          <div className="imgui-custom-code-card" aria-label={`Custom C++ code block ${widget.label}`}>
            <div className="imgui-custom-code-header">
              <span className="imgui-custom-code-title">
                <span className="imgui-custom-code-glyph" aria-hidden="true">&lt;/&gt;</span>
                <span>{widget.label}</span>
              </span>
              <span className="imgui-custom-code-lines tabular-nums">
                {lines.length} {lines.length === 1 ? 'line' : 'lines'}
              </span>
            </div>
            <pre className="imgui-custom-code-preview">
              {previewLines.trim().length > 0 ? previewLines : '// empty snippet'}
              {truncated ? '\n…' : ''}
            </pre>
          </div>
        );
      }

      case 'Separator':
        return <hr className="imgui-separator" />;

      case 'Spacing':
        return <div className="imgui-spacing" aria-hidden="true" />;

      case 'Dummy': {
        const w = widget.props.size?.x ?? 0;
        const h = widget.props.size?.y ?? 8;
        return (
          <div
            className={`imgui-dummy ${isEdit ? 'imgui-dummy-edit' : ''}`}
            style={{ width: w > 0 ? `${w}px` : '100%', height: `${Math.max(4, h)}px` }}
          >
            {isEdit && <span>Dummy {w}×{h}</span>}
          </div>
        );
      }

      case 'SameLine':
        return isEdit ? <div className="imgui-sameline-marker">SameLine()</div> : null;
    }
  };

  return (
    <div
      className={wrapperClass}
      data-imgui-node-id={widget.id}
      data-imgui-node-type={widget.type}
      data-selected={isSelected ? 'true' : undefined}
      data-hover-role={isHovered ? 'target' : isHoveredParent ? 'parent' : undefined}
      data-code-highlighted={isCodeHighlighted ? 'true' : undefined}
      onMouseOver={handleWrapperMouseOver}
      onClick={handleWrapperClick}
    >
      {renderContent()}
      {isPrimarySelected && (
        <span className="imgui-selection-tag" aria-hidden="true">
          {widget.type}
        </span>
      )}
    </div>
  );
};
