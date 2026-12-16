import { useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileArchive,
  Upload,
  X,
} from 'lucide-react';
import type { ParsedImportZip } from '@/src/services/vaultService';

interface ImportExportModalProps {
  open: boolean;
  initialTab: 'export' | 'import';
  totalAccounts: number;
  onExportZip: () => Promise<Blob>;
  onInspectImportZip: (file: File) => Promise<ParsedImportZip>;
  onCommitImportZip: (
    parsed: ParsedImportZip,
    resolutions: Record<string, 'keep_existing' | 'use_imported'>
  ) => Promise<{ imported: number; skipped: number }>;
  onClose: () => void;
}

export function ImportExportModal({
  open,
  initialTab,
  totalAccounts,
  onExportZip,
  onInspectImportZip,
  onCommitImportZip,
  onClose,
}: ImportExportModalProps) {
  const [tab, setTab] = useState<'export' | 'import'>(initialTab);
  const [exporting, setExporting] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsedImport, setParsedImport] = useState<ParsedImportZip | null>(null);
  const [resolutions, setResolutions] = useState<
    Record<string, 'keep_existing' | 'use_imported'>
  >({});

  if (!open) return null;

  const handleDownloadExport = async () => {
    setError(null);
    setExporting(true);
    try {
      const blob = await onExportZip();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'Bank.zip';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export Bank.zip');
    } finally {
      setExporting(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setParsedImport(null);
    setParsing(true);
    try {
      const inspected = await onInspectImportZip(file);
      const defaults: Record<string, 'keep_existing' | 'use_imported'> = {};
      for (const c of inspected.conflicts) {
        defaults[c.recordId] = 'keep_existing';
      }
      setResolutions(defaults);
      setParsedImport(inspected);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid backup archive');
    } finally {
      setParsing(false);
    }
  };

  const handleApplyImport = async () => {
    if (!parsedImport) return;
    setError(null);
    setCommitting(true);
    try {
      await onCommitImportZip(parsedImport, resolutions);
      setParsedImport(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply import');
    } finally {
      setCommitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-export-heading"
    >
      <div className="w-full max-w-xl rounded-2xl border border-slate-800 bg-[#0B1220] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
              <FileArchive className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 id="import-export-heading" className="text-lg font-bold text-white">
                Encrypted Vault Backup & Restore
              </h2>
              <p className="text-xs text-slate-400">
                Archives contain AES-256-GCM JSON envelopes only — never plaintext credentials.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close backup modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Segmented Control */}
        <div className="mt-4 flex gap-1 rounded-lg bg-slate-900 p-1">
          <button
            type="button"
            onClick={() => {
              setTab('export');
              setError(null);
            }}
            className={`flex-1 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
              tab === 'export'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Export Bank.zip
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('import');
              setError(null);
            }}
            className={`flex-1 rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
              tab === 'import'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Import Bank.zip
          </button>
        </div>

        {tab === 'export' ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-sm text-slate-300">
              <p>
                Exports <span className="font-mono text-white">Bank/vault-config.json</span> and{' '}
                <span className="font-mono tabular-nums text-white">{totalAccounts}</span>{' '}
                encrypted <span className="font-mono text-white">bank_&lt;id&gt;.json</span> file(s) into a portable{' '}
                <span className="font-mono text-emerald-400">Bank.zip</span> archive.
              </p>
              <p className="mt-2 text-xs text-slate-400">
                Your master password and encryption keys are never included in the archive.
              </p>
            </div>

            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleDownloadExport}
                disabled={exporting}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>{exporting ? 'Packaging…' : 'Download Bank.zip'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-5 space-y-4">
            <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/60 p-6 text-center transition-colors hover:border-emerald-500/60">
              <Upload className="h-6 w-6 text-emerald-400" aria-hidden="true" />
              <span className="mt-2 text-sm font-medium text-slate-200">
                {parsing ? 'Validating archive…' : 'Select a Bank.zip archive to inspect'}
              </span>
              <span className="mt-1 text-xs text-slate-400">
                All paths and JSON envelopes are strictly schema-validated before import.
              </span>
              <input
                type="file"
                accept=".zip,application/zip"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>

            {parsedImport && (
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/80 p-4">
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
                  <span className="inline-flex items-center gap-1.5 text-emerald-400">
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>{parsedImport.newEnvelopes.length} new record(s)</span>
                  </span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span>{parsedImport.identicalCount} identical</span>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <span className="text-amber-400">
                    {parsedImport.conflicts.length} conflict(s)
                  </span>
                </div>

                {parsedImport.conflicts.length > 0 && (
                  <div className="space-y-2.5 border-t border-slate-800 pt-3">
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Confirm resolution for conflicting record IDs:</span>
                    </p>
                    {parsedImport.conflicts.map((conflict) => (
                      <div
                        key={conflict.recordId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 text-xs"
                      >
                        <div>
                          <p className="font-mono text-slate-100">{conflict.recordId}</p>
                          <p className="text-slate-400">
                            Existing: {conflict.existing.updatedAt.slice(0, 19)} · Import:{' '}
                            {conflict.incoming.updatedAt.slice(0, 19)}
                          </p>
                        </div>
                        <select
                          aria-label={`Resolution for ${conflict.recordId}`}
                          value={resolutions[conflict.recordId] ?? 'keep_existing'}
                          onChange={(e) =>
                            setResolutions((prev) => ({
                              ...prev,
                              [conflict.recordId]: e.target.value as
                                | 'keep_existing'
                                | 'use_imported',
                            }))
                          }
                          className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100"
                        >
                          <option value="keep_existing">Keep Existing</option>
                          <option value="use_imported">Replace with Imported</option>
                        </select>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setParsedImport(null)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
                  >
                    Clear Selection
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyImport}
                    disabled={committing}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                  >
                    {committing ? 'Importing…' : 'Confirm Import'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <p
            className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
            role="alert"
          >
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
