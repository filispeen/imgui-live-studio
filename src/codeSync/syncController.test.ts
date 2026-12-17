import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_CODE_OPTIONS } from '../codegen';
import { MAX_CPP_IMPORT_BYTES } from '../importer';
import { createEmptyProjectState } from '../model/defaults';
import { createHistoryState, historyReducer } from '../store/projectStore';
import { LiveCodeSyncController, type LiveCodeSyncSnapshot } from './syncController';

interface FakeTimerScheduler {
  setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer: (handle: ReturnType<typeof setTimeout>) => void;
  advanceBy: (ms: number) => void;
  pendingCount: () => number;
}

function createFakeScheduler(): FakeTimerScheduler {
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { due: number; fn: () => void }>();

  return {
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { due: now + ms, fn });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer(handle) {
      timers.delete(handle as unknown as number);
    },
    advanceBy(ms) {
      now += ms;
      while (true) {
        let nextEntry: [number, { due: number; fn: () => void }] | null = null;
        for (const entry of timers.entries()) {
          if (entry[1].due <= now && (!nextEntry || entry[1].due < nextEntry[1].due)) {
            nextEntry = entry;
          }
        }
        if (!nextEntry) break;
        timers.delete(nextEntry[0]);
        nextEntry[1].fn();
      }
    },
    pendingCount() {
      return timers.size;
    },
  };
}

test('LiveCodeSyncController: debounces rapid edits and preserves user formatting without sync loop', () => {
  const scheduler = createFakeScheduler();
  let history = createHistoryState(createEmptyProjectState());
  let applyCalls = 0;
  let latest: LiveCodeSyncSnapshot | null = null;

  const controller = new LiveCodeSyncController({
    initialProject: history.present,
    initialCodeOptions: DEFAULT_CODE_OPTIONS,
    debounceMs: 200,
    sessionIdleMs: 3000,
    getProject: () => history.present,
    onApplyLiveProject: (syncedProject, sessionId) => {
      applyCalls += 1;
      history = historyReducer(history, {
        type: 'APPLY_LIVE_CODE_SYNC',
        project: syncedProject,
        sessionId,
      });
      // Simulate React effect firing immediately after dispatch
      controller.handleProjectOrOptionsChange(history.present, DEFAULT_CODE_OPTIONS);
    },
    onStateChange: (snap) => {
      latest = snap;
    },
    setTimer: scheduler.setTimer,
    clearTimer: scheduler.clearTimer,
  });

  const base = controller.getSnapshot().codeDraft;
  const customComment = '// User custom formatting comment\n';
  const anchor = 'ImGui::TextUnformatted("Welcome to ImGui Live Studio.");';
  assert.ok(base.includes(anchor));
  const draft1 = customComment + base.replace(anchor, 'ImGui::Button("Step 1");');
  const draft2 = customComment + base.replace(anchor, 'ImGui::Button("Step 2");');
  const draft3 = customComment + base.replace(anchor, 'ImGui::Button("Final Button");');
  assert.ok(draft3.includes('ImGui::Button("Final Button");'));

  // Rapid edits within debounce window
  controller.handleUserCodeEdit(draft1);
  scheduler.advanceBy(80);
  controller.handleUserCodeEdit(draft2);
  scheduler.advanceBy(80);
  controller.handleUserCodeEdit(draft3);

  // Should still be editing, no parse applied yet
  assert.equal(applyCalls, 0);
  assert.equal(controller.getSnapshot().syncStatus, 'editing');

  // Advance past debounce
  scheduler.advanceBy(200);
  assert.equal(applyCalls, 1);
  assert.equal(controller.getSnapshot().syncStatus, 'synced');
  // Invariant #2 (No Sync Loop): user's exact codeDraft (including custom comment) is NOT overwritten!
  assert.equal(controller.getSnapshot().codeDraft, draft3);
  assert.ok(
    Object.values(history.present.nodes).some(
      (n) => n.type === 'Button' && n.label === 'Final Button',
    ),
  );
  assert.ok(latest !== null);

  controller.dispose();
  assert.equal(scheduler.pendingCount(), 0);
});

