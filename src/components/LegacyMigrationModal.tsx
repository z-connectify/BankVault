import { useEffect, useState } from 'react';
import { AlertTriangle, Download, Lock, ShieldCheck, X } from 'lucide-react';
import type { LegacyMigrationResult, LegacyPlaintextFile } from '@/src/types/vault';

interface LegacyMigrationModalProps {
  open: boolean;
  files: LegacyPlaintextFile[];
  isUnlocked: boolean;
  isMigrating: boolean;
  onUnlockClick: () => void;
  onExportEncryptedBackup?: () => Promise<Blob>;
  onMigrate: (options?: { deleteOriginals?: boolean }) => Promise<LegacyMigrationResult>;
  onClose: () => void;
}

export function LegacyMigrationModal({
  open,
  files,
  isUnlocked,
  isMigrating,
  onUnlockClick,
  onExportEncryptedBackup,
  onMigrate,
  onClose,
}: LegacyMigrationModalProps) {
  const [result, setResult] = useState<LegacyMigrationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteOriginals, setDeleteOriginals] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);

  useEffect(() => {
    if (!open || !isUnlocked) {
      setResult(null);
      setError(null);
    }
  }, [open, isUnlocked]);

  if (!open || files.length === 0) return null;

  const handleDownloadEncryptedBackup = async () => {
    if (!onExportEncryptedBackup || !isUnlocked) return;
    setError(null);
    setExportingBackup(true);
    try {
      const blob = await onExportEncryptedBackup();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Bank-legacy-encrypted-${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate encrypted backup');
    } finally {
      setExportingBackup(false);
    }
  };

  const handleRunMigration = async () => {
    setError(null);
    setResult(null);
    try {
      const outcome = await onMigrate({ deleteOriginals });
      setResult(outcome);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Migration failed');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legacy-migration-heading"
    >
      <div className="w-full max-w-xl rounded-2xl border border-slate-800 bg-[#0B1220] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 id="legacy-migration-heading" className="text-lg font-bold text-white">
                Unencrypted Legacy Files Detected in Bank/
              </h2>
              <p className="text-xs text-slate-400">
                Existing records remain untouched until you unlock and run encrypted migration. Plaintext exports are disabled.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close legacy migration dialog"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4">
          <ul className="max-h-40 divide-y divide-slate-800 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/70 text-xs">
            {files.map((file) => (
              <li
                key={file.driveFileId}
                className="flex items-center justify-between gap-3 px-3 py-2"
              >
                <span className="font-mono text-slate-200">{file.fileName}</span>
                <span className="text-amber-300">Unencrypted JSON</span>
              </li>
            ))}
          </ul>

          {isUnlocked && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={deleteOriginals}
                onChange={(e) => setDeleteOriginals(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
              />
              <span>
                After encrypted upload and post-upload decryption verification succeed, delete the original unencrypted file(s) from Google Drive <span className="font-mono text-slate-200">Bank/</span>.
              </span>
            </label>
          )}

          {result && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              Verified &amp; encrypted {result.migratedCount} record(s).
              {!deleteOriginals && result.migratedCount > 0 && (
                <p className="mt-1 text-amber-200">
                  Original legacy files were left in Google Drive until you choose to delete them.
                </p>
              )}
              {result.failed.length > 0 && (
                <ul className="mt-2 list-disc pl-4 text-rose-300">
                  {result.failed.map((f) => (
                    <li key={f.fileName}>
                      {f.fileName}: {f.error}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {error && (
            <p className="text-xs text-rose-400" role="alert">
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
            {onExportEncryptedBackup && (
              <button
                type="button"
                disabled={!isUnlocked || exportingBackup || isMigrating}
                onClick={() => {
                  void handleDownloadEncryptedBackup();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {exportingBackup
                    ? 'Encrypting Archive…'
                    : isUnlocked
                      ? 'Download Encrypted Backup (.zip)'
                      : 'Unlock to Export Encrypted Backup'}
                </span>
              </button>
            )}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                Later
              </button>

              {!isUnlocked ? (
                <button
                  type="button"
                  onClick={onUnlockClick}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-500"
                >
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Unlock Vault to Migrate</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isMigrating}
                  onClick={() => {
                    void handleRunMigration();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isMigrating ? 'Encrypting & Verifying…' : 'Encrypt & Verify Now'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
