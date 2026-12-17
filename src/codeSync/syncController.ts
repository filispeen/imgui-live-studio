import {
  type CodeGeneratorOptions,
  generateCppCodeWithSourceMap,
} from '../codegen';
import { MAX_CPP_IMPORT_BYTES } from '../importer';
import type { ProjectState } from '../model/types';
import {
  evaluateLiveCppDraft,
  type LiveCodeDiagnostic,
} from './liveCodeSync';
import type { CodeSourceMap } from './sourceMap';

export type SyncStatus = 'synced' | 'editing' | 'error' | 'out_of_sync';
export type SyncOrigin = 'code' | 'external';

export interface LiveCodeSyncSnapshot {
  codeDraft: string;
  sourceMap: CodeSourceMap;
  syncStatus: SyncStatus;
  diagnostics: readonly LiveCodeDiagnostic[];
  sizeExceeded: boolean;
  hasConflict: boolean;
  liveEditEnabled: boolean;
  origin: SyncOrigin;
}

export interface LiveCodeSyncControllerOptions {
  initialProject: ProjectState;
  initialCodeOptions: CodeGeneratorOptions;
  debounceMs?: number;
  sessionIdleMs?: number;
  getProject: () => ProjectState;
  onApplyLiveProject: (project: ProjectState, sessionId: string) => void;
  onStateChange: (snapshot: LiveCodeSyncSnapshot) => void;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void;
}

interface SyncedProjectSignature {
  name: string;
  rootWindowIds: ProjectState['rootWindowIds'];
  nodes: ProjectState['nodes'];
  style: ProjectState['style'];
}

function captureSignature(project: ProjectState): SyncedProjectSignature {
  return {
    name: project.name,
    rootWindowIds: project.rootWindowIds,
    nodes: project.nodes,
    style: project.style,
  };
}

function sameSignature(a: SyncedProjectSignature, b: ProjectState): boolean {
  return (
    a.name === b.name &&
    a.rootWindowIds === b.rootWindowIds &&
    a.nodes === b.nodes &&
    a.style === b.style
  );
}

function sameCodeOptions(a: CodeGeneratorOptions, b: CodeGeneratorOptions): boolean {
  return (
    a.includeState === b.includeState &&
    a.includeStyle === b.includeStyle &&
    a.includeAllStyleFields === b.includeAllStyleFields &&
    a.includeRenderFn === b.includeRenderFn
  );
}

function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * Pure bidirectional C++17 <-> ProjectState sync controller.
 * Enforces:
 * - No Sync Loop (code-origin updates never rewrite the editor buffer)
 * - Last-Good-State (parse errors never clear or overwrite the canvas project)
 * - 512 KB byte cap (pauses live auto-parse with explicit warning)
 * - Undo session coalescing across continuous typing bursts
 * - Conflict banner instead of silent overwrite when Canvas/MCP changes while draft has errors
 */
export class LiveCodeSyncController {
  private readonly debounceMs: number;
  private readonly sessionIdleMs: number;
  private readonly getProject: () => ProjectState;
  private readonly onApplyLiveProject: (project: ProjectState, sessionId: string) => void;
  private readonly onStateChange: (snapshot: LiveCodeSyncSnapshot) => void;
  private readonly scheduleTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly cancelTimer: (handle: ReturnType<typeof setTimeout>) => void;

  private debounceHandle: ReturnType<typeof setTimeout> | null = null;
  private sessionIdleHandle: ReturnType<typeof setTimeout> | null = null;
  private activeSessionId: string | null = null;
  private sessionCounter = 0;
  private disposed = false;

  private lastCodeOptions: CodeGeneratorOptions;
  private lastKnownSignature: SyncedProjectSignature;
  private snapshot: LiveCodeSyncSnapshot;

  constructor(options: LiveCodeSyncControllerOptions) {
    this.debounceMs = options.debounceMs ?? 200;
    this.sessionIdleMs = options.sessionIdleMs ?? 3000;
    this.getProject = options.getProject;
    this.onApplyLiveProject = options.onApplyLiveProject;
    this.onStateChange = options.onStateChange;
    this.scheduleTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.cancelTimer = options.clearTimer ?? ((handle) => clearTimeout(handle));

    this.lastCodeOptions = { ...options.initialCodeOptions };
    this.lastKnownSignature = captureSignature(options.initialProject);

    const initial = generateCppCodeWithSourceMap(
      options.initialProject,
      options.initialCodeOptions,
    );

    this.snapshot = {
      codeDraft: initial.code,
      sourceMap: initial.sourceMap,
      syncStatus: 'synced',
      diagnostics: [],
      sizeExceeded: false,
      hasConflict: false,
      liveEditEnabled: true,
      origin: 'external',
    };
  }

