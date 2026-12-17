import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import {
  type CodeGeneratorOptions,
  DEFAULT_CODE_OPTIONS,
  type ExportLanguage,
  generateCode,
  getExportLanguageMeta,
} from './codegen';
import {
  findLineRangeByNodeId,
  findNodeIdByLine,
} from './codeSync/sourceMap';
import {
  LiveCodeSyncController,
  type LiveCodeSyncSnapshot,
} from './codeSync/syncController';
import { CodeDrawer, type CodeDrawerLayout } from './components/CodeDrawer';
import type { ScrollToLineRequest } from './components/LiveCodeEditor';
import {
  ImportCppDialog,
  JsonProjectDialog,
  ResetConfirmDialog,
  TemplatesDialog,
} from './components/Dialogs';
import {
  LeftSidebar,
  type RenameRequest,
  type SelectionClickModifiers,
} from './components/LeftSidebar';
import { RightInspector } from './components/RightInspector';
import { TopToolbar } from './components/TopToolbar';
import { createEmptyProjectState, isContainerType } from './model/defaults';
import type { ProjectState } from './model/types';
import { createEmptyRuntimeState, type ImGuiRuntimeState } from './renderer/runtimeState';
import { ViewportCanvas } from './renderer/ViewportCanvas';
import {
  type CodePanelPreferences,
  exportProjectJsonString,
  loadSavedCodePanelPreferences,
  loadSavedProject,
  loadSavedStudioTheme,
  saveCodePanelPreferences,
  saveProjectToStorage,
  saveStudioTheme,
  type StudioTheme,
} from './storage/persistence';
import {
  fetchMcpServerStatus,
  type McpServerStatus,
  subscribeToMcpBridge,
} from './mcp/bridgeClient';
import { isTauriRuntime, saveCodeFile, saveJsonFile } from './platform/runtime';
import {
  type ClipboardPayload,
  createClipboardPayload,
  createHistoryState,
  historyReducer,
  pasteNodesIntoProject,
} from './store/projectStore';
import { computeBatchReorderPlan } from './store/hierarchyNavigation';
import {
  flattenVisibleTreeIds,
  pruneSelectionToProject,
  resolveHoverTargets,
  resolveSelectionClick,
  type SelectionState,
} from './store/selection';
import { buildDebugTelemetryTemplate, type ProjectTemplate } from './templates/presets';

interface ToastMessage {
  id: number;
  kind: 'info' | 'warning' | 'success';
  text: string;
}

function createBootState(): { project: ProjectState; warning?: string } {
  const loaded = loadSavedProject();
  if (loaded.project) {
    return { project: loaded.project };
  }
  return {
    project: buildDebugTelemetryTemplate(),
    warning: loaded.warning,
  };
}

