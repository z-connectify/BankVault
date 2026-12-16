import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  FolderCheck,
  Loader2,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  AccountSwitchMigrationResult,
  AccountSwitchSummary,
} from '@/src/types/vault';

interface AccountSwitchModalProps {
  open: boolean;
  summary: AccountSwitchSummary | null;
  isMigrating: boolean;
  progressMessage: string | null;
  onConfirm: (
    mode: 'migrate_to_target' | 'use_target_only'
  ) => Promise<AccountSwitchMigrationResult>;
  onCancel: () => Promise<void>;
}

export function AccountSwitchModal({
  open,
  summary,
  isMigrating,
  progressMessage,
  onConfirm,
  onCancel,
}: AccountSwitchModalProps) {
  const [error, setError] = useState<string | null>(null);

  if (!open || !summary) return null;

  const handleAction = async (mode: 'migrate_to_target' | 'use_target_only') => {
    setError(null);
    try {
      await onConfirm(mode);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to complete account switch.'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-switch-heading"
    >
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0B1220] shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
              <ArrowRightLeft className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="account-switch-heading"
                className="text-lg font-semibold text-slate-100"
              >
                Confirm Google Drive Account Switch
              </h2>
              <p className="text-xs text-slate-400">
                Inspecting existing records before writing to the new Drive folder
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onCancel()}
            disabled={isMigrating}
            aria-label="Cancel Google Drive account switch"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {!summary.isTargetAccountMatch && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-3 text-xs text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Signed-in account differs from target {summary.targetAccountEmail}
                </p>
                <p className="text-amber-100/80">
                  Signed in as <span className="font-mono">{summary.signedInEmail ?? 'unknown'}</span>. You can cancel and sign in with <span className="font-mono">{summary.targetAccountEmail}</span>, or continue with this account.
                </p>
              </div>
            </div>
          )}

          <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">New Signed-In Account</span>
              <span className="font-mono font-semibold text-emerald-300">
                {summary.signedInEmail ?? 'Unknown'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400">Target Account</span>
              <span className="font-mono text-slate-200">{summary.targetAccountEmail}</span>
            </div>
            {summary.previousAccountEmail && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Previous Drive Account</span>
                <span className="font-mono text-slate-300">{summary.previousAccountEmail}</span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2">
              <span className="flex items-center gap-1.5 text-slate-400">
                <FolderCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>Target Folder</span>
              </span>
              <span className="font-mono text-slate-200">
                Bank/ ({summary.targetFolderId})
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5 text-center">
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
              <p className="font-mono text-lg font-bold tabular-nums text-white">
                {summary.localOnlyCount}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Local-Only Records</p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
              <p className="font-mono text-lg font-bold tabular-nums text-cyan-300">
                {summary.previousDriveSyncedCount}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Cached From Old Drive</p>
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
              <p className="font-mono text-lg font-bold tabular-nums text-emerald-300">
                {summary.targetAccountRecordCount}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">Already in Target Drive</p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-3 text-xs text-slate-300">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <p className="leading-relaxed">
              Your previous Google Drive account&apos;s <span className="font-mono">Bank/</span> files will never be deleted or modified. Encrypted local backups are automatically captured in IndexedDB before proceeding.
            </p>
          </div>

          {progressMessage && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
              <span>{progressMessage}</span>
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
            >
              {error}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-slate-800 px-6 py-4">
          <button
            type="button"
            disabled={isMigrating}
            onClick={() => void handleAction('migrate_to_target')}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60"
          >
            {isMigrating ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              Migrate &amp; Sync {summary.localOnlyCount + summary.previousDriveSyncedCount} Record(s) to This Account
            </span>
          </button>

          <button
            type="button"
            disabled={isMigrating}
            onClick={() => void handleAction('use_target_only')}
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 disabled:opacity-60"
          >
            Use Target Account Cloud Vault Only (Keep Local Backups)
          </button>

          <button
            type="button"
            disabled={isMigrating}
            onClick={() => void onCancel()}
            className="w-full rounded-lg px-4 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:text-slate-200 disabled:opacity-60"
          >
            Cancel Switch
          </button>
        </div>
      </div>
    </div>
  );
}
