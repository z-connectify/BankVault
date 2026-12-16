import { useState } from 'react';
import { AlertTriangle, GitMerge, X } from 'lucide-react';
import type { ConflictItem } from '@/src/types/vault';
import { formatSyncTimestamp } from '@/src/utils/masking';

interface ConflictResolutionModalProps {
  open: boolean;
  conflicts: ConflictItem[];
  onResolve: (
    conflict: ConflictItem,
    choice: 'keep_local' | 'keep_remote' | 'use_merged'
  ) => Promise<void>;
  onClose: () => void;
}

export function ConflictResolutionModal({
  open,
  conflicts,
  onResolve,
  onClose,
}: ConflictResolutionModalProps) {
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open || conflicts.length === 0) return null;

  const handleChoice = async (
    conflict: ConflictItem,
    choice: 'keep_local' | 'keep_remote' | 'use_merged'
  ) => {
    setError(null);
    setResolvingId(conflict.recordId);
    try {
      await onResolve(conflict, choice);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve conflict');
    } finally {
      setResolvingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/85 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="conflict-modal-title"
    >
      <div className="my-8 w-full max-w-2xl rounded-2xl border border-slate-800 bg-[#0B1220] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 id="conflict-modal-title" className="text-lg font-bold text-white">
                Google Drive Sync Conflict Detected
              </h2>
              <p className="text-xs text-slate-400">
                Both local and remote versions changed. Recoverable snapshots of both copies are preserved before replacement.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close conflict resolution dialog"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          {conflicts.map((conflict) => {
            const busy = resolvingId === conflict.recordId;
            return (
              <div
                key={conflict.recordId}
                className="space-y-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-sm font-semibold text-white">
                    {conflict.fileName}
                  </span>
                  <span className="text-xs text-slate-400">
                    Detected {formatSyncTimestamp(conflict.detectedAt)}
                  </span>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-xs">
                    <p className="font-semibold text-cyan-300">Local Copy</p>
                    <p className="mt-1 tabular-nums text-slate-400">
                      Updated: {formatSyncTimestamp(conflict.localEnvelope.updatedAt)}
                    </p>
                    {conflict.localRecord && (
                      <div className="mt-2 space-y-1 text-slate-200">
                        <p>Bank: {conflict.localRecord.bankName}</p>
                        <p className="font-mono">IFSC: {conflict.localRecord.ifscCode}</p>
                        <p>Type: {conflict.localRecord.accountType}</p>
                      </div>
                    )}
                  </div>

                  <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-xs">
                    <p className="font-semibold text-emerald-300">Google Drive Copy</p>
                    <p className="mt-1 tabular-nums text-slate-400">
                      Updated: {formatSyncTimestamp(conflict.remoteEnvelope.updatedAt)}
                    </p>
                    {conflict.remoteRecord && (
                      <div className="mt-2 space-y-1 text-slate-200">
                        <p>Bank: {conflict.remoteRecord.bankName}</p>
                        <p className="font-mono">IFSC: {conflict.remoteRecord.ifscCode}</p>
                        <p>Type: {conflict.remoteRecord.accountType}</p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2.5">
                  {conflict.canAutoMerge && conflict.mergedRecord && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleChoice(conflict, 'use_merged')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60"
                    >
                      <GitMerge className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Use Safe Auto-Merge</span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleChoice(conflict, 'keep_local')}
                    className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-60"
                  >
                    Keep Local Copy
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleChoice(conflict, 'keep_remote')}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60"
                  >
                    Keep Google Drive Copy
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {error && (
          <p className="mt-4 text-xs text-rose-400" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
