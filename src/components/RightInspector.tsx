import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Copy,
  Eye,
  EyeOff,
  Palette,
  Plus,
  Search,
  Sliders,
  Trash2,
  Ungroup,
} from 'lucide-react';
import { isContainerType } from '../model/defaults';
import {
  IMGUI_COLOR_SLOTS,
  type ImGuiColorSlot,
  type ImGuiStyleConfig,
  type ImGuiStylePresetId,
  type ImGuiWidgetNode,
  type ImGuiWidgetProps,
  type ImGuiWindowFlags,
  type ImGuiWindowNode,
  type ProjectState,
  type RgbaColor,
  type SceneNode,
  type Vec2,
} from '../model/types';
import { hexToRgba, rgbaToCss, rgbaToHex } from '../renderer/imguiStyleVars';
import {
  canUnwrapNode,
  canWrapNodes,
  type WrapContainerType,
} from '../store/projectStore';

export interface RightInspectorProps {
  project: ProjectState;
  selectedIds: readonly string[];
  onUpdateNodeMeta: (
    nodeId: string,
    patch: { label?: string; visible?: boolean; cppVarName?: string },
    transient?: boolean,
  ) => void;
  onUpdateWindow: (
    nodeId: string,
    patch: { pos?: Vec2; size?: Vec2; collapsed?: boolean; flags?: Partial<ImGuiWindowFlags> },
    transient?: boolean,
  ) => void;
  onUpdateWidgetProps: (
    nodeId: string,
    patch: Partial<ImGuiWidgetProps>,
    transient?: boolean,
  ) => void;
  onSetNodesVisible: (nodeIds: string[], visible: boolean) => void;
  onUpdateNodesWidgetProps: (
    nodeIds: string[],
    patch: Pick<ImGuiWidgetProps, 'disabled' | 'fullWidth'>,
  ) => void;
  onWrapNodes: (nodeIds: string[], containerType: WrapContainerType) => void;
  onUnwrapNode: (nodeId: string) => void;
  onDeleteNode: (nodeId: string) => void;
  onDeleteNodes: (nodeIds: string[]) => void;
  onDuplicateNode: (nodeId: string) => void;
  onDuplicateNodes: (nodeIds: string[]) => void;
  onAddWindow: () => void;
  onApplyStylePreset: (preset: ImGuiStylePresetId) => void;
  onUpdateStyleFields: (patch: Partial<Omit<ImGuiStyleConfig, 'colors'>>, transient?: boolean) => void;
  onUpdateStyleColor: (slot: ImGuiColorSlot, color: RgbaColor, transient?: boolean) => void;
  onBeginTransaction: () => void;
  onCommitTransaction: () => void;
}

const WRAP_CONTAINERS: readonly WrapContainerType[] = [
  'Group',
  'Child',
  'CollapsingHeader',
  'TreeNode',
];

type TriState = 'checked' | 'unchecked' | 'mixed';

function computeTriState(values: readonly boolean[]): TriState {
  if (values.length === 0) return 'unchecked';
  const first = values[0];
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] !== first) return 'mixed';
  }
  return first ? 'checked' : 'unchecked';
}

function summarizeSelectedTypes(nodes: readonly SceneNode[]): string {
  const counts = new Map<string, number>();
  for (const node of nodes) {
    counts.set(node.type, (counts.get(node.type) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([type, count]) => `${count} ${type}${count === 1 ? '' : 's'}`)
    .join(', ');
}

interface TriStateCheckboxProps {
  label: string;
  state: TriState;
  onToggle: (nextChecked: boolean) => void;
}

const TriStateCheckbox: React.FC<TriStateCheckboxProps> = ({ label, state, onToggle }) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = state === 'mixed';
    }
  }, [state]);

  return (
    <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
      <input
        ref={inputRef}
        type="checkbox"
        checked={state === 'checked'}
        onChange={() => onToggle(state !== 'checked')}
      />
      <span>{label}</span>
      {state === 'mixed' && (
        <span className="text-[10px]" style={{ color: 'var(--studio-text-muted)' }}>
          (mixed)
        </span>
      )}
    </label>
  );
};

const STYLE_PRESETS: readonly ImGuiStylePresetId[] = ['Dark', 'Light', 'Classic', 'Midnight', 'Nordic'];

interface FieldRowProps {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
}

const FieldRow: React.FC<FieldRowProps> = ({ label, htmlFor, children }) => (
  <div className="grid grid-cols-[104px_1fr] items-center gap-2 min-h-[28px]">
    <label
      htmlFor={htmlFor}
      className="text-xs truncate"
      style={{ color: 'var(--studio-text-secondary)' }}
    >
      {label}
    </label>
    <div className="min-w-0">{children}</div>
  </div>
);

interface SectionProps {
  title: string;
  children: React.ReactNode;
}

const InspectorSection: React.FC<SectionProps> = ({ title, children }) => (
  <div className="py-3 px-3 border-b space-y-2" style={{ borderColor: 'var(--studio-border-subtle)' }}>
    <h3 className="text-xs font-semibold" style={{ color: 'var(--studio-text-primary)' }}>
      {title}
    </h3>
    {children}
  </div>
);

interface ColorFieldProps {
  id: string;
  color: RgbaColor;
  onChange: (color: RgbaColor, transient: boolean) => void;
  onBeginTransaction: () => void;
  onCommitTransaction: () => void;
}

