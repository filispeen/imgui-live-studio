import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { isContainerType, PALETTE_CATALOG } from '../model/defaults';
import type { NodeType, PaletteCategory, ProjectState, SceneNode } from '../model/types';
import { resolveTargetContainerId } from '../store/projectStore';

export interface LeftSidebarProps {
  project: ProjectState;
  onSelect: (id: string) => void;
  onAddNode: (type: NodeType, targetParentId?: string | null) => void;
  onDeleteNode: (id: string) => void;
  onDuplicateNode: (id: string) => void;
  onReorderNode: (id: string, direction: 'up' | 'down') => void;
  onToggleVisibility: (id: string, visible: boolean) => void;
}

const CATEGORIES: readonly PaletteCategory[] = ['Containers', 'Widgets', 'Layout'];

export const LeftSidebar: React.FC<LeftSidebarProps> = ({
  project,
  onSelect,
  onAddNode,
  onDeleteNode,
  onDuplicateNode,
  onReorderNode,
  onToggleVisibility,
}) => {
  const [search, setSearch] = useState('');
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const [activeCategory, setActiveCategory] = useState<PaletteCategory | 'All'>('All');
  const [paletteScrolled, setPaletteScrolled] = useState(false);

  const filteredPalette = useMemo(() => {
    const q = search.trim().toLowerCase();
    return PALETTE_CATALOG.filter((item) => {
      if (activeCategory !== 'All' && item.category !== activeCategory) return false;
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.shortDesc.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [activeCategory, search]);

  const toggleExpand = (id: string) => {
    setCollapsedNodes((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderTreeItem = (nodeId: string, depth: number, siblingIndex: number, siblingCount: number): React.ReactNode => {
    const node: SceneNode | undefined = project.nodes[nodeId];
    if (!node) return null;

    const isSelected = project.selectedId === node.id;
    const isContainer = isContainerType(node.type);
    const hasChildren = node.children.length > 0;
    const isCollapsed = Boolean(collapsedNodes[node.id]);

    return (
      <div
        key={node.id}
        role="treeitem"
        aria-selected={isSelected}
        aria-expanded={isContainer ? !isCollapsed : undefined}
      >
        <div
          className="group flex items-center gap-1 pr-2 h-7 text-xs transition-colors"
          style={{
            paddingLeft: `${8 + depth * 12}px`,
            backgroundColor: isSelected ? 'var(--studio-accent-subtle)' : 'transparent',
            color: !node.visible
              ? 'var(--studio-text-muted)'
              : isSelected
              ? 'var(--studio-text-primary)'
              : 'var(--studio-text-secondary)',
          }}
        >
          {isContainer ? (
            <button
              type="button"
              aria-label={isCollapsed ? `Expand ${node.label}` : `Collapse ${node.label}`}
              onClick={() => toggleExpand(node.id)}
              className="w-4 h-4 flex items-center justify-center shrink-0 cursor-pointer bg-transparent border-0 p-0"
              style={{ color: 'var(--studio-text-muted)' }}
            >
              {hasChildren ? (
                isCollapsed ? (
                  <ChevronRight className="w-3 h-3" />
                ) : (
                  <ChevronDown className="w-3 h-3" />
                )
              ) : (
                <span className="w-3" />
              )}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          <button
            type="button"
            onClick={() => onSelect(node.id)}
            className="flex-1 min-w-0 flex items-center justify-between gap-1.5 text-left bg-transparent border-0 p-0 cursor-pointer"
            style={{ color: 'inherit' }}
          >
            <span className={`truncate ${isSelected ? 'font-semibold' : 'font-normal'} ${!node.visible ? 'line-through' : ''}`}>
              {node.label}
            </span>
            <span
              className={`font-mono-tabular text-[10px] shrink-0 ${
                isSelected ? 'hidden' : 'group-hover:hidden'
              }`}
              style={{ color: 'var(--studio-text-muted)' }}
            >
              {node.type}
            </span>
          </button>

          {/* Compact row actions only taking layout space when selected or hovered */}
          <div
            className={`items-center gap-0.5 shrink-0 ${
              isSelected ? 'flex' : 'hidden group-hover:flex group-focus-within:flex'
            }`}
          >
            <button
              type="button"
              disabled={siblingIndex === 0}
              aria-label={`Move '${node.label}' up`}
              title="Move up"
              onClick={() => onReorderNode(node.id, 'up')}
              className="studio-ghost-btn w-5 h-5 flex items-center justify-center"
            >
              <ArrowUp className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={siblingIndex === siblingCount - 1}
              aria-label={`Move '${node.label}' down`}
              title="Move down"
              onClick={() => onReorderNode(node.id, 'down')}
              className="studio-ghost-btn w-5 h-5 flex items-center justify-center"
            >
              <ArrowDown className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label={node.visible ? `Hide '${node.label}'` : `Show '${node.label}'`}
              title={node.visible ? 'Hide node' : 'Show node'}
              onClick={() => onToggleVisibility(node.id, !node.visible)}
              className="studio-ghost-btn w-5 h-5 flex items-center justify-center"
            >
              {node.visible ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            </button>
            <button
              type="button"
              aria-label={`Duplicate '${node.label}'`}
              title="Duplicate (Ctrl+D)"
              onClick={() => onDuplicateNode(node.id)}
              className="studio-ghost-btn w-5 h-5 flex items-center justify-center"
            >
              <Copy className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label={`Delete '${node.label}'`}
              title="Delete (Del)"
              onClick={() => onDeleteNode(node.id)}
              className="studio-ghost-btn w-5 h-5 flex items-center justify-center"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {isContainer && !isCollapsed && hasChildren && (
          <div role="group">
            {node.children.map((cid, idx) => renderTreeItem(cid, depth + 1, idx, node.children.length))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      className="flex flex-col border-r shrink-0 overflow-hidden"
      style={{
        width: 'var(--sidebar-left-width)',
        backgroundColor: 'var(--studio-surface-1)',
        borderColor: 'var(--studio-border-subtle)',
      }}
      aria-label="Scene Hierarchy and Widget Palette"
    >
      {/* Top half: Hierarchy Tree */}
      <section className="flex flex-col flex-1 min-h-0 border-b" style={{ borderColor: 'var(--studio-border-subtle)' }}>
        <div
          className="flex items-center justify-between px-3 h-9 border-b shrink-0"
          style={{ borderColor: 'var(--studio-border-subtle)' }}
        >
          <h2 className="text-xs font-semibold tracking-tight" style={{ color: 'var(--studio-text-primary)' }}>
            Hierarchy
          </h2>
          <button
            type="button"
            onClick={() => onAddNode('Window')}
            className="studio-ghost-btn h-6 px-2 text-xs flex items-center gap-1 whitespace-nowrap"
          >
            <Plus className="w-3 h-3" />
            <span>Window</span>
          </button>
        </div>

        <div
          role="tree"
          aria-label="ImGui Scene Tree"
          className="flex-1 overflow-y-auto studio-scroll py-1"
        >
          {project.rootWindowIds.length > 0 ? (
            project.rootWindowIds.map((winId, idx) =>
              renderTreeItem(winId, 0, idx, project.rootWindowIds.length),
            )
          ) : (
            <div className="px-3 py-6 text-center text-xs" style={{ color: 'var(--studio-text-muted)' }}>
              No windows in scene.
            </div>
          )}
        </div>
      </section>

      {/* Bottom half: Widget Palette */}
      <section className="flex flex-col flex-1 min-h-0">
        <div
          className="flex flex-col gap-2 px-3 py-2 border-b shrink-0"
          style={{ borderColor: 'var(--studio-border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-tight" style={{ color: 'var(--studio-text-primary)' }}>
              Widget Palette
            </h2>
            <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--studio-text-muted)' }}>
              {filteredPalette.length} items
            </span>
          </div>

          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--studio-text-muted)' }}
            />
            <input
              type="search"
              aria-label="Search widgets"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter widgets..."
              className="studio-input w-full pl-7"
            />
          </div>

          <div className="flex items-center gap-1" role="group" aria-label="Filter palette by category">
            {(['All', ...CATEGORIES] as const).map((cat) => {
              const active = activeCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveCategory(cat)}
                  className="flex-1 h-6 text-[11px] font-medium rounded-xs cursor-pointer transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: active ? 'var(--studio-accent-subtle)' : 'var(--studio-surface-2)',
                    color: active ? 'var(--studio-text-primary)' : 'var(--studio-text-secondary)',
                    border: '1px solid var(--studio-border-subtle)',
                  }}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        <div className="relative flex-1 min-h-0">
          <div
            className="h-full overflow-y-auto studio-scroll px-2 pt-2.5 pb-3 space-y-1.5 scroll-pt-3"
            onScroll={(e) => {
              const scrolled = e.currentTarget.scrollTop > 2;
              if (scrolled !== paletteScrolled) {
                setPaletteScrolled(scrolled);
              }
            }}
          >
            {filteredPalette.map((item) => {
              const canInsert =
                item.type === 'Window' ||
                item.type === 'PopupModal' ||
                resolveTargetContainerId(project, item.type, project.selectedId) !== null;
              const disabledReason =
                item.type === 'TabItem'
                  ? 'Add a TabBar first to insert a TabItem'
                  : item.type === 'Menu'
                  ? 'Add a MenuBar first to insert a Menu'
                  : item.type === 'MenuItem'
                  ? 'Add a Menu first to insert a MenuItem'
                  : item.type === 'MenuBar'
                  ? 'Select a Window, Child, or PopupModal to insert a MenuBar'
                  : 'Add a Window first';
              return (
                <button
                  key={item.type}
                  type="button"
                  disabled={!canInsert}
                  onClick={() => onAddNode(item.type)}
                  title={canInsert ? `Add ${item.label}: ${item.shortDesc}` : disabledReason}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-xs text-left border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  style={{
                    backgroundColor: 'var(--studio-surface-2)',
                    borderColor: 'var(--studio-border-subtle)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium truncate" style={{ color: 'var(--studio-text-primary)' }}>
                      {item.label}
                    </div>
                    <div className="text-[11px] truncate" style={{ color: 'var(--studio-text-muted)' }}>
                      {item.shortDesc}
                    </div>
                  </div>
                  <Plus className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--studio-text-secondary)' }} />
                </button>
              );
            })}
            {filteredPalette.length === 0 && (
              <div className="py-6 text-center text-xs" style={{ color: 'var(--studio-text-muted)' }}>
                No widgets match "{search}".
              </div>
            )}
          </div>
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute top-0 inset-x-0 h-5 transition-opacity duration-150 ${
              paletteScrolled ? 'opacity-100' : 'opacity-0'
            }`}
            style={{
              background: 'linear-gradient(to bottom, var(--studio-surface-1) 0%, transparent 100%)',
              boxShadow: 'inset 0 6px 8px -6px rgba(0, 0, 0, 0.32)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-0 inset-x-0 h-4"
            style={{
              background: 'linear-gradient(to top, var(--studio-surface-1) 0%, transparent 100%)',
            }}
          />
        </div>
      </section>
    </aside>
  );
};
