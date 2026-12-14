import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import {
  type CodeGeneratorOptions,
  DEFAULT_CODE_OPTIONS,
  type ExportLanguage,
  generateCode,
  getExportLanguageMeta,
} from './codegen';
import { CodeDrawer } from './components/CodeDrawer';
import {
  ImportCppDialog,
  JsonProjectDialog,
  ResetConfirmDialog,
  TemplatesDialog,
} from './components/Dialogs';
import { LeftSidebar } from './components/LeftSidebar';
import { RightInspector } from './components/RightInspector';
import { TopToolbar } from './components/TopToolbar';
import { createEmptyProjectState } from './model/defaults';
import type { ProjectState } from './model/types';
import { createEmptyRuntimeState, type ImGuiRuntimeState } from './renderer/runtimeState';
import { ViewportCanvas } from './renderer/ViewportCanvas';
import {
  exportProjectJsonString,
  loadSavedProject,
  loadSavedStudioTheme,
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
import { createHistoryState, historyReducer } from './store/projectStore';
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

  const projectRef = useRef<ProjectState>(project);
  projectRef.current = project;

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

  // Auto-collapse/expand sidebars cleanly when crossing the 1024px desktop threshold
  useEffect(() => {
    let prevWidth = window.innerWidth;
    const handleResize = () => {
      const nextWidth = window.innerWidth;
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

  // Global keyboard shortcuts with clean teardown
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isFormField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (importCppOpen || templatesOpen || jsonDialogOpen || resetDialogOpen) return;

      const isMod = e.metaKey || e.ctrlKey;

      if (isMod && e.key.toLowerCase() === 'z') {
        if (isFormField) return;
        e.preventDefault();
        if (e.shiftKey) {
          dispatch({ type: 'REDO' });
        } else {
          dispatch({ type: 'UNDO' });
        }
        return;
      }

      if (isMod && e.key.toLowerCase() === 'y') {
        if (isFormField) return;
        e.preventDefault();
        dispatch({ type: 'REDO' });
        return;
      }

      if (isMod && e.key.toLowerCase() === 'd') {
        if (isFormField) return;
        if (project.selectedId) {
          e.preventDefault();
          dispatch({ type: 'DUPLICATE_NODE', nodeId: project.selectedId });
        }
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && !isFormField) {
        if (project.selectedId && project.viewport.mode === 'edit') {
          e.preventDefault();
          dispatch({ type: 'DELETE_NODE', nodeId: project.selectedId });
        }
        return;
      }

      if (e.key === 'Escape' && !isFormField) {
        dispatch({ type: 'SELECT_NODE', nodeId: null });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    importCppOpen,
    jsonDialogOpen,
    project.selectedId,
    project.viewport.mode,
    resetDialogOpen,
    templatesOpen,
  ]);

  const generatedCode = useMemo(
    () => generateCode(project, exportLanguage, codeOptions),
    [project, exportLanguage, codeOptions],
  );

  const handleDownloadCode = useCallback(async () => {
    const langMeta = getExportLanguageMeta(exportLanguage);
    const safeName =
      project.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'imgui_ui';
    const outcome = await saveCodeFile(
      exportLanguage,
      `${safeName}.${langMeta.extension}`,
      generatedCode,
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
  }, [exportLanguage, generatedCode, project.name, showToast]);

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
            onSelect={(nodeId) => dispatch({ type: 'SELECT_NODE', nodeId })}
            onAddNode={(nodeType, targetParentId) =>
              dispatch({ type: 'ADD_NODE', nodeType, targetParentId })
            }
            onDeleteNode={(nodeId) => dispatch({ type: 'DELETE_NODE', nodeId })}
            onDuplicateNode={(nodeId) => dispatch({ type: 'DUPLICATE_NODE', nodeId })}
            onReorderNode={(nodeId, direction) => dispatch({ type: 'REORDER_NODE', nodeId, direction })}
            onToggleVisibility={(nodeId, visible) =>
              dispatch({ type: 'UPDATE_NODE_META', nodeId, patch: { visible } })
            }
          />
        )}

        <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          <ViewportCanvas
            project={project}
            runtime={runtime}
            onSelect={(nodeId) => dispatch({ type: 'SELECT_NODE', nodeId })}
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
            code={generatedCode}
            language={exportLanguage}
            options={codeOptions}
            isOpen={codeDrawerOpen}
            onToggleOpen={() => setCodeDrawerOpen((prev) => !prev)}
            onChangeLanguage={setExportLanguage}
            onChangeOptions={(patch) => setCodeOptions((prev) => ({ ...prev, ...patch }))}
            onDownloadCode={handleDownloadCode}
            onNotify={(msg) => showToast(msg, 'success')}
          />
        </div>

        {rightSidebarOpen && (
          <RightInspector
            project={project}
            onUpdateNodeMeta={(nodeId, patch, transient) =>
              dispatch({ type: 'UPDATE_NODE_META', nodeId, patch, transient })
            }
            onUpdateWindow={(nodeId, patch, transient) =>
              dispatch({ type: 'UPDATE_WINDOW', nodeId, patch, transient })
            }
            onUpdateWidgetProps={(nodeId, patch, transient) =>
              dispatch({ type: 'UPDATE_WIDGET_PROPS', nodeId, patch, transient })
            }
            onDeleteNode={(nodeId) => dispatch({ type: 'DELETE_NODE', nodeId })}
            onDuplicateNode={(nodeId) => dispatch({ type: 'DUPLICATE_NODE', nodeId })}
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