const ColorField: React.FC<ColorFieldProps> = ({
  id,
  color,
  onChange,
  onBeginTransaction,
  onCommitTransaction,
}) => (
  <div className="flex items-center gap-1.5 min-w-0">
    <label
      className="studio-color-swatch w-6 h-6 rounded-xs shrink-0 cursor-pointer relative overflow-hidden"
      title="Pick RGB color"
    >
      <span
        className="absolute inset-0 pointer-events-none"
        style={{ backgroundColor: rgbaToCss(color) }}
        aria-hidden="true"
      />
      <input
        id={id}
        type="color"
        aria-label="Color value"
        className="opacity-0 absolute inset-0 w-full h-full cursor-pointer"
        value={rgbaToHex(color)}
        onPointerDown={onBeginTransaction}
        onChange={(e) => onChange(hexToRgba(e.target.value, color.a), true)}
        onBlur={onCommitTransaction}
      />
    </label>
    <input
      type="range"
      aria-label="Alpha opacity"
      min={0}
      max={1}
      step={0.01}
      value={color.a}
      onPointerDown={onBeginTransaction}
      onChange={(e) => onChange({ ...color, a: Number(e.target.value) }, true)}
      onPointerUp={onCommitTransaction}
      onBlur={onCommitTransaction}
      className="flex-1 min-w-0 accent-[var(--studio-accent-primary)]"
    />
    <span className="font-mono-tabular text-[11px] w-9 text-right shrink-0" style={{ color: 'var(--studio-text-secondary)' }}>
      {Math.round(color.a * 100)}%
    </span>
  </div>
);

interface StyleSliderRowProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (val: number, transient: boolean) => void;
  onBeginTransaction: () => void;
  onCommitTransaction: () => void;
}

const StyleSliderRow: React.FC<StyleSliderRowProps> = ({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  unit = 'px',
  onChange,
  onBeginTransaction,
  onCommitTransaction,
}) => (
  <FieldRow label={label} htmlFor={id}>
    <div className="flex items-center gap-2 min-w-0">
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={onBeginTransaction}
        onChange={(e) => onChange(Number(e.target.value), true)}
        onPointerUp={onCommitTransaction}
        onBlur={onCommitTransaction}
        className="flex-1 min-w-0 accent-[var(--studio-accent-primary)]"
      />
      <span
        className="font-mono-tabular text-[11px] w-11 text-right shrink-0"
        style={{ color: 'var(--studio-text-secondary)' }}
      >
        {step < 1 ? value.toFixed(2) : Math.round(value)}
        {unit}
      </span>
    </div>
  </FieldRow>
);

