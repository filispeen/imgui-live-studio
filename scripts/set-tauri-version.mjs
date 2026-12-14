import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLACEHOLDER = 'REPLACE_ME';
const SEMVER_RE =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

const TARGET_FILES = [
  'src-tauri/Cargo.toml',
  'src-tauri/tauri.conf.json',
];

export function normalizeReleaseVersion(rawInput) {
  const trimmed = String(rawInput ?? '').trim();
  const withoutPrefix = trimmed.startsWith('v') ? trimmed.slice(1) : trimmed;
  if (!SEMVER_RE.test(withoutPrefix)) {
    throw new Error(
      `Invalid release version "${trimmed}". Expected a SemVer tag or version such as v1.2.3 or 1.2.3.`,
    );
  }
  return withoutPrefix;
}

export function applyVersionToFiles(rootDir, rawInput) {
  const version = normalizeReleaseVersion(rawInput);
  const updatedFiles = [];

  for (const relPath of TARGET_FILES) {
    const absPath = path.join(rootDir, relPath);
    const original = fs.readFileSync(absPath, 'utf8');
    if (!original.includes(PLACEHOLDER)) {
      throw new Error(
        `Placeholder "${PLACEHOLDER}" was not found in ${relPath}.`,
      );
    }
    const next = original.replaceAll(PLACEHOLDER, version);
    fs.writeFileSync(absPath, next, 'utf8');
    updatedFiles.push(relPath);
  }

  return { version, updatedFiles };
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const rawVersion = process.argv[2] ?? process.env.RELEASE_VERSION ?? process.env.TAG_NAME;
  const { version, updatedFiles } = applyVersionToFiles(process.cwd(), rawVersion);
  process.stdout.write(
    `Replaced "${PLACEHOLDER}" with "${version}" in ${updatedFiles.join(', ')}\n`,
  );
}
