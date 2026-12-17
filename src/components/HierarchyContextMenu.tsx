import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Box,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Scissors,
  Trash2,
  Ungroup,
} from 'lucide-react';
import type { WidgetType } from '../model/types';
import {
  clampMenuPosition,
  computeSubmenuPosition,
  type HierarchyContextMenuState,
} from '../store/hierarchyNavigation';
import type { WrapContainerType } from '../store/projectStore';

export interface HierarchyContextMenuProps {
  x: number;
  y: number;
  menuState: HierarchyContextMenuState;
  scrollContainerRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onAddWindow: () => void;
  onAddChild: (parentId: string, widgetType: WidgetType) => void;
  onRename: (nodeId: string) => void;
  onDuplicate: (nodeIds: string[]) => void;
  onCopy: (nodeIds: string[]) => void;
  onCut: (nodeIds: string[]) => void;
  onPaste: (targetNodeId: string | null) => void;
  onSetVisible: (nodeIds: string[], visible: boolean) => void;
  onWrap: (nodeIds: string[], containerType: WrapContainerType) => void;
  onUnwrap: (nodeId: string) => void;
  onDelete: (nodeIds: string[]) => void;
}

type ActiveSubmenuKind = 'addChild' | 'wrap' | null;

const ESTIMATED_MENU_WIDTH = 216;
const ESTIMATED_MENU_HEIGHT = 280;
const ESTIMATED_SUBMENU_WIDTH = 196;
const ESTIMATED_SUBMENU_HEIGHT = 240;

interface MenuItemRowProps {
  label: string;
  shortcut?: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  danger?: boolean;
  hasSubmenu?: boolean;
  submenuOpen?: boolean;
  title?: string;
  buttonRef?: React.RefObject<HTMLButtonElement | null>;
  onClick?: () => void;
  onMouseEnter?: () => void;
}

const MenuItemRow: React.FC<MenuItemRowProps> = ({
  label,
  shortcut,
  icon,
  disabled = false,
  danger = false,
  hasSubmenu = false,
  submenuOpen = false,
  title,
  buttonRef,
  onClick,
  onMouseEnter,
}) => (
  <button
    ref={buttonRef}
    type="button"
    role="menuitem"
    disabled={disabled}
    aria-haspopup={hasSubmenu ? 'menu' : undefined}
    aria-expanded={hasSubmenu ? submenuOpen : undefined}
    title={title}
    onClick={onClick}
    onMouseEnter={onMouseEnter}
    className="w-full flex items-center justify-between gap-3 px-2.5 h-7 rounded-xs text-xs text-left border-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
    style={{
      backgroundColor: submenuOpen ? 'var(--studio-accent-subtle)' : 'transparent',
      color: danger && !disabled ? 'var(--studio-error-fg)' : 'var(--studio-text-primary)',
    }}
    onFocus={(e) => {
      if (!disabled && !submenuOpen) {
        e.currentTarget.style.backgroundColor = 'var(--studio-surface-3)';
      }
    }}
    onBlur={(e) => {
      if (!submenuOpen) {
        e.currentTarget.style.backgroundColor = 'transparent';
      }
    }}
    onMouseOver={(e) => {
      if (!disabled && !submenuOpen) {
        e.currentTarget.style.backgroundColor = 'var(--studio-surface-3)';
      }
    }}
    onMouseOut={(e) => {
      if (!submenuOpen) {
        e.currentTarget.style.backgroundColor = 'transparent';
      }
    }}
  >
    <span className="flex items-center gap-2 min-w-0">
      {icon !== undefined && (
        <span
          className="w-3.5 h-3.5 flex items-center justify-center shrink-0"
          style={{
            color: danger && !disabled ? 'var(--studio-error-fg)' : 'var(--studio-text-muted)',
          }}
          aria-hidden="true"
        >
          {icon}
        </span>
      )}
      <span className="truncate">{label}</span>
    </span>
    <span className="flex items-center gap-1 shrink-0">
      {shortcut && (
        <span
          className="font-mono-tabular text-[10px]"
          style={{ color: 'var(--studio-text-muted)' }}
        >
          {shortcut}
        </span>
      )}
      {hasSubmenu && (
        <ChevronRight
          className="w-3 h-3"
          style={{ color: 'var(--studio-text-muted)' }}
          aria-hidden="true"
        />
      )}
    </span>
  </button>
);

const MenuDivider: React.FC = () => (
  <div
    role="separator"
    className="my-1 border-t"
    style={{ borderColor: 'var(--studio-border-subtle)' }}
  />
);