export const RightInspector: React.FC<RightInspectorProps> = ({
  project,
  selectedIds,
  onUpdateNodeMeta,
  onUpdateWindow,
  onUpdateWidgetProps,
  onSetNodesVisible,
  onUpdateNodesWidgetProps,
  onWrapNodes,
  onUnwrapNode,
  onDeleteNode,
  onDeleteNodes,
  onDuplicateNode,
  onDuplicateNodes,
  onAddWindow,
  onApplyStylePreset,
  onUpdateStyleFields,
  onUpdateStyleColor,
  onBeginTransaction,
  onCommitTransaction,
}) => {
  const [activeTab, setActiveTab] = useState<'properties' | 'style'>('properties');
  const [colorFilter, setColorFilter] = useState('');

  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => Boolean(project.nodes[id])),
    [project.nodes, selectedIds],
  );
  const validSelectedNodes = useMemo(
    () => validSelectedIds.map((id) => project.nodes[id]).filter((n): n is SceneNode => Boolean(n)),
    [project.nodes, validSelectedIds],
  );
  const isMultiSelect = validSelectedNodes.length > 1;
  const selectedNode = project.selectedId ? project.nodes[project.selectedId] : null;

  const filteredColorSlots = useMemo(() => {
    const q = colorFilter.trim().toLowerCase();
    if (!q) return IMGUI_COLOR_SLOTS;
    return IMGUI_COLOR_SLOTS.filter((slot) => slot.toLowerCase().includes(q));
  }, [colorFilter]);

  const renderWindowProperties = (win: ImGuiWindowNode) => {
    const flagEntries: Array<{ key: keyof ImGuiWindowFlags; label: string }> = [
      { key: 'noTitleBar', label: 'NoTitleBar' },
      { key: 'noResize', label: 'NoResize' },
      { key: 'noMove', label: 'NoMove' },
      { key: 'noCollapse', label: 'NoCollapse' },
      { key: 'noBackground', label: 'NoBackground' },
      { key: 'menuBar', label: 'MenuBar' },
    ];

    return (
      <>
        <InspectorSection title="Geometry">
          <FieldRow label="Position (X, Y)">
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                aria-label="Window X position"
                value={win.pos.x}
                onChange={(e) =>
                  onUpdateWindow(win.id, { pos: { x: Number(e.target.value) || 0, y: win.pos.y } })
                }
                className="studio-input font-mono-tabular w-full"
              />
              <input
                type="number"
                aria-label="Window Y position"
                value={win.pos.y}
                onChange={(e) =>
                  onUpdateWindow(win.id, { pos: { x: win.pos.x, y: Number(e.target.value) || 0 } })
                }
                className="studio-input font-mono-tabular w-full"
              />
            </div>
          </FieldRow>

          <FieldRow label="Size (W, H)">
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                aria-label="Window width"
                min={160}
                max={2000}
                value={win.size.x}
                onChange={(e) =>
                  onUpdateWindow(win.id, { size: { x: Number(e.target.value) || 160, y: win.size.y } })
                }
                className="studio-input font-mono-tabular w-full"
              />
              <input
                type="number"
                aria-label="Window height"
                min={100}
                max={2000}
                value={win.size.y}
                onChange={(e) =>
                  onUpdateWindow(win.id, { size: { x: win.size.x, y: Number(e.target.value) || 100 } })
                }
                className="studio-input font-mono-tabular w-full"
              />
            </div>
          </FieldRow>

          <FieldRow label="Collapsed">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={win.collapsed}
                onChange={(e) => onUpdateWindow(win.id, { collapsed: e.target.checked })}
              />
              <span style={{ color: 'var(--studio-text-secondary)' }}>Start collapsed</span>
            </label>
          </FieldRow>
        </InspectorSection>

        <InspectorSection title="ImGuiWindowFlags">
          <div className="grid grid-cols-2 gap-y-2 gap-x-2">
            {flagEntries.map(({ key, label }) => (
              <label key={key} className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={win.flags[key]}
                  onChange={(e) =>
                    onUpdateWindow(win.id, { flags: { [key]: e.target.checked } })
                  }
                />
                <span className="font-mono-tabular text-[11px]" style={{ color: 'var(--studio-text-secondary)' }}>
                  {label}
                </span>
              </label>
            ))}
          </div>
        </InspectorSection>
      </>
    );
  };

  const renderWidgetProperties = (widget: ImGuiWidgetNode) => {
    const p = widget.props;

    return (
      <InspectorSection title={`${widget.type} Settings`}>
        {(widget.type === 'Text' ||
          widget.type === 'TextColored' ||
          widget.type === 'TextWrapped' ||
          widget.type === 'BulletText') && (
          <FieldRow label="Content" htmlFor="prop-text">
            <textarea
              id="prop-text"
              rows={widget.type === 'TextWrapped' ? 3 : 2}
              value={p.text ?? ''}
              onChange={(e) => onUpdateWidgetProps(widget.id, { text: e.target.value })}
              className="studio-input w-full py-1.5 h-auto resize-y"
            />
          </FieldRow>
        )}

        {(widget.type === 'TextColored' || widget.type === 'ColorEdit4') && (
          <FieldRow label="Color (RGBA)" htmlFor="prop-color">
            <ColorField
              id="prop-color"
              color={p.color ?? { r: 0.26, g: 0.59, b: 0.98, a: 1 }}
              onChange={(c, transient) => onUpdateWidgetProps(widget.id, { color: c }, transient)}
              onBeginTransaction={onBeginTransaction}
              onCommitTransaction={onCommitTransaction}
            />
          </FieldRow>
        )}

        {(widget.type === 'Checkbox' || widget.type === 'Selectable') && (
          <FieldRow label="Initial State">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(p.checked)}
                onChange={(e) => onUpdateWidgetProps(widget.id, { checked: e.target.checked })}
              />
              <span style={{ color: 'var(--studio-text-secondary)' }}>Checked / Selected</span>
            </label>
          </FieldRow>
        )}

        {(widget.type === 'CollapsingHeader' || widget.type === 'TreeNode') && (
          <FieldRow label="Default Open">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={p.defaultOpen !== false}
                onChange={(e) => onUpdateWidgetProps(widget.id, { defaultOpen: e.target.checked })}
              />
              <span style={{ color: 'var(--studio-text-secondary)' }}>Expanded initially</span>
            </label>
          </FieldRow>
        )}

        {widget.type === 'RadioButton' && (
          <>
            <FieldRow label="Group Name" htmlFor="prop-rgroup">
              <input
                id="prop-rgroup"
                type="text"
                value={p.radioGroup ?? 'mode'}
                onChange={(e) => onUpdateWidgetProps(widget.id, { radioGroup: e.target.value })}
                className="studio-input font-mono-tabular w-full"
              />
            </FieldRow>
            <FieldRow label="Option Value" htmlFor="prop-rval">
              <input
                id="prop-rval"
                type="number"
                value={p.radioValue ?? 0}
                onChange={(e) => onUpdateWidgetProps(widget.id, { radioValue: Number(e.target.value) || 0 })}
                className="studio-input font-mono-tabular w-full"
              />
            </FieldRow>
          </>
        )}

        {(widget.type === 'SliderFloat' || widget.type === 'SliderInt' || widget.type === 'DragFloat') && (
          <>
            <FieldRow label="Value" htmlFor="prop-val">
              <input
                id="prop-val"
                type="number"
                step={widget.type === 'SliderInt' ? 1 : 0.05}
                value={p.value ?? 0}
                onChange={(e) => onUpdateWidgetProps(widget.id, { value: Number(e.target.value) })}
                className="studio-input font-mono-tabular w-full"
              />
            </FieldRow>
            <FieldRow label="Min / Max">
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  aria-label="Minimum value"
                  step={widget.type === 'SliderInt' ? 1 : 0.1}
                  value={p.min ?? 0}
                  onChange={(e) => onUpdateWidgetProps(widget.id, { min: Number(e.target.value) })}
                  className="studio-input font-mono-tabular w-full"
                />
                <input
                  type="number"
                  aria-label="Maximum value"
                  step={widget.type === 'SliderInt' ? 1 : 0.1}
                  value={p.max ?? 1}
                  onChange={(e) => onUpdateWidgetProps(widget.id, { max: Number(e.target.value) })}
                  className="studio-input font-mono-tabular w-full"
                />
              </div>
            </FieldRow>
            {widget.type === 'DragFloat' && (
              <FieldRow label="Drag Speed" htmlFor="prop-speed">
                <input
                  id="prop-speed"
                  type="number"
                  step={0.01}
                  min={0.001}
                  value={p.speed ?? 0.05}
                  onChange={(e) => onUpdateWidgetProps(widget.id, { speed: Math.max(0.001, Number(e.target.value) || 0.05) })}
                  className="studio-input font-mono-tabular w-full"
                />
              </FieldRow>
            )}
            <FieldRow label="Format" htmlFor="prop-fmt">
              <input
                id="prop-fmt"
                type="text"
                value={p.format ?? (widget.type === 'SliderInt' ? '%d' : '%.2f')}
                onChange={(e) => onUpdateWidgetProps(widget.id, { format: e.target.value })}
                className="studio-input font-mono-tabular w-full"
              />
            </FieldRow>
          </>
        )}

        {(widget.type === 'InputText' || widget.type === 'InputTextMultiline') && (
          <>
            <FieldRow label="Initial Text" htmlFor="prop-inputval">
              <textarea
                id="prop-inputval"
                rows={widget.type === 'InputTextMultiline' ? 3 : 1}
                value={p.inputValue ?? ''}
                onChange={(e) => onUpdateWidgetProps(widget.id, { inputValue: e.target.value })}
                className="studio-input w-full py-1 h-auto resize-y"
              />
            </FieldRow>
            {widget.type === 'InputText' && (
              <FieldRow label="Hint" htmlFor="prop-hint">
                <input
                  id="prop-hint"
                  type="text"
                  value={p.hint ?? ''}
                  onChange={(e) => onUpdateWidgetProps(widget.id, { hint: e.target.value })}
                  className="studio-input w-full"
                />
              </FieldRow>
            )}
            <FieldRow label="Buffer Size" htmlFor="prop-maxlen">
              <input
                id="prop-maxlen"
                type="number"
                min={32}
                max={4096}
                step={32}
                value={p.maxLength ?? 256}
                onChange={(e) => onUpdateWidgetProps(widget.id, { maxLength: Math.max(32, Number(e.target.value) || 256) })}
                className="studio-input font-mono-tabular w-full"
              />
            </FieldRow>
          </>
        )}

        {widget.type === 'Combo' && (
          <>
            <FieldRow label="Items (1/line)" htmlFor="prop-items">
              <textarea
                id="prop-items"
                rows={4}
                value={(p.items ?? []).join('\n')}
                onChange={(e) => {
                  const lines = e.target.value.split('\n').filter((l) => l.length > 0);
                  onUpdateWidgetProps(widget.id, { items: lines.length > 0 ? lines : ['Item 0'] });
                }}
                className="studio-input w-full py-1 h-auto resize-y"
              />
            </FieldRow>
            <FieldRow label="Selected Index" htmlFor="prop-selidx">
              <input
                id="prop-selidx"
                type="number"
                min={0}
                max={Math.max(0, (p.items?.length ?? 1) - 1)}
                value={p.selectedIndex ?? 0}
                onChange={(e) => onUpdateWidgetProps(widget.id, { selectedIndex: Math.max(0, Number(e.target.value) || 0) })}
                className="studio-input font-mono-tabular w-full"
              />
            </FieldRow>
          </>
        )}

        {widget.type === 'ProgressBar' && (
          <>
            <StyleSliderRow
              id="prop-fraction"
              label="Fraction"
              value={p.fraction ?? 0.5}
              min={0}
              max={1}
              step={0.01}
              unit=""
              onChange={(val, transient) => onUpdateWidgetProps(widget.id, { fraction: val }, transient)}
              onBeginTransaction={onBeginTransaction}
              onCommitTransaction={onCommitTransaction}
            />
            <FieldRow label="Overlay" htmlFor="prop-overlay">
              <input
                id="prop-overlay"
                type="text"
                value={p.overlay ?? ''}
                onChange={(e) => onUpdateWidgetProps(widget.id, { overlay: e.target.value })}
                className="studio-input w-full"
              />
            </FieldRow>
          </>
        )}

        {widget.type === 'PlotLines' && (
          <>
            <FieldRow label="Values (CSV)" htmlFor="prop-plotvals">
              <input
                id="prop-plotvals"
                type="text"
                value={(p.plotValues ?? []).join(', ')}
                onChange={(e) => {
                  const nums = e.target.value
                    .split(',')
                    .map((s) => Number(s.trim()))
                    .filter((n) => Number.isFinite(n));
                  if (nums.length > 1) {
                    onUpdateWidgetProps(widget.id, { plotValues: nums });
                  }
                }}
                className="studio-input font-mono-tabular w-full"
              />
            </FieldRow>
            <FieldRow label="Overlay" htmlFor="prop-plotoverlay">
              <input
                id="prop-plotoverlay"
                type="text"
                value={p.overlay ?? ''}
                onChange={(e) => onUpdateWidgetProps(widget.id, { overlay: e.target.value })}
                className="studio-input w-full"
              />
            </FieldRow>
          </>
        )}

        {widget.type === 'Table' && (
          <>
            <FieldRow label="Columns (CSV)" htmlFor="prop-cols">
              <input
                id="prop-cols"
                type="text"
                value={(p.columns ?? ['Col 1', 'Col 2']).join(', ')}
                onChange={(e) => {
                  const cols = e.target.value
                    .split(',')
                    .map((s) => s.trim())
                    .filter((s) => s.length > 0);
                  if (cols.length > 0) {
                    onUpdateWidgetProps(widget.id, { columns: cols });
                  }
                }}
                className="studio-input w-full"
              />
            </FieldRow>
            <FieldRow label="Table Options">
              <div className="flex flex-wrap gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(p.tableBorders)}
                    onChange={(e) => onUpdateWidgetProps(widget.id, { tableBorders: e.target.checked })}
                  />
                  <span>Borders</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(p.tableRowBg)}
                    onChange={(e) => onUpdateWidgetProps(widget.id, { tableRowBg: e.target.checked })}
                  />
                  <span>RowBg</span>
                </label>
              </div>
            </FieldRow>
          </>
        )}

        {widget.type === 'Child' && (
          <FieldRow label="Border">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={p.border !== false}
                onChange={(e) => onUpdateWidgetProps(widget.id, { border: e.target.checked })}
              />
              <span style={{ color: 'var(--studio-text-secondary)' }}>ImGuiChildFlags_Border</span>
            </label>
          </FieldRow>
        )}

        {(widget.type === 'MenuBar' || widget.type === 'Menu') && (
          <p className="text-[11px] leading-relaxed" style={{ color: 'var(--studio-text-muted)' }}>
            {widget.type === 'MenuBar'
              ? 'Add Menu nodes inside this MenuBar from the left palette.'
              : 'Add MenuItem, nested Menu, or Separator nodes inside this Menu.'}
          </p>
        )}

        {widget.type === 'MenuItem' && (
          <>
            <FieldRow label="Shortcut" htmlFor="prop-shortcut">
              <input
                id="prop-shortcut"
                type="text"
                placeholder="e.g. Ctrl+S"
                value={p.shortcut ?? ''}
                onChange={(e) => onUpdateWidgetProps(widget.id, { shortcut: e.target.value })}
                className="studio-input font-mono-tabular w-full"
              />
            </FieldRow>
            <FieldRow label="Menu State">
              <div className="flex flex-wrap gap-3 text-xs">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(p.selected)}
                    onChange={(e) => onUpdateWidgetProps(widget.id, { selected: e.target.checked })}
                  />
                  <span>Selected</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={p.enabled !== false}
                    onChange={(e) => onUpdateWidgetProps(widget.id, { enabled: e.target.checked })}
                  />
                  <span>Enabled</span>
                </label>
              </div>
            </FieldRow>
          </>
        )}

        {widget.type === 'PopupModal' && (
          <FieldRow label="Initial Open">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(p.openByDefault)}
                onChange={(e) => onUpdateWidgetProps(widget.id, { openByDefault: e.target.checked })}
              />
              <span style={{ color: 'var(--studio-text-secondary)' }}>Open by default in Interact</span>
            </label>
          </FieldRow>
        )}

        {widget.type === 'Image' && (
          <>
            <FieldRow label="Texture ID" htmlFor="prop-texid">
              <input
                id="prop-texid"
                type="text"
                value={p.textureId ?? 'preview_tex'}
                onChange={(e) => onUpdateWidgetProps(widget.id, { textureId: e.target.value })}
                className="studio-input font-mono-tabular w-full"
              />
            </FieldRow>
            <FieldRow label="Size (W, H)">
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  aria-label="Image width"
                  min={1}
                  max={4096}
                  value={p.width ?? 160}
                  onChange={(e) =>
                    onUpdateWidgetProps(widget.id, { width: Math.max(1, Number(e.target.value) || 1) })
                  }
                  className="studio-input font-mono-tabular w-full"
                />
                <input
                  type="number"
                  aria-label="Image height"
                  min={1}
                  max={4096}
                  value={p.height ?? 96}
                  onChange={(e) =>
                    onUpdateWidgetProps(widget.id, { height: Math.max(1, Number(e.target.value) || 1) })
                  }
                  className="studio-input font-mono-tabular w-full"
                />
              </div>
            </FieldRow>
            <FieldRow label="UV0 (U, V)">
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  aria-label="Image UV0 U"
                  step={0.1}
                  value={p.uv0?.x ?? 0}
                  onChange={(e) =>
                    onUpdateWidgetProps(widget.id, {
                      uv0: { x: Number(e.target.value) || 0, y: p.uv0?.y ?? 0 },
                    })
                  }
                  className="studio-input font-mono-tabular w-full"
                />
                <input
                  type="number"
                  aria-label="Image UV0 V"
                  step={0.1}
                  value={p.uv0?.y ?? 0}
                  onChange={(e) =>
                    onUpdateWidgetProps(widget.id, {
                      uv0: { x: p.uv0?.x ?? 0, y: Number(e.target.value) || 0 },
                    })
                  }
                  className="studio-input font-mono-tabular w-full"
                />
              </div>
            </FieldRow>
            <FieldRow label="UV1 (U, V)">
              <div className="grid grid-cols-2 gap-1.5">
                <input
                  type="number"
                  aria-label="Image UV1 U"
                  step={0.1}
                  value={p.uv1?.x ?? 1}
                  onChange={(e) =>
                    onUpdateWidgetProps(widget.id, {
                      uv1: { x: Number(e.target.value) || 0, y: p.uv1?.y ?? 1 },
                    })
                  }
                  className="studio-input font-mono-tabular w-full"
                />
                <input
                  type="number"
                  aria-label="Image UV1 V"
                  step={0.1}
                  value={p.uv1?.y ?? 1}
                  onChange={(e) =>
                    onUpdateWidgetProps(widget.id, {
                      uv1: { x: p.uv1?.x ?? 1, y: Number(e.target.value) || 0 },
                    })
                  }
                  className="studio-input font-mono-tabular w-full"
                />
              </div>
            </FieldRow>
          </>
        )}

        {widget.type === 'CustomCode' && (
          <div className="space-y-1.5">
            <label
              htmlFor="prop-custom-code"
              className="block text-xs"
              style={{ color: 'var(--studio-text-secondary)' }}
            >
              C++ Code Snippet
            </label>
            <textarea
              id="prop-custom-code"
              rows={5}
              spellCheck={false}
              value={p.code ?? ''}
              onChange={(e) => onUpdateWidgetProps(widget.id, { code: e.target.value })}
              className="studio-input font-mono-tabular w-full py-1.5 h-auto resize-y leading-relaxed"
            />
          </div>
        )}

        {(widget.type === 'Button' ||
          widget.type === 'Child' ||
          widget.type === 'InputTextMultiline' ||
          widget.type === 'PlotLines' ||
          widget.type === 'Dummy' ||
          widget.type === 'PopupModal') && (
          <FieldRow label="Size (W, H)">
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="number"
                aria-label="Widget width"
                value={p.size?.x ?? 0}
                onChange={(e) =>
                  onUpdateWidgetProps(widget.id, {
                    size: { x: Number(e.target.value) || 0, y: p.size?.y ?? 0 },
                  })
                }
                className="studio-input font-mono-tabular w-full"
              />
              <input
                type="number"
                aria-label="Widget height"
                value={p.size?.y ?? 0}
                onChange={(e) =>
                  onUpdateWidgetProps(widget.id, {
                    size: { x: p.size?.x ?? 0, y: Number(e.target.value) || 0 },
                  })
                }
                className="studio-input font-mono-tabular w-full"
              />
            </div>
          </FieldRow>
        )}

        {widget.type === 'SameLine' && (
          <FieldRow label="Spacing (px)" htmlFor="prop-slspacing">
            <input
              id="prop-slspacing"
              type="number"
              min={-1}
              max={200}
              value={p.spacing ?? -1}
              onChange={(e) => onUpdateWidgetProps(widget.id, { spacing: Number(e.target.value) })}
              className="studio-input font-mono-tabular w-full"
            />
          </FieldRow>
        )}

        {widget.type !== 'SameLine' &&
          widget.type !== 'Separator' &&
          widget.type !== 'Spacing' &&
          widget.type !== 'Dummy' &&
          widget.type !== 'CustomCode' && (
          <FieldRow label="Flags">
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(p.disabled)}
                  onChange={(e) => onUpdateWidgetProps(widget.id, { disabled: e.target.checked })}
                />
                <span>Disabled</span>
              </label>
              {widget.type === 'Button' && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(p.fullWidth)}
                    onChange={(e) => onUpdateWidgetProps(widget.id, { fullWidth: e.target.checked })}
                  />
                  <span>Full Width</span>
                </label>
              )}
            </div>
          </FieldRow>
        )}
      </InspectorSection>
    );
  };

  return (
    <aside
      className="flex flex-col border-l shrink-0 overflow-hidden"
      style={{
        width: 'var(--sidebar-right-width)',
        backgroundColor: 'var(--studio-surface-1)',
        borderColor: 'var(--studio-border-subtle)',
      }}
      aria-label="Inspector and Style Editor"
    >
      {/* Inspector Tab Bar */}
      <div
        role="tablist"
        aria-label="Inspector mode"
        className="grid grid-cols-2 border-b shrink-0 h-9"
        style={{ borderColor: 'var(--studio-border-subtle)' }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'properties'}
          onClick={() => setActiveTab('properties')}
          className="flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer border-b-2 transition-colors"
          style={{
            borderColor: activeTab === 'properties' ? 'var(--studio-accent-primary)' : 'transparent',
            color: activeTab === 'properties' ? 'var(--studio-text-primary)' : 'var(--studio-text-secondary)',
            backgroundColor: activeTab === 'properties' ? 'var(--studio-surface-2)' : 'transparent',
          }}
        >
          <Sliders className="w-3.5 h-3.5" />
          <span>Properties</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'style'}
          onClick={() => setActiveTab('style')}
          className="flex items-center justify-center gap-1.5 text-xs font-medium cursor-pointer border-b-2 transition-colors"
          style={{
            borderColor: activeTab === 'style' ? 'var(--studio-accent-primary)' : 'transparent',
            color: activeTab === 'style' ? 'var(--studio-text-primary)' : 'var(--studio-text-secondary)',
            backgroundColor: activeTab === 'style' ? 'var(--studio-surface-2)' : 'transparent',
          }}
        >
          <Palette className="w-3.5 h-3.5" />
          <span>Style</span>
        </button>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto studio-scroll">
        {activeTab === 'properties' ? (
          isMultiSelect ? (
            (() => {
              const typeSummary = summarizeSelectedTypes(validSelectedNodes);
              const widgetNodes = validSelectedNodes.filter(
                (n): n is ImGuiWidgetNode => n.type !== 'Window',
              );
              const disabledState = computeTriState(
                widgetNodes.map((w) => Boolean(w.props.disabled)),
              );
              const fullWidthState = computeTriState(
                widgetNodes.map((w) => Boolean(w.props.fullWidth)),
              );
              const anyWrapAllowed = WRAP_CONTAINERS.some((ct) =>
                canWrapNodes(project, validSelectedIds, ct),
              );

              return (
                <div data-testid="multi-select-inspector">
                  <div
                    className="flex items-center justify-between gap-2 px-3 py-2.5 border-b"
                    style={{
                      backgroundColor: 'var(--studio-surface-2)',
                      borderColor: 'var(--studio-border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <div
                        className="text-xs font-semibold truncate"
                        style={{ color: 'var(--studio-text-primary)' }}
                      >
                        {validSelectedNodes.length} items selected
                      </div>
                      <div
                        className="text-[11px] font-mono-tabular truncate"
                        style={{ color: 'var(--studio-text-muted)' }}
                        title={typeSummary}
                      >
                        {typeSummary}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label="Duplicate selected items"
                        title="Duplicate selected (Ctrl+D)"
                        onClick={() => onDuplicateNodes(validSelectedIds)}
                        className="studio-ghost-btn w-7 h-7 flex items-center justify-center"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete selected items"
                        title="Delete selected (Del)"
                        onClick={() => onDeleteNodes(validSelectedIds)}
                        className="studio-ghost-btn w-7 h-7 flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <InspectorSection title="Visibility">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => onSetNodesVisible(validSelectedIds, true)}
                        className="studio-secondary-btn h-7 px-2 text-xs flex items-center justify-center gap-1.5"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Show All</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onSetNodesVisible(validSelectedIds, false)}
                        className="studio-secondary-btn h-7 px-2 text-xs flex items-center justify-center gap-1.5"
                      >
                        <EyeOff className="w-3.5 h-3.5" />
                        <span>Hide All</span>
                      </button>
                    </div>
                  </InspectorSection>

                  {widgetNodes.length > 0 && (
                    <InspectorSection title="Shared Widget Flags">
                      <div className="flex flex-col gap-2">
                        <TriStateCheckbox
                          label="Disabled"
                          state={disabledState}
                          onToggle={(next) =>
                            onUpdateNodesWidgetProps(validSelectedIds, { disabled: next })
                          }
                        />
                        <TriStateCheckbox
                          label="Full Width"
                          state={fullWidthState}
                          onToggle={(next) =>
                            onUpdateNodesWidgetProps(validSelectedIds, { fullWidth: next })
                          }
                        />
                      </div>
                    </InspectorSection>
                  )}

                  <InspectorSection title="Wrap in Container">
                    <div className="grid grid-cols-2 gap-1.5">
                      {WRAP_CONTAINERS.map((containerType) => {
                        const allowed = canWrapNodes(project, validSelectedIds, containerType);
                        return (
                          <button
                            key={containerType}
                            type="button"
                            disabled={!allowed}
                            onClick={() => onWrapNodes(validSelectedIds, containerType)}
                            className="studio-secondary-btn h-7 px-2 text-xs flex items-center justify-center gap-1 truncate"
                            title={
                              allowed
                                ? `Wrap selection in ${containerType}`
                                : 'All selected widgets must share the same parent container'
                            }
                          >
                            <Box className="w-3 h-3 shrink-0" />
                            <span className="truncate">{containerType}</span>
                          </button>
                        );
                      })}
                    </div>
                    {!anyWrapAllowed && (
                      <p
                        className="text-[11px] leading-snug"
                        style={{ color: 'var(--studio-text-muted)' }}
                      >
                        Select sibling widgets under the same parent to wrap them into a container.
                      </p>
                    )}
                  </InspectorSection>

                  <InspectorSection title="Batch Actions">
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => onDuplicateNodes(validSelectedIds)}
                        className="studio-secondary-btn h-7 px-2 text-xs flex items-center justify-center gap-1.5"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Duplicate</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteNodes(validSelectedIds)}
                        className="studio-secondary-btn h-7 px-2 text-xs flex items-center justify-center gap-1.5"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </InspectorSection>
                </div>
              );
            })()
          ) : selectedNode ? (
            <div>
              {/* Header with node type & actions */}
              <div
                className="flex items-center justify-between gap-2 px-3 py-2.5 border-b"
                style={{
                  backgroundColor: 'var(--studio-surface-2)',
                  borderColor: 'var(--studio-border-subtle)',
                }}
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold truncate" style={{ color: 'var(--studio-text-primary)' }}>
                    {selectedNode.label}
                  </div>
                  <div className="text-[11px] font-mono-tabular truncate" style={{ color: 'var(--studio-text-muted)' }}>
                    {selectedNode.type} · {selectedNode.id}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isContainerType(selectedNode.type) && selectedNode.type !== 'Window' && (
                    <button
                      type="button"
                      disabled={!canUnwrapNode(project, selectedNode.id)}
                      aria-label={`Unwrap ${selectedNode.label}`}
                      title={
                        canUnwrapNode(project, selectedNode.id)
                          ? 'Unwrap container (move children into parent)'
                          : 'Cannot unwrap: parent container cannot accept all child types'
                      }
                      onClick={() => onUnwrapNode(selectedNode.id)}
                      className="studio-ghost-btn h-7 px-1.5 text-[11px] flex items-center gap-1"
                    >
                      <Ungroup className="w-3.5 h-3.5" />
                      <span>Unwrap</span>
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Duplicate selected node"
                    title="Duplicate (Ctrl+D)"
                    onClick={() => onDuplicateNode(selectedNode.id)}
                    className="studio-ghost-btn w-7 h-7 flex items-center justify-center"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete selected node"
                    title="Delete (Del)"
                    onClick={() => onDeleteNode(selectedNode.id)}
                    className="studio-ghost-btn w-7 h-7 flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <InspectorSection title="Identity">
                <FieldRow label="Label" htmlFor="prop-label">
                  <input
                    id="prop-label"
                    type="text"
                    value={selectedNode.label}
                    onChange={(e) => onUpdateNodeMeta(selectedNode.id, { label: e.target.value })}
                    className="studio-input w-full"
                  />
                </FieldRow>

                <FieldRow label="C++ Var ID" htmlFor="prop-cppvar">
                  <input
                    id="prop-cppvar"
                    type="text"
                    value={selectedNode.cppVarName ?? ''}
                    placeholder="auto-generated"
                    onChange={(e) => onUpdateNodeMeta(selectedNode.id, { cppVarName: e.target.value })}
                    className="studio-input font-mono-tabular w-full"
                  />
                </FieldRow>

                <FieldRow label="Visibility">
                  <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedNode.visible}
                      onChange={(e) => onUpdateNodeMeta(selectedNode.id, { visible: e.target.checked })}
                    />
                    <span style={{ color: 'var(--studio-text-secondary)' }}>Visible in scene & C++</span>
                  </label>
                </FieldRow>
              </InspectorSection>

              {selectedNode.type === 'Window'
                ? renderWindowProperties(selectedNode)
                : renderWidgetProperties(selectedNode)}
            </div>
          ) : (
            <div className="p-6 flex flex-col items-center text-center">
              <p className="text-xs font-semibold" style={{ color: 'var(--studio-text-primary)' }}>
                No element selected
              </p>
              <p className="mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--studio-text-secondary)' }}>
                Click any window or widget on the canvas or in the Hierarchy tree to inspect and edit its properties.
              </p>
              <button
                type="button"
                onClick={onAddWindow}
                className="mt-4 studio-secondary-btn px-3 h-7 text-xs flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Window</span>
              </button>
            </div>
          )
        ) : (
          /* Style Editor Tab */
          <div>
            <InspectorSection title="ImGuiStyle Preset">
              <div className="grid grid-cols-3 gap-1.5">
                {STYLE_PRESETS.map((preset) => {
                  const active = project.style.preset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onApplyStylePreset(preset)}
                      className="h-7 px-2 text-xs font-medium rounded-xs border cursor-pointer transition-colors"
                      style={{
                        backgroundColor: active ? 'var(--studio-accent-subtle)' : 'var(--studio-surface-2)',
                        borderColor: active ? 'var(--studio-accent-primary)' : 'var(--studio-border-subtle)',
                        color: active ? 'var(--studio-text-primary)' : 'var(--studio-text-secondary)',
                      }}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
            </InspectorSection>

            <InspectorSection title="Layout & Spacing">
              <StyleSliderRow
                id="style-winpad-x"
                label="WinPadding X"
                value={project.style.windowPadding.x}
                min={0}
                max={24}
                onChange={(x, transient) =>
                  onUpdateStyleFields({ windowPadding: { ...project.style.windowPadding, x } }, transient)
                }
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-winpad-y"
                label="WinPadding Y"
                value={project.style.windowPadding.y}
                min={0}
                max={24}
                onChange={(y, transient) =>
                  onUpdateStyleFields({ windowPadding: { ...project.style.windowPadding, y } }, transient)
                }
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-framepad-x"
                label="FramePad X"
                value={project.style.framePadding.x}
                min={0}
                max={18}
                onChange={(x, transient) =>
                  onUpdateStyleFields({ framePadding: { ...project.style.framePadding, x } }, transient)
                }
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-framepad-y"
                label="FramePad Y"
                value={project.style.framePadding.y}
                min={0}
                max={14}
                onChange={(y, transient) =>
                  onUpdateStyleFields({ framePadding: { ...project.style.framePadding, y } }, transient)
                }
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-itemsp-x"
                label="ItemSpacing X"
                value={project.style.itemSpacing.x}
                min={0}
                max={24}
                onChange={(x, transient) =>
                  onUpdateStyleFields({ itemSpacing: { ...project.style.itemSpacing, x } }, transient)
                }
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-itemsp-y"
                label="ItemSpacing Y"
                value={project.style.itemSpacing.y}
                min={0}
                max={20}
                onChange={(y, transient) =>
                  onUpdateStyleFields({ itemSpacing: { ...project.style.itemSpacing, y } }, transient)
                }
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-fontsize"
                label="Font Size"
                value={project.style.fontSize}
                min={11}
                max={18}
                onChange={(fontSize, transient) => onUpdateStyleFields({ fontSize }, transient)}
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
            </InspectorSection>

            <InspectorSection title="Rounding, Borders & Alpha">
              <StyleSliderRow
                id="style-winround"
                label="WindowRounding"
                value={project.style.windowRounding}
                min={0}
                max={16}
                onChange={(windowRounding, transient) => onUpdateStyleFields({ windowRounding }, transient)}
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-frameround"
                label="FrameRounding"
                value={project.style.frameRounding}
                min={0}
                max={12}
                onChange={(frameRounding, transient) => onUpdateStyleFields({ frameRounding }, transient)}
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-grabround"
                label="GrabRounding"
                value={project.style.grabRounding}
                min={0}
                max={12}
                onChange={(grabRounding, transient) => onUpdateStyleFields({ grabRounding }, transient)}
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-tabround"
                label="TabRounding"
                value={project.style.tabRounding}
                min={0}
                max={12}
                onChange={(tabRounding, transient) => onUpdateStyleFields({ tabRounding }, transient)}
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-winborder"
                label="WindowBorder"
                value={project.style.windowBorderSize}
                min={0}
                max={3}
                step={0.5}
                onChange={(windowBorderSize, transient) => onUpdateStyleFields({ windowBorderSize }, transient)}
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-frameborder"
                label="FrameBorder"
                value={project.style.frameBorderSize}
                min={0}
                max={3}
                step={0.5}
                onChange={(frameBorderSize, transient) => onUpdateStyleFields({ frameBorderSize }, transient)}
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
              <StyleSliderRow
                id="style-alpha"
                label="Global Alpha"
                value={project.style.alpha}
                min={0.3}
                max={1}
                step={0.01}
                unit=""
                onChange={(alpha, transient) => onUpdateStyleFields({ alpha }, transient)}
                onBeginTransaction={onBeginTransaction}
                onCommitTransaction={onCommitTransaction}
              />
            </InspectorSection>

            <InspectorSection title="ImGuiCol_* Palette">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: 'var(--studio-text-muted)' }}
                />
                <input
                  type="search"
                  aria-label="Filter ImGuiCol color slots"
                  value={colorFilter}
                  onChange={(e) => setColorFilter(e.target.value)}
                  placeholder={`Filter ${IMGUI_COLOR_SLOTS.length} color slots...`}
                  className="studio-input w-full pl-7"
                />
              </div>

              <div className="space-y-2 pt-1">
                {filteredColorSlots.map((slot) => (
                  <FieldRow key={slot} label={slot} htmlFor={`col-${slot}`}>
                    <ColorField
                      id={`col-${slot}`}
                      color={project.style.colors[slot]}
                      onChange={(c, transient) => onUpdateStyleColor(slot, c, transient)}
                      onBeginTransaction={onBeginTransaction}
                      onCommitTransaction={onCommitTransaction}
                    />
                  </FieldRow>
                ))}
                {filteredColorSlots.length === 0 && (
                  <p className="text-xs py-2 text-center" style={{ color: 'var(--studio-text-muted)' }}>
                    No matching ImGuiCol slot.
                  </p>
                )}
              </div>
            </InspectorSection>
          </div>
        )}
      </div>
    </aside>
  );
};
