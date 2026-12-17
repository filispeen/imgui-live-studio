import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { LiveCodeDiagnostic } from '../codeSync/liveCodeSync';
import {
  applyEnterAutoIndent,
  applyTabIndent,
  getLineFromOffset,
  getOffsetForLine,
  groupDiagnosticsByLine,
} from './liveCodeEditorUtils';

test('Stage 2: getLineFromOffset and getOffsetForLine calculate 1-indexed line positions accurately', () => {
  const sample = 'line1\n  line2\n    line3\n';
  assert.equal(getLineFromOffset(sample, 0), 1);
  assert.equal(getLineFromOffset(sample, 5), 1);
  assert.equal(getLineFromOffset(sample, 6), 2);
  assert.equal(getLineFromOffset(sample, 13), 2);
  assert.equal(getLineFromOffset(sample, 14), 3);
  assert.equal(getLineFromOffset(sample, sample.length), 4);
  assert.equal(getLineFromOffset(sample, 999), 4);

  assert.equal(getOffsetForLine(sample, 1), 0);
  assert.equal(getOffsetForLine(sample, 2), 6);
  assert.equal(getOffsetForLine(sample, 3), 14);
  assert.equal(getOffsetForLine(sample, 99), sample.length);
});

test('Stage 2: applyTabIndent handles single-line Tab/Shift+Tab and multi-line block indentation', () => {
  // Single cursor Tab
  const single = applyTabIndent('ImGui::Text("Hi");', 0, 0, false, 2);
  assert.equal(single.value, '  ImGui::Text("Hi");');
  assert.equal(single.selectionStart, 2);
  assert.equal(single.selectionEnd, 2);

  // Single cursor Shift+Tab
  const unindented = applyTabIndent('    ImGui::Text("Hi");', 6, 6, true, 2);
  assert.equal(unindented.value, '  ImGui::Text("Hi");');
  assert.equal(unindented.selectionStart, 4);
  assert.equal(unindented.selectionEnd, 4);

  // Multi-line selection Tab
  const multi = 'lineA\nlineB\nlineC';
  const multiIndent = applyTabIndent(multi, 2, 10, false, 2);
  assert.equal(multiIndent.value, '  lineA\n  lineB\nlineC');
  assert.equal(multiIndent.selectionStart, 4);
  assert.equal(multiIndent.selectionEnd, 14);

  // Multi-line selection Shift+Tab
  const multiUnindent = applyTabIndent('  lineA\n  lineB\nlineC', 4, 14, true, 2);
  assert.equal(multiUnindent.value, 'lineA\nlineB\nlineC');
  assert.equal(multiUnindent.selectionStart, 2);
  assert.equal(multiUnindent.selectionEnd, 10);
});

test('Stage 2: applyEnterAutoIndent preserves current line leading whitespace', () => {
  const code = '    if (ImGui::Begin("Demo")) {\n        ImGui::Button("Run");';
  const caret = code.length;
  const res = applyEnterAutoIndent(code, caret, caret);
  assert.equal(res.value, `${code}\n        `);
  assert.equal(res.selectionStart, res.value.length);
  assert.equal(res.selectionEnd, res.value.length);
});

test('Stage 2: groupDiagnosticsByLine clamps out-of-range lines and prioritizes error over warning', () => {
  const diagnostics: LiveCodeDiagnostic[] = [
    { line: 0, severity: 'warning', code: 'W0', message: 'Before start' },
    { line: 3, severity: 'warning', code: 'W3', message: 'Line 3 warning' },
    { line: 3, severity: 'error', code: 'E3', message: 'Line 3 error' },
    { line: 999, severity: 'error', code: 'E999', message: 'Past EOF' },
  ];

  const grouped = groupDiagnosticsByLine(diagnostics, 10);
  assert.equal(grouped.get(1)?.severity, 'warning');
  assert.equal(grouped.get(3)?.severity, 'error');
  assert.equal(grouped.get(3)?.items.length, 2);
  assert.equal(grouped.get(10)?.severity, 'error');
  assert.equal(grouped.get(999), undefined);
});

test('Stage 2: security invariant — no dangerouslySetInnerHTML, innerHTML, eval, or new Function in editor components', () => {
  const files = [
    path.resolve(process.cwd(), 'src/components/LiveCodeEditor.tsx'),
    path.resolve(process.cwd(), 'src/components/CodeDrawer.tsx'),
    path.resolve(process.cwd(), 'src/components/liveCodeEditorUtils.ts'),
  ];

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf8');
    // Strip single-line and multi-line comments so doc comments explaining the invariant don't trigger false positives
    const withoutComments = content
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.equal(
      withoutComments.includes('dangerouslySetInnerHTML'),
      false,
      `${path.basename(filePath)} must not use dangerouslySetInnerHTML`,
    );
    assert.equal(
      withoutComments.includes('.innerHTML'),
      false,
      `${path.basename(filePath)} must not use innerHTML`,
    );
    assert.equal(
      /\beval\s*\(/.test(withoutComments),
      false,
      `${path.basename(filePath)} must not use eval()`,
    );
    assert.equal(
      /\bnew\s+Function\b/.test(withoutComments),
      false,
      `${path.basename(filePath)} must not use new Function`,
    );
  }
});
