import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Copy, Download, Upload, X } from 'lucide-react';
import type { ProjectState, ValidationError } from '../model/types';
import { parseAndValidateProjectJson } from '../model/validation';
import { isTauriRuntime, openNativeJsonFile } from '../platform/runtime';
import { exportProjectJsonString } from '../storage/persistence';
import { PROJECT_TEMPLATES, type ProjectTemplate } from '../templates/presets';

interface NativeDialogShellProps {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}

const NativeDialogShell: React.FC<NativeDialogShellProps> = ({
  open,
  title,
  subtitle,
  onClose,
  children,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="studio-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
    >
      <div className="flex flex-col max-h-[calc(100vh-48px)]">
        <div
          className="flex items-start justify-between gap-4 px-5 py-4 border-b shrink-0"
          style={{ borderColor: 'var(--studio-border-subtle)' }}
        >
          <div>
            <h2 className="text-base font-semibold" style={{ color: 'var(--studio-text-primary)' }}>
              {title}
            </h2>
            {subtitle && (
              <p className="mt-0.5 text-xs" style={{ color: 'var(--studio-text-secondary)' }}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label={`Close ${title}`}
            onClick={onClose}
            className="studio-ghost-btn w-7 h-7 flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="overflow-y-auto studio-scroll p-5">{children}</div>
      </div>
    </dialog>
  );
};

export interface TemplatesDialogProps {
  open: boolean;
  onClose: () => void;
  onSelectTemplate: (template: ProjectTemplate) => void;
}

export const TemplatesDialog: React.FC<TemplatesDialogProps> = ({
  open,
  onClose,
  onSelectTemplate,
}) => (
  <NativeDialogShell
    open={open}
    title="Project Templates"
    subtitle="Start from a pre-configured Dear ImGui workspace. Your previous state can be restored via Undo."
    onClose={onClose}
  >
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {PROJECT_TEMPLATES.map((tpl) => (
        <div
          key={tpl.id}
          className="flex flex-col justify-between p-4 rounded-md border"
          style={{
            backgroundColor: 'var(--studio-surface-1)',
            borderColor: 'var(--studio-border-subtle)',
          }}
        >
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-sm font-semibold" style={{ color: 'var(--studio-text-primary)' }}>
                {tpl.name}
              </h3>
              <span className="text-[11px] font-mono-tabular" style={{ color: 'var(--studio-text-muted)' }}>
                {tpl.stylePreset}
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed" style={{ color: 'var(--studio-text-secondary)' }}>
              {tpl.description}
            </p>
          </div>

          <div className="mt-4">
            <button
              type="button"
              onClick={() => {
                onSelectTemplate(tpl);
                onClose();
              }}
              className="studio-secondary-btn w-full h-8 text-xs"
            >
              Load Template
            </button>
          </div>
        </div>
      ))}
    </div>
  </NativeDialogShell>
);

export interface JsonProjectDialogProps {
  open: boolean;
  project: ProjectState;
  onClose: () => void;
  onImportProject: (project: ProjectState) => void;
  onDownloadJson: () => void;
  onNotify: (msg: string) => void;
}

export const JsonProjectDialog: React.FC<JsonProjectDialogProps> = ({
  open,
  project,
  onClose,
  onImportProject,
  onDownloadJson,
  onNotify,
}) => {
  const [tab, setTab] = useState<'export' | 'import'>('export');
  const [importText, setImportText] = useState('');
  const [errors, setErrors] = useState<ValidationError[]>([]);
  const [copied, setCopied] = useState(false);

  const exportedJson = open ? exportProjectJsonString(project) : '';

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(exportedJson);
      setCopied(true);
      onNotify('Copied project JSON to clipboard');
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Clipboard unavailable — use Download .json');
    }
  };

  const handleImportSubmit = () => {
    const result = parseAndValidateProjectJson(importText);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors([]);
    setImportText('');
    onImportProject(result.project);
    onClose();
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportText(reader.result);
        setErrors([]);
      }
    };
    reader.readAsText(file);
  };

  const handleNativeFilePick = async () => {
    const outcome = await openNativeJsonFile();
    if (outcome.status === 'opened') {
      setImportText(outcome.content);
      setErrors([]);
      onNotify(`Loaded ${outcome.path}`);
    } else if (outcome.status === 'error') {
      setErrors([{ path: '$', message: outcome.message }]);
    }
  };

  const nativeDesktop = isTauriRuntime();

  return (
    <NativeDialogShell
      open={open}
      title="Import / Export Project JSON"
      subtitle="Save or restore your normalized ImGui Live Studio project schema (v1)."
      onClose={onClose}
    >
      <div className="flex items-center gap-2 mb-4" role="tablist" aria-label="JSON action">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'export'}
          onClick={() => {
            setTab('export');
            setErrors([]);
          }}
          className="h-8 px-3 text-xs font-medium rounded-xs border cursor-pointer"
          style={{
            backgroundColor: tab === 'export' ? 'var(--studio-accent-subtle)' : 'var(--studio-surface-1)',
            borderColor: tab === 'export' ? 'var(--studio-accent-primary)' : 'var(--studio-border-subtle)',
            color: 'var(--studio-text-primary)',
          }}
        >
          Export JSON
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'import'}
          onClick={() => setTab('import')}
          className="h-8 px-3 text-xs font-medium rounded-xs border cursor-pointer"
          style={{
            backgroundColor: tab === 'import' ? 'var(--studio-accent-subtle)' : 'var(--studio-surface-1)',
            borderColor: tab === 'import' ? 'var(--studio-accent-primary)' : 'var(--studio-border-subtle)',
            color: 'var(--studio-text-primary)',
          }}
        >
          Import JSON
        </button>
      </div>

      {tab === 'export' ? (
        <div className="space-y-3">
          <textarea
            readOnly
            aria-label="Exported project JSON"
            rows={12}
            value={exportedJson}
            className="studio-input font-mono-tabular w-full h-auto py-2 resize-none"
          />
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleCopyJson}
              className="studio-secondary-btn h-8 px-3 text-xs flex items-center gap-1.5"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy JSON'}</span>
            </button>
            <button
              type="button"
              onClick={onDownloadJson}
              className="studio-primary-btn h-8 px-3.5 text-xs flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{nativeDesktop ? 'Save .json' : 'Download .json'}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="json-import-area" className="text-xs" style={{ color: 'var(--studio-text-secondary)' }}>
              Paste project JSON or choose a `.json` file:
            </label>
            {nativeDesktop ? (
              <button
                type="button"
                onClick={handleNativeFilePick}
                className="studio-secondary-btn h-7 px-2.5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Load File</span>
              </button>
            ) : (
              <label className="studio-secondary-btn h-7 px-2.5 text-xs inline-flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                <span>Load File</span>
                <input
                  type="file"
                  accept=".json,application/json"
                  className="sr-only"
                  onChange={handleFileUpload}
                />
              </label>
            )}
          </div>

          <textarea
            id="json-import-area"
            rows={10}
            value={importText}
            onChange={(e) => {
              setImportText(e.target.value);
              if (errors.length > 0) setErrors([]);
            }}
            placeholder='{"schemaVersion": 1, "name": "...", ...}'
            className="studio-input font-mono-tabular w-full h-auto py-2 resize-y"
          />

          {errors.length > 0 && (
            <div
              role="alert"
              className="p-3 rounded-sm border text-xs space-y-1"
              style={{
                backgroundColor: 'var(--studio-error-bg)',
                borderColor: 'var(--studio-error-border)',
                color: 'var(--studio-error-fg)',
              }}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>Import validation failed ({errors.length} issue{errors.length > 1 ? 's' : ''})</span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5 font-mono-tabular text-[11px]">
                {errors.slice(0, 6).map((err, idx) => (
                  <li key={`${err.path}_${idx}`}>
                    <strong>{err.path}:</strong> {err.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={onClose} className="studio-secondary-btn h-8 px-3 text-xs">
              Cancel
            </button>
            <button
              type="button"
              disabled={importText.trim().length === 0}
              onClick={handleImportSubmit}
              className="studio-primary-btn h-8 px-3.5 text-xs"
            >
              Validate & Import
            </button>
          </div>
        </div>
      )}
    </NativeDialogShell>
  );
};

export interface ResetConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onResetToDemo: () => void;
  onResetToEmpty: () => void;
}

export const ResetConfirmDialog: React.FC<ResetConfirmDialogProps> = ({
  open,
  onClose,
  onResetToDemo,
  onResetToEmpty,
}) => (
  <NativeDialogShell
    open={open}
    title="Reset Workspace"
    subtitle="Choose how to reset the current project. You can revert immediately using Undo (Ctrl+Z)."
    onClose={onClose}
  >
    <div className="space-y-4">
      <p className="text-xs leading-relaxed" style={{ color: 'var(--studio-text-secondary)' }}>
        Resetting replaces the current windows, widgets, and ImGuiStyle with a clean baseline.
      </p>
      <div className="flex items-center justify-end gap-2">
        <button type="button" onClick={onClose} className="studio-secondary-btn h-8 px-3 text-xs">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => {
            onResetToEmpty();
            onClose();
          }}
          className="studio-secondary-btn h-8 px-3 text-xs"
        >
          Blank Single Window
        </button>
        <button
          type="button"
          onClick={() => {
            onResetToDemo();
            onClose();
          }}
          className="studio-primary-btn h-8 px-3.5 text-xs"
        >
          Restore Default Demo
        </button>
      </div>
    </div>
  </NativeDialogShell>
);