export default function App() {
  const bootRef = useRef<{ project: ProjectState; warning?: string } | null>(null);
  if (bootRef.current === null) {
    bootRef.current = createBootState();
  }

  const [history, dispatch] = useReducer(
    historyReducer,
    bootRef.current.project,
    createHistoryState,
  );
  const project = history.present;

  const [studioTheme, setStudioTheme] = useState<StudioTheme>(() => loadSavedStudioTheme());
  const [runtime, setRuntime] = useState<ImGuiRuntimeState>(() => createEmptyRuntimeState());
  const [codeDrawerOpen, setCodeDrawerOpen] = useState(true);
  const [exportLanguage, setExportLanguage] = useState<ExportLanguage>('cpp');
  const [codeOptions, setCodeOptions] = useState<CodeGeneratorOptions>(DEFAULT_CODE_OPTIONS);
  const [leftSidebarOpen, setLeftSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [rightSidebarOpen, setRightSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1120 : true,
  );
  const [importCppOpen, setImportCppOpen] = useState(false);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [jsonDialogOpen, setJsonDialogOpen] = useState(false);
  const [resetDialogOpen, setResetDialogOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [mcpStatus, setMcpStatus] = useState<McpServerStatus | null>(null);
  const [codePanelPrefs, setCodePanelPrefs] = useState<CodePanelPreferences>(() =>
    loadSavedCodePanelPreferences(),
  );
  const [canUseRightSplit, setCanUseRightSplit] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 960 : true,
  );
  const [activeCursorLine, setActiveCursorLine] = useState<number | null>(null);
  const [editorFocused, setEditorFocused] = useState(false);
  const [scrollToLineRequest, setScrollToLineRequest] = useState<ScrollToLineRequest | null>(null);
  const [selectionState, setSelectionState] = useState<{
    selectedIds: string[];
    anchorId: string | null;
  }>(() => {
    const initialId = bootRef.current!.project.selectedId;
    return {
      selectedIds: initialId ? [initialId] : [],
      anchorId: initialId,
    };
  });
  const [renameRequest, setRenameRequest] = useState<RenameRequest | null>(null);
  const [clipboard, setClipboard] = useState<ClipboardPayload | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);

  const hoverTargets = useMemo(
    () => resolveHoverTargets(project.nodes, hoveredNodeId),
    [project.nodes, hoveredNodeId],
  );

  // Clear stale transient hover state if the hovered node is deleted or replaced
  useEffect(() => {
    if (hoveredNodeId !== null && !project.nodes[hoveredNodeId]) {
      setHoveredNodeId(null);
    }
  }, [hoveredNodeId, project.nodes]);

  const projectRef = useRef<ProjectState>(project);
  projectRef.current = project;
  const clipboardRef = useRef<ClipboardPayload | null>(null);
  clipboardRef.current = clipboard;
  const visibleTreeOrderRef = useRef<string[]>([]);
  const renameSeqRef = useRef(0);
  const lastConsumedBatchRef = useRef<string[] | undefined>(undefined);

  const reconciledSelection = useMemo(() => {
    const batchIds = history.lastBatchCreatedIds;
    if (
      batchIds &&
      batchIds.length > 0 &&
      batchIds !== lastConsumedBatchRef.current
    ) {
      const validBatch = batchIds.filter((id) => Boolean(project.nodes[id]));
      if (validBatch.length > 0) {
        return {
          selectedIds: validBatch,
          primaryId: validBatch[validBatch.length - 1],
          anchorId: validBatch[0],
        };
      }
    }
    return pruneSelectionToProject(
      project,
      selectionState.selectedIds,
      selectionState.anchorId,
    );
  }, [history.lastBatchCreatedIds, project, selectionState.anchorId, selectionState.selectedIds]);

  const selectedIds = reconciledSelection.selectedIds;
  const selectionAnchorId = reconciledSelection.anchorId;

  // Keep internal selection state synchronized after batch creations or Undo/Redo/delete
  useEffect(() => {
    if (history.lastBatchCreatedIds && history.lastBatchCreatedIds !== lastConsumedBatchRef.current) {
      lastConsumedBatchRef.current = history.lastBatchCreatedIds;
    }
    const sameIds =
      selectionState.selectedIds.length === reconciledSelection.selectedIds.length &&
      selectionState.selectedIds.every((id, idx) => id === reconciledSelection.selectedIds[idx]);
    if (!sameIds || selectionState.anchorId !== reconciledSelection.anchorId) {
      setSelectionState({
        selectedIds: reconciledSelection.selectedIds,
        anchorId: reconciledSelection.anchorId,
      });
    }
  }, [
    history.lastBatchCreatedIds,
    reconciledSelection.anchorId,
    reconciledSelection.selectedIds,
    selectionState.anchorId,
    selectionState.selectedIds,
  ]);

  const handleSelectNode = useCallback(
    (
      clickedId: string | null,
      modifiers?: SelectionClickModifiers,
      explicitVisibleOrder?: string[],
    ) => {
      if (!clickedId) {
        setSelectionState({ selectedIds: [], anchorId: null });
        dispatch({ type: 'SELECT_NODE', nodeId: null });
        return;
      }

      const visibleOrder =
        explicitVisibleOrder && explicitVisibleOrder.length > 0
          ? explicitVisibleOrder
          : visibleTreeOrderRef.current.length > 0
          ? visibleTreeOrderRef.current
          : flattenVisibleTreeIds(projectRef.current, {});

      const resolved = resolveSelectionClick({
        project: projectRef.current,
        currentSelectedIds: selectedIds,
        anchorId: selectionAnchorId,
        clickedId,
        ctrlOrMeta: Boolean(modifiers?.ctrlOrMeta),
        shift: Boolean(modifiers?.shift),
        visibleOrderedIds: visibleOrder,
      });

      setSelectionState({
        selectedIds: resolved.selectedIds,
        anchorId: resolved.anchorId,
      });
      dispatch({ type: 'SELECT_NODE', nodeId: resolved.primaryId });
    },
    [selectedIds, selectionAnchorId],
  );

  const handleApplySelectionState = useCallback((next: SelectionState) => {
    setSelectionState({
      selectedIds: next.selectedIds,
      anchorId: next.anchorId,
    });
    dispatch({ type: 'SELECT_NODE', nodeId: next.primaryId });
  }, []);

  const handleReorderSelection = useCallback(
    (nodeIds: string[], direction: 'up' | 'down') => {
      const plan = computeBatchReorderPlan(projectRef.current, nodeIds, direction);
      if (plan.kind === 'single') {
        dispatch({ type: 'REORDER_NODE', nodeId: plan.nodeId, direction: plan.direction });
      } else if (plan.kind === 'group') {
        dispatch({
          type: 'MOVE_NODES',
          nodeIds: plan.nodeIds,
          targetParentId: plan.targetParentId,
          targetIndex: plan.targetIndex,
        });
      }
    },
    [],
  );

  const handleVisibleTreeOrderChange = useCallback((ids: string[]) => {
    visibleTreeOrderRef.current = ids;
  }, []);

  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const codeResizeRef = useRef<{
    layout: CodeDrawerLayout;
    startX: number;
    startY: number;
    startSize: number;
  } | null>(null);
  const scrollReqIdRef = useRef(0);
  const prevSelectedIdRef = useRef<string | null>(project.selectedId);

  const syncControllerRef = useRef<LiveCodeSyncController | null>(null);
  if (syncControllerRef.current === null) {
    syncControllerRef.current = new LiveCodeSyncController({
      initialProject: bootRef.current.project,
      initialCodeOptions: DEFAULT_CODE_OPTIONS,
      debounceMs: 200,
      sessionIdleMs: 3000,
      getProject: () => projectRef.current,
      onApplyLiveProject: (syncedProject, sessionId) => {
        dispatch({ type: 'APPLY_LIVE_CODE_SYNC', project: syncedProject, sessionId });
      },
      onStateChange: (nextSnapshot) => {
        setSyncState(nextSnapshot);
      },
    });
  }
  const [syncState, setSyncState] = useState<LiveCodeSyncSnapshot>(() =>
    syncControllerRef.current!.getSnapshot(),
  );

  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, kind: ToastMessage['kind'] = 'info') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: Date.now(), kind, text });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3200);
  }, []);

  const handleCopyNodes = useCallback(
    (nodeIds: string[]) => {
      if (nodeIds.length === 0) return;
      const payload = createClipboardPayload(projectRef.current, nodeIds);
      if (!payload) return;
      clipboardRef.current = payload;
      setClipboard(payload);
      const count = payload.rootIds.length;
      showToast(`Copied ${count} item${count === 1 ? '' : 's'}`, 'info');
    },
    [showToast],
  );

  const handleCutNodes = useCallback(
    (nodeIds: string[]) => {
      if (projectRef.current.viewport.mode !== 'edit' || nodeIds.length === 0) return;
      const payload = createClipboardPayload(projectRef.current, nodeIds);
      if (!payload) return;
      clipboardRef.current = payload;
      setClipboard(payload);
      dispatch({ type: 'DELETE_NODES', nodeIds });
      const count = payload.rootIds.length;
      showToast(`Cut ${count} item${count === 1 ? '' : 's'}`, 'info');
    },
    [showToast],
  );

  const handlePasteNodes = useCallback(
    (targetNodeId?: string | null) => {
      if (projectRef.current.viewport.mode !== 'edit') return;
      const payload = clipboardRef.current;
      if (!payload || payload.rootIds.length === 0) {
        showToast('Clipboard is empty', 'info');
        return;
      }

      const currentProject = projectRef.current;
      let targetParentId: string | null | undefined = undefined;
      let insertIndex: number | undefined = undefined;

      if (typeof targetNodeId === 'string' && currentProject.nodes[targetNodeId]) {
        const targetNode = currentProject.nodes[targetNodeId];
        const isWindowPayload =
          payload.isRootWindowPayload &&
          payload.rootIds.some((id) => payload.nodes[id]?.type === 'Window');

        if (isWindowPayload) {
          const rootIdx = currentProject.rootWindowIds.indexOf(targetNodeId);
          insertIndex = rootIdx >= 0 ? rootIdx + 1 : undefined;
        } else if (isContainerType(targetNode.type)) {
          targetParentId = targetNode.id;
        } else if (targetNode.type !== 'Window' && targetNode.parentId !== '') {
          const parent = currentProject.nodes[targetNode.parentId];
          if (parent) {
            targetParentId = parent.id;
            const siblingIdx = parent.children.indexOf(targetNode.id);
            insertIndex = siblingIdx >= 0 ? siblingIdx + 1 : undefined;
          }
        }
      }

      const preview = pasteNodesIntoProject(
        currentProject,
        payload,
        targetParentId,
        insertIndex,
      );
      if (preview.pastedIds.length === 0) {
        showToast('Cannot paste clipboard items into the selected container', 'warning');
        return;
      }

      dispatch({
        type: 'PASTE_NODES',
        payload,
        targetParentId,
        insertIndex,
      });
      const count = preview.pastedIds.length;
      showToast(`Pasted ${count} item${count === 1 ? '' : 's'}`, 'success');
    },
    [showToast],
  );

  // Show boot warning once if saved localStorage was invalid
  useEffect(() => {
    if (bootRef.current?.warning) {
      showToast(bootRef.current.warning, 'warning');
    }
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [showToast]);

  // Connect local MCP bridge and fetch server status when running in Tauri desktop runtime
  useEffect(() => {
    if (!isTauriRuntime()) {
      return;
    }

    let disposed = false;
    let unlisten: (() => void) | null = null;

    fetchMcpServerStatus()
      .then((status) => {
        if (!disposed && status) {
          setMcpStatus(status);
          if (!status.active && status.error) {
            showToast(status.error, 'warning');
          }
        }
      })
      .catch(() => {
        if (!disposed) {
          setMcpStatus({
            active: false,
            port: 4317,
            url: 'http://127.0.0.1:4317/mcp',
            healthUrl: 'http://127.0.0.1:4317/health',
            error: 'Unable to query local MCP server status.',
          });
        }
      });

    subscribeToMcpBridge(
      () => projectRef.current,
      dispatch,
      () => setRuntime(createEmptyRuntimeState()),
    )
      .then((cleanup) => {
        if (disposed) {
          cleanup();
        } else {
          unlisten = cleanup;
        }
      })
      .catch(() => {
        // Ignore event subscription errors outside desktop runtime
      });

    return () => {
      disposed = true;
      if (unlisten) {
        unlisten();
      }
    };
  }, [showToast]);

  // Sync Studio theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (studioTheme === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.add('light');
      root.classList.remove('dark');
    }
    saveStudioTheme(studioTheme);
  }, [studioTheme]);

  // Debounced autosave to localStorage with cleanup
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const result = saveProjectToStorage(project);
      if (!result.ok && result.error) {
        showToast(result.error, 'warning');
      }
    }, 400);

    return () => {
      window.clearTimeout(timer);
    };
  }, [project, showToast]);

  // Activate & cleanly dispose LiveCodeSyncController timers (React 19 StrictMode safe)
  useEffect(() => {
    const controller = syncControllerRef.current;
    if (!controller) return;
    controller.activate();
    return () => {
      controller.dispose();
    };
  }, []);

  // Forward external project or code-option changes to LiveCodeSyncController
  useEffect(() => {
    syncControllerRef.current?.handleProjectOrOptionsChange(project, codeOptions);
  }, [project, codeOptions]);

  // Persist code panel layout and dimensions to localStorage
  useEffect(() => {
    saveCodePanelPreferences(codePanelPrefs);
  }, [codePanelPrefs]);

  // Auto-scroll code editor to selected Canvas/Tree node when editor is not focused
  useEffect(() => {
    const prevId = prevSelectedIdRef.current;
    prevSelectedIdRef.current = project.selectedId;
    if (
      !project.selectedId ||
      project.selectedId === prevId ||
      editorFocused ||
      exportLanguage !== 'cpp' ||
      !codeDrawerOpen
    ) {
      return;
    }
    const range = findLineRangeByNodeId(syncState.sourceMap, project.selectedId);
    if (range) {
      scrollReqIdRef.current += 1;
      setScrollToLineRequest({ line: range.startLine, seq: scrollReqIdRef.current });
    }
  }, [codeDrawerOpen, editorFocused, exportLanguage, project.selectedId, syncState.sourceMap]);

  // Auto-collapse/expand sidebars cleanly and degrade Right Split < 960px on resize
  useEffect(() => {
    let prevWidth = window.innerWidth;
    const handleResize = () => {
      const nextWidth = window.innerWidth;
      setCanUseRightSplit(nextWidth >= 960);
      if (prevWidth >= 1024 && nextWidth < 1024) {
        setLeftSidebarOpen(false);
        setRightSidebarOpen(false);
      } else if (prevWidth < 1024 && nextWidth >= 1024) {
        setLeftSidebarOpen(true);
        setRightSidebarOpen(nextWidth >= 1120);
      }
      prevWidth = nextWidth;
    };
    window.addEventListener('resize', handleResize);
    return () => {
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  // Drag resize listeners for CodeDrawer (Bottom height & Right Split width)
  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const session = codeResizeRef.current;
      if (!session) return;
      const container = workspaceRef.current;

      if (session.layout === 'right') {
        const containerWidth = container ? container.clientWidth : window.innerWidth;
        const maxW = Math.max(280, Math.floor(containerWidth * 0.6));
        const nextW = Math.max(280, Math.min(maxW, Math.round(session.startSize - (e.clientX - session.startX))));
        setCodePanelPrefs((prev) => (prev.rightWidth === nextW ? prev : { ...prev, rightWidth: nextW }));
      } else {
        const containerHeight = container ? container.clientHeight : window.innerHeight;
        const maxH = Math.max(160, Math.floor(containerHeight * 0.7));
        const nextH = Math.max(160, Math.min(maxH, Math.round(session.startSize - (e.clientY - session.startY))));
        setCodePanelPrefs((prev) =>
          prev.bottomHeight === nextH ? prev : { ...prev, bottomHeight: nextH },
        );
      }
    };

    const handlePointerUp = () => {
      if (!codeResizeRef.current) return;
      codeResizeRef.current = null;
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, []);

  // Global keyboard shortcuts with clean teardown
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isFormField = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable),
      );

      if (importCppOpen || templatesOpen || jsonDialogOpen || resetDialogOpen) return;

      const isMod = e.metaKey || e.ctrlKey;
      const keyLower = e.key.toLowerCase();

      if (isMod && keyLower === 'z') {
        if (isFormField) return;
        e.preventDefault();
        if (e.shiftKey) {
          dispatch({ type: 'REDO' });
        } else {
          dispatch({ type: 'UNDO' });
        }
        return;
      }

      if (isMod && keyLower === 'y') {
        if (isFormField) return;
        e.preventDefault();
        dispatch({ type: 'REDO' });
        return;
      }

      if (isMod && keyLower === 'c') {
        if (isFormField) return;
        const activeTextSel = window.getSelection()?.toString() ?? '';
        if (activeTextSel.length > 0) return;
        if (selectedIds.length === 0) return;
        e.preventDefault();
        handleCopyNodes(selectedIds);
        return;
      }

      if (isMod && keyLower === 'x') {
        if (isFormField) return;
        if (project.viewport.mode !== 'edit' || selectedIds.length === 0) return;
        e.preventDefault();
        handleCutNodes(selectedIds);
        return;
      }

      if (isMod && keyLower === 'v') {
        if (isFormField) return;
        if (project.viewport.mode !== 'edit') return;
        e.preventDefault();
        handlePasteNodes();
        return;
      }

      if (isMod && keyLower === 'd') {
        if (isFormField) return;
        if (selectedIds.length > 0) {
          e.preventDefault();
          dispatch({ type: 'DUPLICATE_NODES', nodeIds: selectedIds });
        }
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && !isFormField) {
        if (selectedIds.length > 0 && project.viewport.mode === 'edit') {
          e.preventDefault();
          dispatch({ type: 'DELETE_NODES', nodeIds: selectedIds });
        }
        return;
      }

      if (e.key === 'F2' && !isFormField) {
        if (selectedIds.length === 1) {
          e.preventDefault();
          if (!leftSidebarOpen) {
            setLeftSidebarOpen(true);
          }
          renameSeqRef.current += 1;
          setRenameRequest({ nodeId: selectedIds[0], seq: renameSeqRef.current });
        }
        return;
      }

      if (e.key === 'Escape' && !isFormField && !e.defaultPrevented) {
        setSelectionState({ selectedIds: [], anchorId: null });
        dispatch({ type: 'SELECT_NODE', nodeId: null });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    handleCopyNodes,
    handleCutNodes,
    handlePasteNodes,
    importCppOpen,
    jsonDialogOpen,
    leftSidebarOpen,
    project.viewport.mode,
    resetDialogOpen,
    selectedIds,
    templatesOpen,
  ]);

  const nonCppGeneratedCode = useMemo(
    () => (exportLanguage === 'cpp' ? '' : generateCode(project, exportLanguage, codeOptions)),
    [project, exportLanguage, codeOptions],
  );

  const displayedCode = exportLanguage === 'cpp' ? syncState.codeDraft : nonCppGeneratedCode;

  const effectiveCodeLayout: CodeDrawerLayout =
    codePanelPrefs.layout === 'right' && canUseRightSplit ? 'right' : 'bottom';

  const activePanelSize =
    effectiveCodeLayout === 'right' ? codePanelPrefs.rightWidth : codePanelPrefs.bottomHeight;

  const highlightedCodeRange = useMemo(() => {
    if (exportLanguage !== 'cpp' || !project.selectedId) return null;
    return findLineRangeByNodeId(syncState.sourceMap, project.selectedId);
  }, [exportLanguage, project.selectedId, syncState.sourceMap]);

  const codeHighlightedNodeId = useMemo(() => {
    if (
      exportLanguage !== 'cpp' ||
      !codeDrawerOpen ||
      !editorFocused ||
      activeCursorLine === null
    ) {
      return null;
    }
    return findNodeIdByLine(syncState.sourceMap, activeCursorLine);
  }, [activeCursorLine, codeDrawerOpen, editorFocused, exportLanguage, syncState.sourceMap]);

  const handleCodePanelResizeStart = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.stopPropagation();
      codeResizeRef.current = {
        layout: effectiveCodeLayout,
        startX: e.clientX,
        startY: e.clientY,
        startSize: activePanelSize,
      };
      document.body.style.userSelect = 'none';
      document.body.style.cursor = effectiveCodeLayout === 'right' ? 'col-resize' : 'row-resize';
    },
    [activePanelSize, effectiveCodeLayout],
  );

  const handleDownloadCode = useCallback(async () => {
    const langMeta = getExportLanguageMeta(exportLanguage);
    const safeName =
      project.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'imgui_ui';
    const outcome = await saveCodeFile(
      exportLanguage,
      `${safeName}.${langMeta.extension}`,
      displayedCode,
    );
    if (outcome.status === 'saved') {
      showToast(
        outcome.native
          ? `Saved ${langMeta.shortLabel} file to ${outcome.target}`
          : `Downloaded ${outcome.target}`,
        'success',
      );
    } else if (outcome.status === 'error') {
      showToast(outcome.message, 'warning');
    }
  }, [displayedCode, exportLanguage, project.name, showToast]);

  const handleDownloadJson = useCallback(async () => {
    const safeName = project.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'imgui_project';
    const outcome = await saveJsonFile(`${safeName}.json`, exportProjectJsonString(project));
    if (outcome.status === 'saved') {
      showToast(
        outcome.native ? `Saved project JSON to ${outcome.target}` : `Downloaded ${outcome.target}`,
        'success',
      );
    } else if (outcome.status === 'error') {
      showToast(outcome.message, 'warning');
    }
  }, [project, showToast]);

  const handleCopyMcpUrl = useCallback(async () => {
    if (!mcpStatus) return;
    if (!mcpStatus.active && mcpStatus.error) {
      showToast(mcpStatus.error, 'warning');
      return;
    }
    try {
      await navigator.clipboard.writeText(mcpStatus.url);
      showToast(`Copied MCP URL: ${mcpStatus.url}`, 'success');
    } catch {
      showToast(`MCP URL: ${mcpStatus.url}`, 'info');
    }
  }, [mcpStatus, showToast]);

  const handleLoadTemplate = useCallback(
    (tpl: ProjectTemplate) => {
      dispatch({ type: 'LOAD_PROJECT', project: tpl.build() });
      setRuntime(createEmptyRuntimeState());
      showToast(`Loaded template: ${tpl.name}`, 'success');
    },
    [showToast],
  );

  const handleExportPrimaryCta = useCallback(() => {
    setCodeDrawerOpen(true);
    void handleDownloadCode();
  }, [handleDownloadCode]);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden relative">
      {/* Narrow viewport guard (< 768px) */}
      <div
        className="hidden max-[767px]:flex fixed inset-0 z-50 items-center justify-center p-6 text-center"
        style={{ backgroundColor: 'var(--studio-bg-canvas)' }}
      >
        <div
          className="max-w-md p-6 rounded-md border space-y-2"
          style={{
            backgroundColor: 'var(--studio-surface-1)',
            borderColor: 'var(--studio-border-strong)',
          }}
        >
          <div className="flex items-center justify-center gap-2" style={{ color: 'var(--studio-warning-fg)' }}>
            <AlertTriangle className="w-5 h-5" />
            <h1 className="text-base font-semibold" style={{ color: 'var(--studio-text-primary)' }}>
              Wider Viewport Required
            </h1>
          </div>
          <p className="text-xs leading-relaxed" style={{ color: 'var(--studio-text-secondary)' }}>
            ImGui Live Studio is a visual IDE designed for viewports of at least 768px wide. Collapse the sidebars for comfortable editing on 768px–1024px screens.
          </p>
        </div>
      </div>

      {/* Main Desktop IDE Shell */}
      <TopToolbar
        projectName={project.name}
        mode={project.viewport.mode}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
        undoCount={history.past.length}
        redoCount={history.future.length}
        studioTheme={studioTheme}
        exportLanguage={exportLanguage}
        leftSidebarOpen={leftSidebarOpen}
        rightSidebarOpen={rightSidebarOpen}
        mcpStatus={mcpStatus}
        onCopyMcpUrl={handleCopyMcpUrl}
        onProjectNameChange={(name) => dispatch({ type: 'SET_PROJECT_NAME', name })}
        onModeChange={(mode) => dispatch({ type: 'UPDATE_VIEWPORT', patch: { mode } })}
        onUndo={() => dispatch({ type: 'UNDO' })}
        onRedo={() => dispatch({ type: 'REDO' })}
        onToggleLeftSidebar={() => setLeftSidebarOpen((prev) => !prev)}
        onToggleRightSidebar={() => setRightSidebarOpen((prev) => !prev)}
        onOpenImportCpp={() => setImportCppOpen(true)}
        onOpenTemplates={() => setTemplatesOpen(true)}
        onOpenJsonDialog={() => setJsonDialogOpen(true)}
        onOpenResetDialog={() => setResetDialogOpen(true)}
        onToggleStudioTheme={() => setStudioTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
        onExportCode={handleExportPrimaryCta}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        {leftSidebarOpen && (
          <LeftSidebar
            project={project}
            selectedIds={selectedIds}
            selectionAnchorId={selectionAnchorId}
            hoveredId={hoverTargets.hoveredId}
            hoveredParentId={hoverTargets.parentId}
            clipboard={clipboard}
            renameRequest={renameRequest}
            onHoverNode={setHoveredNodeId}
            onSelectNode={(nodeId, modifiers, visibleOrder) =>
              handleSelectNode(nodeId, modifiers, visibleOrder)
            }
            onApplySelectionState={handleApplySelectionState}
            onVisibleTreeOrderChange={handleVisibleTreeOrderChange}
            onAddNode={(nodeType, targetParentId, insertIndex) =>
              dispatch({ type: 'ADD_NODE', nodeType, targetParentId, insertIndex })
            }
            onAddWidgetAt={(widgetType, targetParentId, insertIndex) =>
              dispatch({ type: 'ADD_WIDGET_AT', widgetType, targetParentId, insertIndex })
            }
            onMoveNodes={(nodeIds, targetParentId, targetIndex) =>
              dispatch({ type: 'MOVE_NODES', nodeIds, targetParentId, targetIndex })
            }
            onReorderRootWindow={(nodeId, targetIndex) =>
              dispatch({ type: 'REORDER_ROOT_WINDOW', nodeId, targetIndex })
            }
            onReorderSelection={handleReorderSelection}
            onRenameNode={(nodeId, nextLabel) =>
              dispatch({ type: 'UPDATE_NODE_META', nodeId, patch: { label: nextLabel } })
            }
            onDeleteNode={(nodeId) => dispatch({ type: 'DELETE_NODE', nodeId })}
            onDeleteNodes={(nodeIds) => dispatch({ type: 'DELETE_NODES', nodeIds })}
            onDuplicateNode={(nodeId) => dispatch({ type: 'DUPLICATE_NODE', nodeId })}
            onDuplicateNodes={(nodeIds) => dispatch({ type: 'DUPLICATE_NODES', nodeIds })}
            onReorderNode={(nodeId, direction) => dispatch({ type: 'REORDER_NODE', nodeId, direction })}
            onToggleVisibility={(nodeId, visible) =>
              dispatch({ type: 'UPDATE_NODE_META', nodeId, patch: { visible } })
            }
            onSetNodesVisible={(nodeIds, visible) =>
              dispatch({ type: 'SET_NODES_VISIBLE', nodeIds, visible })
            }
            onCopyNodes={handleCopyNodes}
            onCutNodes={handleCutNodes}
            onPasteNodes={handlePasteNodes}
            onWrapNodes={(nodeIds, containerType) =>
              dispatch({ type: 'WRAP_NODES', nodeIds, containerType })
            }
            onUnwrapNode={(nodeId) => dispatch({ type: 'UNWRAP_NODE', nodeId })}
          />
        )}

        <div
          ref={workspaceRef}
          className={`flex-1 flex ${
            effectiveCodeLayout === 'right' && codeDrawerOpen ? 'flex-row' : 'flex-col'
          } min-w-0 min-h-0 overflow-hidden`}
        >
          <ViewportCanvas
            project={project}
            selectedIds={selectedIds}
            runtime={runtime}
            codeHighlightedNodeId={codeHighlightedNodeId}
            hoveredId={hoverTargets.hoveredId}
            hoveredParentId={hoverTargets.parentId}
            onHoverNode={setHoveredNodeId}
            onSelect={(nodeId, modifiers) => handleSelectNode(nodeId, modifiers)}
            onBeginTransaction={() => dispatch({ type: 'BEGIN_TRANSACTION' })}
            onCommitTransaction={() => dispatch({ type: 'COMMIT_TRANSACTION' })}
            onMoveWindow={(nodeId, pos) =>
              dispatch({ type: 'UPDATE_WINDOW', nodeId, patch: { pos }, transient: true })
            }
            onResizeWindow={(nodeId, size) =>
              dispatch({ type: 'UPDATE_WINDOW', nodeId, patch: { size }, transient: true })
            }
            onToggleCollapse={(nodeId, collapsed) =>
              dispatch({ type: 'UPDATE_WINDOW', nodeId, patch: { collapsed } })
            }
            onToggleSnap={() =>
              dispatch({
                type: 'UPDATE_VIEWPORT',
                patch: { snapToGrid: !project.viewport.snapToGrid },
              })
            }
            onToggleGrid={() =>
              dispatch({
                type: 'UPDATE_VIEWPORT',
                patch: { showGrid: !project.viewport.showGrid },
              })
            }
            onResetViewport={() => dispatch({ type: 'RESET_WINDOWS_IN_VIEW' })}
            onAddWindow={() => dispatch({ type: 'ADD_NODE', nodeType: 'Window' })}
            onResetRuntime={() => {
              setRuntime(createEmptyRuntimeState());
              showToast('Reset interactive runtime widget values', 'info');
            }}
            onUpdateRuntime={setRuntime}
          />

          <CodeDrawer
            code={displayedCode}
            language={exportLanguage}
            options={codeOptions}
            isOpen={codeDrawerOpen}
            onToggleOpen={() => setCodeDrawerOpen((prev) => !prev)}
            onChangeLanguage={setExportLanguage}
            onChangeOptions={(patch) => setCodeOptions((prev) => ({ ...prev, ...patch }))}
            onDownloadCode={handleDownloadCode}
            onNotify={(msg) => showToast(msg, 'success')}
            liveEditEnabled={syncState.liveEditEnabled}
            onToggleLiveEdit={(enabled) => syncControllerRef.current?.setLiveEditEnabled(enabled)}
            syncStatus={syncState.syncStatus}
            diagnostics={syncState.diagnostics}
            sizeExceeded={syncState.sizeExceeded}
            highlightedRange={highlightedCodeRange}
            scrollToLineRequest={scrollToLineRequest}
            hasConflict={syncState.hasConflict}
            onCodeChange={(nextCode) => syncControllerRef.current?.handleUserCodeEdit(nextCode)}
            onManualApply={() => syncControllerRef.current?.applyDraftManually()}
            onResolveConflict={(choice) => syncControllerRef.current?.resolveConflict(choice)}
            onCursorLineChange={setActiveCursorLine}
            onEditorFocusChange={setEditorFocused}
            layout={codePanelPrefs.layout}
            effectiveLayout={effectiveCodeLayout}
            panelSize={activePanelSize}
            canUseRightSplit={canUseRightSplit}
            onChangeLayout={(layout) => setCodePanelPrefs((prev) => ({ ...prev, layout }))}
            onResizeStart={handleCodePanelResizeStart}
          />
        </div>

        {rightSidebarOpen && (
          <RightInspector
            project={project}
            selectedIds={selectedIds}
            onUpdateNodeMeta={(nodeId, patch, transient) =>
              dispatch({ type: 'UPDATE_NODE_META', nodeId, patch, transient })
            }
            onUpdateWindow={(nodeId, patch, transient) =>
              dispatch({ type: 'UPDATE_WINDOW', nodeId, patch, transient })
            }
            onUpdateWidgetProps={(nodeId, patch, transient) =>
              dispatch({ type: 'UPDATE_WIDGET_PROPS', nodeId, patch, transient })
            }
            onSetNodesVisible={(nodeIds, visible) =>
              dispatch({ type: 'SET_NODES_VISIBLE', nodeIds, visible })
            }
            onUpdateNodesWidgetProps={(nodeIds, patch) =>
              dispatch({ type: 'UPDATE_NODES_WIDGET_PROPS', nodeIds, patch })
            }
            onWrapNodes={(nodeIds, containerType) =>
              dispatch({ type: 'WRAP_NODES', nodeIds, containerType })
            }
            onUnwrapNode={(nodeId) => dispatch({ type: 'UNWRAP_NODE', nodeId })}
            onDeleteNode={(nodeId) => dispatch({ type: 'DELETE_NODE', nodeId })}
            onDeleteNodes={(nodeIds) => dispatch({ type: 'DELETE_NODES', nodeIds })}
            onDuplicateNode={(nodeId) => dispatch({ type: 'DUPLICATE_NODE', nodeId })}
            onDuplicateNodes={(nodeIds) => dispatch({ type: 'DUPLICATE_NODES', nodeIds })}
            onAddWindow={() => dispatch({ type: 'ADD_NODE', nodeType: 'Window' })}
            onApplyStylePreset={(preset) => dispatch({ type: 'APPLY_STYLE_PRESET', preset })}
            onUpdateStyleFields={(patch, transient) =>
              dispatch({ type: 'UPDATE_STYLE_FIELDS', patch, transient })
            }
            onUpdateStyleColor={(slot, color, transient) =>
              dispatch({ type: 'UPDATE_STYLE_COLOR', slot, color, transient })
            }
            onBeginTransaction={() => dispatch({ type: 'BEGIN_TRANSACTION' })}
            onCommitTransaction={() => dispatch({ type: 'COMMIT_TRANSACTION' })}
          />
        )}
      </div>

      {/* Native <dialog> Modals */}
      <ImportCppDialog
        open={importCppOpen}
        onClose={() => setImportCppOpen(false)}
        onImportCpp={({ project: imported, mode, applyStyle, warnings }) => {
          dispatch({
            type: mode === 'replace' ? 'IMPORT_CPP_REPLACE' : 'IMPORT_CPP_APPEND',
            project: imported,
            applyStyle,
          });
          setRuntime(createEmptyRuntimeState());
          const warnSuffix =
            warnings.length > 0
              ? ` (${warnings.length} warning${warnings.length > 1 ? 's' : ''} preserved)`
              : '';
          showToast(
            mode === 'replace'
              ? `Imported C++ project "${imported.name}"${warnSuffix}`
              : `Appended ${imported.rootWindowIds.length} window(s) from C++${warnSuffix}`,
            warnings.length > 0 ? 'warning' : 'success',
          );
        }}
        onNotify={(msg) => showToast(msg, 'info')}
      />

      <TemplatesDialog
        open={templatesOpen}
        onClose={() => setTemplatesOpen(false)}
        onSelectTemplate={handleLoadTemplate}
      />

      <JsonProjectDialog
        open={jsonDialogOpen}
        project={project}
        onClose={() => setJsonDialogOpen(false)}
        onImportProject={(imported) => {
          dispatch({ type: 'LOAD_PROJECT', project: imported });
          setRuntime(createEmptyRuntimeState());
          showToast(`Imported project "${imported.name}"`, 'success');
        }}
        onDownloadJson={handleDownloadJson}
        onNotify={(msg) => showToast(msg, 'success')}
      />

      <ResetConfirmDialog
        open={resetDialogOpen}
        onClose={() => setResetDialogOpen(false)}
        onResetToDemo={() => {
          dispatch({ type: 'LOAD_PROJECT', project: buildDebugTelemetryTemplate() });
          setRuntime(createEmptyRuntimeState());
          showToast('Restored default Engine Diagnostics workspace', 'info');
        }}
        onResetToEmpty={() => {
          dispatch({ type: 'LOAD_PROJECT', project: createEmptyProjectState() });
          setRuntime(createEmptyRuntimeState());
          showToast('Created blank single-window project', 'info');
        }}
      />

      {/* Non-intrusive semantic toast with icon + text (never hue-only) */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-4 z-40 flex items-center gap-2 px-3 py-2 rounded-sm border text-xs shadow-lg"
          style={{
            backgroundColor:
              toast.kind === 'warning'
                ? 'var(--studio-warning-bg)'
                : toast.kind === 'success'
                ? 'var(--studio-success-bg)'
                : 'var(--studio-info-bg)',
            borderColor:
              toast.kind === 'warning'
                ? 'var(--studio-warning-border)'
                : toast.kind === 'success'
                ? 'var(--studio-success-border)'
                : 'var(--studio-info-border)',
            color:
              toast.kind === 'warning'
                ? 'var(--studio-warning-fg)'
                : toast.kind === 'success'
                ? 'var(--studio-success-fg)'
                : 'var(--studio-info-fg)',
            backdropFilter: 'blur(8px)',
          }}
        >
          {toast.kind === 'warning' ? (
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          ) : toast.kind === 'success' ? (
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <Info className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}
    </div>
  );
}
