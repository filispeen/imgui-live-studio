import type { ProjectState } from '../model/types';
import {
  type CppCodeWithSourceMap,
  type CppGeneratorOptions,
  DEFAULT_CPP_OPTIONS,
  generateCppCode,
  generateCppCodeWithSourceMap,
} from './cppGenerator';
import { generatePythonCode } from './pythonGenerator';
import { generateRustCode } from './rustGenerator';

export type ExportLanguage = 'cpp' | 'rust' | 'python';

export type CodeGeneratorOptions = CppGeneratorOptions;
export const DEFAULT_CODE_OPTIONS: CodeGeneratorOptions = DEFAULT_CPP_OPTIONS;

export interface ExportLanguageMeta {
  id: ExportLanguage;
  label: string;
  shortLabel: string;
  extension: string;
  mimeType: string;
  filterName: string;
  fileExtensions: string[];
}

export const EXPORT_LANGUAGES: readonly ExportLanguageMeta[] = [
  {
    id: 'cpp',
    label: 'C++17 (Dear ImGui)',
    shortLabel: 'C++17',
    extension: 'cpp',
    mimeType: 'text/x-c++src;charset=utf-8',
    filterName: 'C++ Source / Header',
    fileExtensions: ['cpp', 'h', 'hpp'],
  },
  {
    id: 'rust',
    label: 'Rust (imgui-rs)',
    shortLabel: 'Rust',
    extension: 'rs',
    mimeType: 'text/x-rustsrc;charset=utf-8',
    filterName: 'Rust Source',
    fileExtensions: ['rs'],
  },
  {
    id: 'python',
    label: 'Python (imgui-bundle)',
    shortLabel: 'Python',
    extension: 'py',
    mimeType: 'text/x-python;charset=utf-8',
    filterName: 'Python Source',
    fileExtensions: ['py'],
  },
];

export function getExportLanguageMeta(language: ExportLanguage): ExportLanguageMeta {
  return EXPORT_LANGUAGES.find((item) => item.id === language) ?? EXPORT_LANGUAGES[0];
}

export function generateCode(
  project: ProjectState,
  language: ExportLanguage,
  options: CodeGeneratorOptions = DEFAULT_CODE_OPTIONS,
): string {
  switch (language) {
    case 'rust':
      return generateRustCode(project, options);
    case 'python':
      return generatePythonCode(project, options);
    case 'cpp':
    default:
      return generateCppCode(project, options);
  }
}

export {
  DEFAULT_CPP_OPTIONS,
  generateCppCode,
  generateCppCodeWithSourceMap,
  generatePythonCode,
  generateRustCode,
  type CppCodeWithSourceMap,
  type CppGeneratorOptions,
};