  public getSnapshot(): LiveCodeSyncSnapshot {
    return this.snapshot;
  }

  private emit(patch: Partial<LiveCodeSyncSnapshot>): void {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch };
    this.onStateChange(this.snapshot);
  }

  private clearDebounce(): void {
    if (this.debounceHandle !== null) {
      this.cancelTimer(this.debounceHandle);
      this.debounceHandle = null;
    }
  }

  private clearSessionIdleTimer(): void {
    if (this.sessionIdleHandle !== null) {
      this.cancelTimer(this.sessionIdleHandle);
      this.sessionIdleHandle = null;
    }
  }

  private resetCoalescingSession(): void {
    this.clearSessionIdleTimer();
    this.activeSessionId = null;
  }

  private getOrCreateSessionId(): string {
    if (!this.activeSessionId) {
      this.sessionCounter += 1;
      this.activeSessionId = `live_cpp_${this.sessionCounter}`;
    }
    this.clearSessionIdleTimer();
    this.sessionIdleHandle = this.scheduleTimer(() => {
      this.activeSessionId = null;
      this.sessionIdleHandle = null;
    }, this.sessionIdleMs);
    return this.activeSessionId;
  }

  /** Called on every keystroke/paste inside the C++17 live editor */
  public handleUserCodeEdit(nextCode: string): void {
    if (this.disposed) return;
    this.clearDebounce();

    const byteLength = getUtf8ByteLength(nextCode);
    if (byteLength > MAX_CPP_IMPORT_BYTES) {
      const kb = (byteLength / 1024).toFixed(1);
      const maxKb = Math.round(MAX_CPP_IMPORT_BYTES / 1024);
      this.emit({
        codeDraft: nextCode,
        syncStatus: 'error',
        sizeExceeded: true,
        origin: 'code',
        diagnostics: [
          {
            line: 1,
            severity: 'error',
            code: 'INPUT_TOO_LARGE',
            message: `Buffer is ${kb} KB (limit ${maxKb} KB). Live sync paused — reduce size or click Apply manually.`,
          },
        ],
      });
      return;
    }

    if (!this.snapshot.liveEditEnabled) {
      this.emit({
        codeDraft: nextCode,
        syncStatus: 'out_of_sync',
        sizeExceeded: false,
        origin: 'code',
      });
      return;
    }

    this.emit({
      codeDraft: nextCode,
      syncStatus: 'editing',
      sizeExceeded: false,
      origin: 'code',
    });

    this.debounceHandle = this.scheduleTimer(() => {
      this.debounceHandle = null;
      this.evaluateAndApplyDraft();
    }, this.debounceMs);
  }

  /** Toggle automatic live sync on/off */
  public setLiveEditEnabled(enabled: boolean): void {
    if (this.disposed) return;
    if (this.snapshot.liveEditEnabled === enabled) return;

    this.clearDebounce();
    if (!enabled) {
      this.emit({
        liveEditEnabled: false,
        syncStatus: this.snapshot.syncStatus === 'editing' ? 'out_of_sync' : this.snapshot.syncStatus,
      });
      return;
    }

    this.emit({ liveEditEnabled: true });
    if (this.snapshot.syncStatus === 'out_of_sync') {
      this.evaluateAndApplyDraft();
    }
  }

  /** Manually evaluate and apply the current draft to the store */
  public applyDraftManually(): void {
    if (this.disposed) return;
    this.clearDebounce();
    this.evaluateAndApplyDraft();
  }

  /** Evaluate current codeDraft and apply to store if valid */
  private evaluateAndApplyDraft(): void {
    if (this.disposed) return;

    const currentProject = this.getProject();
    const evaluation = evaluateLiveCppDraft(this.snapshot.codeDraft, currentProject);

    if (evaluation.status === 'error' || !evaluation.project) {
      this.emit({
        syncStatus: 'error',
        diagnostics: evaluation.diagnostics,
        sizeExceeded: evaluation.sizeExceeded,
        origin: 'code',
      });
      return;
    }

    const sessionId = this.getOrCreateSessionId();
    // Record signature BEFORE notifying store so our own APPLY_LIVE_CODE_SYNC is ignored by handleProjectOrOptionsChange
    this.lastKnownSignature = captureSignature(evaluation.project);

    this.onApplyLiveProject(evaluation.project, sessionId);

    this.emit({
      sourceMap: evaluation.sourceMap,
      syncStatus: 'synced',
      diagnostics: evaluation.diagnostics,
      sizeExceeded: false,
      hasConflict: false,
      origin: 'code',
    });
  }

  /**
   * Called whenever React observes a new `project` or `codeOptions`.
   * Ignores viewport-only / selection-only updates and ignores our own code-origin dispatches.
   */
  public handleProjectOrOptionsChange(
    nextProject: ProjectState,
    nextCodeOptions: CodeGeneratorOptions,
  ): void {
    if (this.disposed) return;

    const projectCodeChanged = !sameSignature(this.lastKnownSignature, nextProject);
    const optionsChanged = !sameCodeOptions(this.lastCodeOptions, nextCodeOptions);

    if (!projectCodeChanged && !optionsChanged) {
      return;
    }

    this.lastCodeOptions = { ...nextCodeOptions };

    if (!projectCodeChanged && optionsChanged) {
      // Only code generation options changed (e.g., State/Style/RenderUI checkboxes)
      if (
        this.snapshot.syncStatus === 'synced' &&
        !this.snapshot.hasConflict
      ) {
        const generated = generateCppCodeWithSourceMap(nextProject, nextCodeOptions);
        this.emit({
          codeDraft: generated.code,
          sourceMap: generated.sourceMap,
          diagnostics: [],
          sizeExceeded: false,
          origin: 'external',
        });
      }
      return;
    }

    // Semantic project changed externally (Canvas, Tree, Inspector, Style, Templates, Undo/Redo, MCP)
    this.lastKnownSignature = captureSignature(nextProject);
    this.clearDebounce();
    this.resetCoalescingSession();

    const userHasUnsyncedOrBrokenDraft =
      this.snapshot.syncStatus === 'error' ||
      this.snapshot.syncStatus === 'editing' ||
      this.snapshot.syncStatus === 'out_of_sync' ||
      this.snapshot.hasConflict;

    if (userHasUnsyncedOrBrokenDraft) {
      // Preserve user's draft and show conflict banner instead of silently overwriting
      this.emit({
        hasConflict: true,
        syncStatus:
          this.snapshot.syncStatus === 'editing' ? 'out_of_sync' : this.snapshot.syncStatus,
      });
      return;
    }

    const generated = generateCppCodeWithSourceMap(nextProject, nextCodeOptions);
    this.emit({
      codeDraft: generated.code,
      sourceMap: generated.sourceMap,
      syncStatus: 'synced',
      diagnostics: [],
      sizeExceeded: false,
      hasConflict: false,
      origin: 'external',
    });
  }

  /** Resolve conflict banner: either replace draft with latest Canvas C++ or keep user's draft */
  public resolveConflict(choice: 'canvas' | 'draft'): void {
    if (this.disposed) return;
    this.clearDebounce();

    if (choice === 'canvas') {
      const currentProject = this.getProject();
      this.lastKnownSignature = captureSignature(currentProject);
      this.resetCoalescingSession();
      const generated = generateCppCodeWithSourceMap(currentProject, this.lastCodeOptions);
      this.emit({
        codeDraft: generated.code,
        sourceMap: generated.sourceMap,
        syncStatus: 'synced',
        diagnostics: [],
        sizeExceeded: false,
        hasConflict: false,
        origin: 'external',
      });
      return;
    }

    // Keep My Draft
    this.emit({
      hasConflict: false,
      syncStatus:
        this.snapshot.syncStatus === 'synced' ? 'out_of_sync' : this.snapshot.syncStatus,
      origin: 'code',
    });
  }

  public activate(): void {
    this.disposed = false;
  }

  public dispose(): void {
    this.disposed = true;
    this.clearDebounce();
    this.clearSessionIdleTimer();
  }
}
