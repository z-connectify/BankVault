import {
  AlertTriangle,
  Cloud,
  CloudOff,
  FolderCheck,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { TARGET_GOOGLE_ACCOUNT_EMAIL } from '@/src/services/googleAuthService';
import type { DriveConnectionMetadata, GlobalSyncStatus } from '@/src/types/vault';
import { formatSyncTimestamp } from '@/src/utils/masking';

interface DriveSyncStatusProps {
  status: GlobalSyncStatus;
  driveConn: DriveConnectionMetadata;
  targetAccountEmail?: string;
  isTargetAccountMismatch?: boolean;
  syncError: string | null;
  isConnecting: boolean;
  isSyncing: boolean;
  onConnect: () => void;
  onSwitchToTarget?: () => void;
  onSyncNow: () => void;
  onDisconnect: () => void;
  onReviewConflicts: () => void;
  conflictCount: number;
}

const STATUS_META: Record<
  GlobalSyncStatus,
  { label: string; colorClass: string; Icon: typeof Cloud }
> = {
  drive_not_connected: {
    label: 'Drive Not Connected',
    colorClass: 'text-slate-300',
    Icon: CloudOff,
  },
  connecting: {
    label: 'Connecting',
    colorClass: 'text-cyan-400',
    Icon: RefreshCw,
  },
  connected: {
    label: 'Connected',
    colorClass: 'text-emerald-400',
    Icon: FolderCheck,
  },
  syncing: {
    label: 'Syncing',
    colorClass: 'text-cyan-400',
    Icon: RefreshCw,
  },
  synced: {
    label: 'Synced',
    colorClass: 'text-emerald-400',
    Icon: Cloud,
  },
  pending_upload: {
    label: 'Pending Upload',
    colorClass: 'text-amber-400',
    Icon: Cloud,
  },
  offline: {
    label: 'Offline',
    colorClass: 'text-amber-400',
    Icon: WifiOff,
  },
  sync_failed: {
    label: 'Sync Failed',
    colorClass: 'text-rose-400',
    Icon: AlertTriangle,
  },
  conflict_detected: {
    label: 'Conflict Detected',
    colorClass: 'text-rose-400',
    Icon: AlertTriangle,
  },
};

export function DriveSyncStatus({
  status,
  driveConn,
  targetAccountEmail = TARGET_GOOGLE_ACCOUNT_EMAIL,
  isTargetAccountMismatch = false,
  syncError,
  isConnecting,
  isSyncing,
  onConnect,
  onSwitchToTarget,
  onSyncNow,
  onDisconnect,
  onReviewConflicts,
  conflictCount,
}: DriveSyncStatusProps) {
  const meta = STATUS_META[status];
  const StatusIcon = meta.Icon;
  const isConnected =
    status !== 'drive_not_connected' &&
    status !== 'connecting' &&
    Boolean(driveConn.folderId);

  return (
    <div
      className="rounded-xl border border-slate-800/90 bg-[#0B1220]/90 px-4 py-3 backdrop-blur-md"
      data-testid="drive-sync-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusIcon
              className={`h-3.5 w-3.5 ${meta.colorClass} ${
                status === 'syncing' || status === 'connecting' ? 'animate-spin' : ''
              }`}
              aria-hidden="true"
            />
            <span className={`text-xs font-semibold ${meta.colorClass}`}>
              {meta.label}
            </span>
            {driveConn.connectedEmail ? (
              <>
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span
                  title={driveConn.connectedEmail}
                  data-testid="drive-connected-email"
                  className={`max-w-[180px] truncate text-xs ${
                    isTargetAccountMismatch ? 'font-medium text-amber-300' : 'text-slate-300'
                  }`}
                >
                  {driveConn.connectedEmail}
                </span>
              </>
            ) : (
              <>
                <span className="text-slate-600" aria-hidden="true">
                  ·
                </span>
                <span
                  title={`Target Google Account: ${targetAccountEmail}`}
                  className="max-w-[180px] truncate text-[11px] text-slate-400"
                >
                  Target: {targetAccountEmail}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
            <span>
              Folder: <span className="font-mono text-slate-200">{driveConn.folderName || 'Bank'}/</span>
            </span>
            {driveConn.folderId && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  title={`Bank Folder ID: ${driveConn.folderId}`}
                  data-testid="drive-folder-id"
                  className="max-w-[125px] truncate font-mono text-[10px] text-slate-400"
                >
                  ID: {driveConn.folderId}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">
              Last synced: {formatSyncTimestamp(driveConn.lastSyncedAt)}
            </span>
          </div>

          {isTargetAccountMismatch && (
            <div
              role="status"
              data-testid="drive-account-mismatch-banner"
              className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-amber-300"
            >
              <span>
                Mismatch: target is <span className="font-mono">{targetAccountEmail}</span>
              </span>
              {onSwitchToTarget && (
                <button
                  type="button"
                  onClick={onSwitchToTarget}
                  disabled={isConnecting}
                  className="rounded border border-amber-500/50 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 disabled:opacity-60"
                >
                  Switch Account
                </button>
              )}
            </div>
          )}

          {syncError && (
            <p className="text-[11px] text-rose-400" role="alert">
              {syncError}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {conflictCount > 0 && (
            <button
              type="button"
              onClick={onReviewConflicts}
              className="whitespace-nowrap shrink-0 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
            >
              Conflicts ({conflictCount})
            </button>
          )}

          {!isConnected ? (
            <button
              type="button"
              onClick={onConnect}
              disabled={isConnecting}
              className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-slate-900 shadow-sm transition-colors hover:bg-slate-100 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <svg
                className="h-3.5 w-3.5 shrink-0"
                viewBox="0 0 48 48"
                aria-hidden="true"
              >
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <span>{isConnecting ? 'Connecting…' : 'Connect Google Drive'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onSyncNow}
                disabled={isSyncing || status === 'offline'}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <RefreshCw
                  className={`h-3 w-3 ${isSyncing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{isSyncing ? 'Syncing…' : 'Sync Now'}</span>
              </button>
              <button
                type="button"
                onClick={onDisconnect}
                className="whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500"
              >
                Disconnect Google Drive
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