export const HierarchyContextMenu: React.FC<HierarchyContextMenuProps> = ({
  x,
  y,
  menuState,
  scrollContainerRef,
  onClose,
  onAddWindow,
  onAddChild,
  onRename,
  onDuplicate,
  onCopy,
  onCut,
  onPaste,
  onSetVisible,
  onWrap,
  onUnwrap,
  onDelete,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const addChildBtnRef = useRef<HTMLButtonElement | null>(null);
  const wrapBtnRef = useRef<HTMLButtonElement | null>(null);

  const [activeSubmenu, setActiveSubmenu] = useState<ActiveSubmenuKind>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>(() =>
    clampMenuPosition(
      x,
      y,
      ESTIMATED_MENU_WIDTH,
      ESTIMATED_MENU_HEIGHT,
      typeof window !== 'undefined' ? window.innerWidth : 1280,
      typeof window !== 'undefined' ? window.innerHeight : 800,
    ),
  );
  const [submenuPos, setSubmenuPos] = useState<{ left: number; top: number }>({
    left: x + ESTIMATED_MENU_WIDTH,
    top: y,
  });

  // Reset submenu whenever menu anchor coordinates or target change
  useEffect(() => {
    setActiveSubmenu(null);
  }, [x, y, menuState.targetNodeId, menuState.mode]);

  // Measure actual main menu bounds and clamp inside viewport
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const clamped = clampMenuPosition(
      x,
      y,
      rect.width || ESTIMATED_MENU_WIDTH,
      rect.height || ESTIMATED_MENU_HEIGHT,
      window.innerWidth,
      window.innerHeight,
    );
    setMenuPos(clamped);
  }, [x, y, menuState.mode, menuState.targetNodeId, menuState.selectedIds.length]);

  // Measure active submenu bounds and clamp/flip beside trigger item
  useLayoutEffect(() => {
    if (!activeSubmenu) return;
    const triggerEl =
      activeSubmenu === 'addChild' ? addChildBtnRef.current : wrapBtnRef.current;
    const subEl = submenuRef.current;
    if (!triggerEl || !subEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const menuRect = menuRef.current?.getBoundingClientRect() ?? triggerRect;
    const subRect = subEl.getBoundingClientRect();

    const pos = computeSubmenuPosition(
      {
        left: menuRect.left,
        right: menuRect.right,
        top: triggerRect.top,
      },
      subRect.width || ESTIMATED_SUBMENU_WIDTH,
      subRect.height || ESTIMATED_SUBMENU_HEIGHT,
      window.innerWidth,
      window.innerHeight,
    );
    setSubmenuPos({ left: pos.left, top: pos.top });
  }, [activeSubmenu, menuPos.left, menuPos.top]);

  // Global dismissal listeners with guaranteed cleanup
  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        (menuRef.current && target && menuRef.current.contains(target)) ||
        (submenuRef.current && target && submenuRef.current.contains(target))
      ) {
        return;
      }
      onClose();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    const handleClose = () => {
      onClose();
    };

    const scrollEl = scrollContainerRef.current;

    document.addEventListener('mousedown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleClose);
    scrollEl?.addEventListener('scroll', handleClose, { passive: true });

    return () => {
      document.removeEventListener('mousedown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleClose);
      scrollEl?.removeEventListener('scroll', handleClose);
    };
  }, [onClose, scrollContainerRef]);

  const runAndClose = useCallback(
    (action: () => void) => {
      action();
      onClose();
    },
    [onClose],
  );

  const editModeHint = menuState.isEditMode
    ? undefined
    : 'Switch to Edit Mode to modify scene';

  return (
    <>
      <div
        ref={menuRef}
        role="menu"
        aria-label="Hierarchy context menu"
        data-testid="hierarchy-context-menu"
        onContextMenu={(e) => e.preventDefault()}
        className="fixed z-50 min-w-[208px] max-w-[248px] p-1 rounded-sm border shadow-xl select-none"
        style={{
          left: `${menuPos.left}px`,
          top: `${menuPos.top}px`,
          backgroundColor: 'var(--studio-surface-2)',
          borderColor: 'var(--studio-border-strong)',
        }}
      >
        {menuState.mode === 'empty' && (
          <>
            <MenuItemRow
              label="Add Window"
              icon={<Plus className="w-3.5 h-3.5" />}
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(onAddWindow)}
            />
            <MenuItemRow
              label="Paste"
              shortcut="Ctrl+V"
              icon={<ClipboardPaste className="w-3.5 h-3.5" />}
              disabled={!menuState.canPaste}
              title={
                !menuState.isEditMode
                  ? editModeHint
                  : !menuState.canPaste
                  ? 'Clipboard is empty or incompatible'
                  : undefined
              }
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onPaste(null))}
            />
          </>
        )}

        {menuState.mode === 'single' && menuState.targetNodeId && (
          <>
            {menuState.canAddChild && (
              <>
                <MenuItemRow
                  buttonRef={addChildBtnRef}
                  label="Add Child"
                  icon={<Plus className="w-3.5 h-3.5" />}
                  hasSubmenu
                  submenuOpen={activeSubmenu === 'addChild'}
                  onMouseEnter={() => setActiveSubmenu('addChild')}
                  onClick={() =>
                    setActiveSubmenu((prev) => (prev === 'addChild' ? null : 'addChild'))
                  }
                />
                <MenuDivider />
              </>
            )}

            <MenuItemRow
              label="Rename"
              shortcut="F2"
              icon={<Pencil className="w-3.5 h-3.5" />}
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onRename(menuState.targetNodeId!))}
            />
            <MenuItemRow
              label="Duplicate"
              shortcut="Ctrl+D"
              icon={<Copy className="w-3.5 h-3.5" />}
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onDuplicate(menuState.selectedIds))}
            />

            <MenuDivider />

            <MenuItemRow
              label="Copy"
              shortcut="Ctrl+C"
              icon={<Copy className="w-3.5 h-3.5" />}
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onCopy(menuState.selectedIds))}
            />
            <MenuItemRow
              label="Cut"
              shortcut="Ctrl+X"
              icon={<Scissors className="w-3.5 h-3.5" />}
              disabled={!menuState.canCut}
              title={editModeHint}
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onCut(menuState.selectedIds))}
            />
            <MenuItemRow
              label="Paste"
              shortcut="Ctrl+V"
              icon={<ClipboardPaste className="w-3.5 h-3.5" />}
              disabled={!menuState.canPaste}
              title={
                !menuState.isEditMode
                  ? editModeHint
                  : !menuState.canPaste
                  ? 'Clipboard is empty or incompatible with this target'
                  : undefined
              }
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onPaste(menuState.targetNodeId))}
            />

            <MenuDivider />

            {menuState.visibilityLabel && menuState.visibilityAction && (
              <MenuItemRow
                label={menuState.visibilityLabel}
                icon={
                  menuState.visibilityAction === 'hide' ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )
                }
                onMouseEnter={() => setActiveSubmenu(null)}
                onClick={() =>
                  runAndClose(() =>
                    onSetVisible(
                      menuState.selectedIds,
                      menuState.visibilityAction === 'show',
                    ),
                  )
                }
              />
            )}

            <MenuItemRow
              buttonRef={wrapBtnRef}
              label="Wrap in"
              icon={<Box className="w-3.5 h-3.5" />}
              disabled={!menuState.canWrapAny}
              hasSubmenu
              submenuOpen={activeSubmenu === 'wrap'}
              title={
                !menuState.canWrapAny
                  ? 'This node cannot be wrapped in a container'
                  : undefined
              }
              onMouseEnter={() => {
                if (menuState.canWrapAny) {
                  setActiveSubmenu('wrap');
                } else {
                  setActiveSubmenu(null);
                }
              }}
              onClick={() => {
                if (menuState.canWrapAny) {
                  setActiveSubmenu((prev) => (prev === 'wrap' ? null : 'wrap'));
                }
              }}
            />

            <MenuItemRow
              label="Unwrap"
              icon={<Ungroup className="w-3.5 h-3.5" />}
              disabled={!menuState.canUnwrap}
              title={
                !menuState.canUnwrap
                  ? 'Only nested containers whose children fit the parent can be unwrapped'
                  : undefined
              }
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onUnwrap(menuState.targetNodeId!))}
            />

            <MenuDivider />

            <MenuItemRow
              label="Delete"
              shortcut="Del"
              icon={<Trash2 className="w-3.5 h-3.5" />}
              danger
              disabled={!menuState.canDelete}
              title={editModeHint}
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onDelete(menuState.selectedIds))}
            />
          </>
        )}

        {menuState.mode === 'multi' && (
          <>
            {menuState.headerLabel && (
              <div
                data-testid="hierarchy-context-menu-header"
                className="px-2.5 py-1 text-[11px] font-semibold font-mono-tabular"
                style={{ color: 'var(--studio-text-muted)' }}
              >
                {menuState.headerLabel}
              </div>
            )}
            <MenuDivider />

            <MenuItemRow
              label={`Duplicate (${menuState.selectedIds.length})`}
              shortcut="Ctrl+D"
              icon={<Copy className="w-3.5 h-3.5" />}
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onDuplicate(menuState.selectedIds))}
            />
            <MenuItemRow
              label="Copy"
              shortcut="Ctrl+C"
              icon={<Copy className="w-3.5 h-3.5" />}
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onCopy(menuState.selectedIds))}
            />
            <MenuItemRow
              label="Cut"
              shortcut="Ctrl+X"
              icon={<Scissors className="w-3.5 h-3.5" />}
              disabled={!menuState.canCut}
              title={editModeHint}
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onCut(menuState.selectedIds))}
            />

            <MenuDivider />

            {menuState.visibilityLabel && menuState.visibilityAction && (
              <MenuItemRow
                label={menuState.visibilityLabel}
                icon={
                  menuState.visibilityAction === 'hide' ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )
                }
                onMouseEnter={() => setActiveSubmenu(null)}
                onClick={() =>
                  runAndClose(() =>
                    onSetVisible(
                      menuState.selectedIds,
                      menuState.visibilityAction === 'show',
                    ),
                  )
                }
              />
            )}

            <MenuItemRow
              buttonRef={wrapBtnRef}
              label="Wrap in"
              icon={<Box className="w-3.5 h-3.5" />}
              disabled={!menuState.canWrapAny}
              hasSubmenu
              submenuOpen={activeSubmenu === 'wrap'}
              title={
                !menuState.canWrapAny
                  ? 'Select sibling widgets sharing the same parent to wrap'
                  : undefined
              }
              onMouseEnter={() => {
                if (menuState.canWrapAny) {
                  setActiveSubmenu('wrap');
                } else {
                  setActiveSubmenu(null);
                }
              }}
              onClick={() => {
                if (menuState.canWrapAny) {
                  setActiveSubmenu((prev) => (prev === 'wrap' ? null : 'wrap'));
                }
              }}
            />

            <MenuDivider />

            <MenuItemRow
              label={`Delete (${menuState.selectedIds.length})`}
              shortcut="Del"
              icon={<Trash2 className="w-3.5 h-3.5" />}
              danger
              disabled={!menuState.canDelete}
              title={editModeHint}
              onMouseEnter={() => setActiveSubmenu(null)}
              onClick={() => runAndClose(() => onDelete(menuState.selectedIds))}
            />
          </>
        )}
      </div>

      {/* Add Child Submenu */}
      {activeSubmenu === 'addChild' &&
        menuState.mode === 'single' &&
        menuState.targetNodeId &&
        menuState.canAddChild && (
          <div
            ref={submenuRef}
            role="menu"
            aria-label="Add Child"
            data-testid="hierarchy-context-submenu-add-child"
            onContextMenu={(e) => e.preventDefault()}
            className="fixed z-50 min-w-[188px] max-w-[236px] p-1 rounded-sm border shadow-xl overflow-y-auto studio-scroll select-none"
            style={{
              left: `${submenuPos.left}px`,
              top: `${submenuPos.top}px`,
              maxHeight: 'min(360px, calc(100vh - 16px))',
              backgroundColor: 'var(--studio-surface-2)',
              borderColor: 'var(--studio-border-strong)',
            }}
          >
            {menuState.addChildGroups.map((group, groupIdx) => (
              <div key={group.category}>
                {groupIdx > 0 && <MenuDivider />}
                <div
                  className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider"
                  style={{ color: 'var(--studio-text-muted)' }}
                >
                  {group.category}
                </div>
                {group.items.map((item) => (
                  <MenuItemRow
                    key={item.type}
                    label={item.label}
                    onClick={() => {
                      if (item.type !== 'Window') {
                        runAndClose(() =>
                          onAddChild(menuState.targetNodeId!, item.type as WidgetType),
                        );
                      }
                    }}
                  />
                ))}
              </div>
            ))}
          </div>
        )}

      {/* Wrap In Submenu */}
      {activeSubmenu === 'wrap' && menuState.canWrapAny && (
        <div
          ref={submenuRef}
          role="menu"
          aria-label="Wrap in"
          data-testid="hierarchy-context-submenu-wrap"
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-50 min-w-[172px] p-1 rounded-sm border shadow-xl select-none"
          style={{
            left: `${submenuPos.left}px`,
            top: `${submenuPos.top}px`,
            backgroundColor: 'var(--studio-surface-2)',
            borderColor: 'var(--studio-border-strong)',
          }}
        >
          {menuState.wrapOptions.map((opt) => (
            <MenuItemRow
              key={opt.containerType}
              label={opt.containerType}
              icon={<Box className="w-3.5 h-3.5" />}
              disabled={!opt.enabled}
              onClick={() =>
                runAndClose(() => onWrap(menuState.selectedIds, opt.containerType))
              }
            />
          ))}
        </div>
      )}
    </>
  );
};