test('LiveCodeSyncController: conflict banner preserves broken draft on external Canvas change until resolved', () => {
  const scheduler = createFakeScheduler();
  let history = createHistoryState(createEmptyProjectState());

  const controller = new LiveCodeSyncController({
    initialProject: history.present,
    initialCodeOptions: DEFAULT_CODE_OPTIONS,
    debounceMs: 200,
    getProject: () => history.present,
    onApplyLiveProject: (syncedProject, sessionId) => {
      history = historyReducer(history, {
        type: 'APPLY_LIVE_CODE_SYNC',
        project: syncedProject,
        sessionId,
      });
    },
    onStateChange: () => {},
    setTimer: scheduler.setTimer,
    clearTimer: scheduler.clearTimer,
  });

  // 1. User types syntactically broken C++
  const brokenDraft = 'if (ImGui::Begin("Broken")) {\n    ImGui::Button("Unclosed\n    ImGui::End();\n}';
  controller.handleUserCodeEdit(brokenDraft);
  scheduler.advanceBy(200);

  assert.equal(controller.getSnapshot().syncStatus, 'error');
  assert.equal(controller.getSnapshot().hasConflict, false);
  // Last-good-state: canvas still has original window
  assert.equal(history.present.rootWindowIds.length, 1);

  // 2. External Canvas/MCP mutation occurs (add a second window)
  history = historyReducer(history, { type: 'ADD_NODE', nodeType: 'Window' });
  controller.handleProjectOrOptionsChange(history.present, DEFAULT_CODE_OPTIONS);

  // Draft MUST be preserved and conflict banner raised
  assert.equal(controller.getSnapshot().codeDraft, brokenDraft);
  assert.equal(controller.getSnapshot().hasConflict, true);
  assert.equal(controller.getSnapshot().syncStatus, 'error');

  // 3. Choose "Keep My Draft" -> banner closes, draft remains
  controller.resolveConflict('draft');
  assert.equal(controller.getSnapshot().hasConflict, false);
  assert.equal(controller.getSnapshot().codeDraft, brokenDraft);

  // 4. Another external change raises conflict again -> choose "Apply Canvas Code"
  history = historyReducer(history, { type: 'ADD_NODE', nodeType: 'Button' });
  controller.handleProjectOrOptionsChange(history.present, DEFAULT_CODE_OPTIONS);
  assert.equal(controller.getSnapshot().hasConflict, true);

  controller.resolveConflict('canvas');
  assert.equal(controller.getSnapshot().hasConflict, false);
  assert.equal(controller.getSnapshot().syncStatus, 'synced');
  assert.notEqual(controller.getSnapshot().codeDraft, brokenDraft);
  assert.ok(controller.getSnapshot().codeDraft.includes('ImGui::Button('));

  controller.dispose();
});

test('LiveCodeSyncController: pauses auto-sync when Live Edit is disabled or buffer > 512 KB, and ignores selection-only changes', () => {
  const scheduler = createFakeScheduler();
  let history = createHistoryState(createEmptyProjectState());
  let applyCalls = 0;

  const controller = new LiveCodeSyncController({
    initialProject: history.present,
    initialCodeOptions: DEFAULT_CODE_OPTIONS,
    debounceMs: 200,
    getProject: () => history.present,
    onApplyLiveProject: (syncedProject, sessionId) => {
      applyCalls += 1;
      history = historyReducer(history, {
        type: 'APPLY_LIVE_CODE_SYNC',
        project: syncedProject,
        sessionId,
      });
    },
    onStateChange: () => {},
    setTimer: scheduler.setTimer,
    clearTimer: scheduler.clearTimer,
  });

  // Disable Live Edit
  controller.setLiveEditEnabled(false);
  const edited = 'if (ImGui::Begin("Manual")) {\n    ImGui::Button("Apply Me");\n    ImGui::End();\n}';
  controller.handleUserCodeEdit(edited);
  scheduler.advanceBy(500);
  assert.equal(applyCalls, 0);
  assert.equal(controller.getSnapshot().syncStatus, 'out_of_sync');

  // Selection-only store change must NOT raise conflict or overwrite draft
  history = historyReducer(history, {
    type: 'SELECT_NODE',
    nodeId: history.present.rootWindowIds[0],
  });
  controller.handleProjectOrOptionsChange(history.present, DEFAULT_CODE_OPTIONS);
  assert.equal(controller.getSnapshot().hasConflict, false);
  assert.equal(controller.getSnapshot().codeDraft, edited);

  // Manual apply succeeds
  controller.applyDraftManually();
  assert.equal(applyCalls, 1);
  assert.equal(controller.getSnapshot().syncStatus, 'synced');
  assert.ok(
    Object.values(history.present.nodes).some(
      (n) => n.type === 'Button' && n.label === 'Apply Me',
    ),
  );

  // Buffer > 512 KB pauses sync immediately
  controller.setLiveEditEnabled(true);
  const huge = ' '.repeat(MAX_CPP_IMPORT_BYTES + 128);
  controller.handleUserCodeEdit(huge);
  scheduler.advanceBy(500);
  assert.equal(applyCalls, 1);
  assert.equal(controller.getSnapshot().sizeExceeded, true);
  assert.equal(controller.getSnapshot().syncStatus, 'error');

  controller.dispose();
});
