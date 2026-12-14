import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function collectTestFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTestFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      results.push(full);
    }
  }
  return results.sort();
}

const rootDir = process.cwd();
const testFiles = collectTestFiles(path.join(rootDir, 'src'));

if (testFiles.length === 0) {
  console.error('No test files found under src/');
  process.exit(1);
}

const tsxBin = path.join(rootDir, 'node_modules', '.bin', 'tsx');
const result = spawnSync(tsxBin, ['--test', ...testFiles], {
  stdio: 'inherit',
  cwd: rootDir,
});

process.exit(result.status ?? 1);
