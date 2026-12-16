import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RotateCcw,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  masterPasswordSchema,
  MIN_MASTER_PASSWORD_LENGTH,
  RECOMMENDED_MASTER_PASSWORD_LENGTH,
} from '@/src/schemas/bankSchema';
import { TARGET_GOOGLE_ACCOUNT_EMAIL } from '@/src/services/googleAuthService';
import type {
  ChangeMasterPasswordResult,
  DriveConnectionMetadata,
  PasswordRotationState,
} from '@/src/types/vault';
import { formatSyncTimestamp } from '@/src/utils/masking';
import { evaluatePassphraseStrength } from '@/src/utils/passwordStrength';

interface VaultSettingsModalProps {
  open: boolean;
  isInitialized: boolean;
  isUnlocked?: boolean;
  recommendPasswordUpgrade?: boolean;
  inactivityTimeoutMinutes: number;
  lockOnTabHide?: boolean;
  isChangingPassword: boolean;
  progressMessage: string | null;
  passwordRotationState: PasswordRotationState | null;
  hasDriveFolder: boolean;
  isDriveAuthenticated: boolean;
  isConnectingDrive?: boolean;
  driveConn?: DriveConnectionMetadata;
  targetAccountEmail?: string;
  isTargetAccountMismatch?: boolean;
  isOnline: boolean;
  onConnectDriveAccount?: () => void;
  onChangeInactivityTimeout: (minutes: number) => Promise<void>;
  onChangeLockOnTabHide?: (enabled: boolean) => Promise<void>;
  onChangeMasterPassword: (params: {
    currentPassword: string;
    newPassword: string;
    confirmNewPassword: string;
  }) => Promise<ChangeMasterPasswordResult>;
  onResumeRotation: (newPassword: string) => Promise<ChangeMasterPasswordResult>;
  onRollbackRotation: (oldPassword: string) => Promise<{ restoredCount: number }>;
  onRequestSetupVault: () => void;
  onClose: () => void;
}

export function VaultSettingsModal({
  open,
  isInitialized,
  isUnlocked = true,
  recommendPasswordUpgrade = false,
  inactivityTimeoutMinutes,
  lockOnTabHide = false,
  isChangingPassword,
  progressMessage,
  passwordRotationState,
  hasDriveFolder,
  isDriveAuthenticated,
  isConnectingDrive = false,
  driveConn,
  targetAccountEmail = TARGET_GOOGLE_ACCOUNT_EMAIL,
  isTargetAccountMismatch = false,
  isOnline,
  onConnectDriveAccount,
  onChangeInactivityTimeout,
  onChangeLockOnTabHide,
  onChangeMasterPassword,
  onResumeRotation,
  onRollbackRotation,
  onRequestSetupVault,
  onClose,
}: VaultSettingsModalProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [recoveryMode, setRecoveryMode] = useState<'resume' | 'rollback'>('resume');
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [showRecoveryPwd, setShowRecoveryPwd] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const clearSensitiveFields = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setRecoveryPassword('');
    setShowCurrent(false);
    setShowNew(false);
    setShowConfirm(false);
    setShowRecoveryPwd(false);
  };

  useEffect(() => {
    if (open) {
      clearSensitiveFields();
      setError(null);
      setSuccessMessage(null);
      setRecoveryMode('resume');
    } else {
      clearSensitiveFields();
    }
  }, [open]);

  useEffect(() => {
    if (!isUnlocked) {
      clearSensitiveFields();
    }
  }, [isUnlocked]);

  if (!open) return null;

  const newStrength = newPassword ? evaluatePassphraseStrength(newPassword) : null;

  const handleClose = () => {
    if (isChangingPassword) return;
    clearSensitiveFields();
    setError(null);
    setSuccessMessage(null);
    onClose();
  };

  const handleSubmitPasswordChange = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    if (!currentPassword) {
      setError('Enter your current master password.');
      return;
    }

    const parsedNew = masterPasswordSchema.safeParse(newPassword);
    if (!parsedNew.success) {
      setError(parsedNew.error.issues[0]?.message ?? 'New master password is invalid.');
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setError('New master password confirmation does not match.');
      return;
    }

    if (newPassword === currentPassword) {
      setError('New master password must be different from your current master password.');
      return;
    }

    try {
      const outcome = await onChangeMasterPassword({
        currentPassword,
        newPassword,
        confirmNewPassword,
      });
      clearSensitiveFields();
      setSuccessMessage(
        `Master password changed and verified across ${outcome.verifiedCount} record(s)${outcome.cloudUpdated ? ' and Google Drive Bank/' : ''}.`
      );
    } catch (err) {
      clearSensitiveFields();
      setError(
        err instanceof Error ? err.message : 'Unable to change master password.'
      );
    }
  };

  const handleSubmitRecovery = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    if (!recoveryPassword) {
      setError(
        recoveryMode === 'resume'
          ? 'Enter the new master password to resume migration.'
          : 'Enter your previous master password to roll back.'
      );
      return;
    }

    try {
      if (recoveryMode === 'resume') {
        const res = await onResumeRotation(recoveryPassword);
        clearSensitiveFields();
        setSuccessMessage(
          `Migration completed and verified across ${res.verifiedCount} record(s).`
        );
      } else {
        const res = await onRollbackRotation(recoveryPassword);
        clearSensitiveFields();
        setSuccessMessage(
          `Migration rolled back cleanly. ${res.restoredCount} record(s) remain on your previous master password.`
        );
      }
    } catch (err) {
      clearSensitiveFields();
      setError(
        err instanceof Error ? err.message : 'Unable to complete migration recovery.'
      );
    }
  };

  const driveBlockedForChange = hasDriveFolder && (!isDriveAuthenticated || !isOnline);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-settings-heading"
    >
      <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-800 bg-[#0B1220] shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Settings className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 id="vault-settings-heading" className="text-lg font-semibold text-slate-100">
                Vault Settings
              </h2>
              <p className="text-xs text-slate-400">
                Security preferences &amp; zero-knowledge master password management
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isChangingPassword}
            aria-label="Close vault settings"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {/* Google Drive Account Integration Section */}
          <section
            aria-labelledby="settings-drive-heading"
            className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
                  <Cloud className="h-4 w-4" aria-hidden="true" />
                </div>
                <div>
                  <h3
                    id="settings-drive-heading"
                    className="text-sm font-semibold text-slate-100"
                  >
                    Google Drive Account
                  </h3>
                  <p className="text-xs text-slate-400">
                    Encrypted records sync inside <span className="font-mono text-slate-300">Bank/</span> using <span className="font-mono text-slate-300">drive.file</span> scope only.
                  </p>
                </div>
              </div>
              {onConnectDriveAccount && (
                <button
                  type="button"
                  disabled={isConnectingDrive || isChangingPassword}
                  onClick={() => {
                    onConnectDriveAccount();
                  }}
                  className="shrink-0 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition-colors hover:bg-cyan-500/25 disabled:opacity-60"
                >
                  {isConnectingDrive
                    ? 'Connecting…'
                    : isDriveAuthenticated
                      ? isTargetAccountMismatch
                        ? `Switch to ${targetAccountEmail}`
                        : 'Switch Account'
                      : `Connect ${targetAccountEmail}`}
                </button>
              )}
            </div>

            <div className="space-y-1.5 rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Target Account</span>
                <span className="font-mono text-slate-200">{targetAccountEmail}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Connected Account</span>
                <span
                  data-testid="settings-connected-email"
                  className={`font-mono ${
                    isTargetAccountMismatch
                      ? 'font-semibold text-amber-300'
                      : isDriveAuthenticated
                        ? 'text-emerald-300'
                        : 'text-slate-400'
                  }`}
                >
                  {isDriveAuthenticated && driveConn?.connectedEmail
                    ? driveConn.connectedEmail
                    : 'Not connected'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Folder &amp; ID</span>
                <span
                  data-testid="settings-folder-info"
                  className="max-w-[230px] truncate font-mono text-slate-300"
                  title={driveConn?.folderId ?? 'Not resolved yet'}
                >
                  {driveConn?.folderName || 'Bank'}/{' '}
                  {driveConn?.folderId ? `(${driveConn.folderId})` : '(Not linked)'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Last Synced</span>
                <span className="tabular-nums text-slate-300">
                  {formatSyncTimestamp(driveConn?.lastSyncedAt ?? null)}
                </span>
              </div>
            </div>

            {isTargetAccountMismatch && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                <span>
                  Currently connected to <span className="font-mono">{driveConn?.connectedEmail}</span> instead of <span className="font-mono">{targetAccountEmail}</span>. Click Switch above to sign in with <span className="font-mono">{targetAccountEmail}</span>.
                </span>
              </div>
            )}
          </section>

          {/* Auto-lock section */}
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-slate-200">Auto-lock Inactivity Timer</p>
                <p className="text-xs text-slate-400">
                  Automatically wipes unlocked keys from memory when idle.
                </p>
              </div>
              <select
                aria-label="Settings auto-lock timeout"
                value={inactivityTimeoutMinutes}
                disabled={isChangingPassword}
                onChange={(e) => {
                  void onChangeInactivityTimeout(Number(e.target.value));
                }}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value={5}>5 min</option>
                <option value={15}>15 min</option>
                <option value={30}>30 min</option>
                <option value={60}>60 min</option>
              </select>
            </div>

            {onChangeLockOnTabHide && (
              <label className="flex cursor-pointer items-start justify-between gap-3 border-t border-slate-800/80 pt-2.5 text-xs">
                <span>
                  <span className="block font-medium text-slate-200">
                    Auto-lock when tab or window is hidden
                  </span>
                  <span className="text-slate-400">
                    Locks the vault immediately when switching away from this browser tab.
                  </span>
                </span>
                <input
                  type="checkbox"
                  aria-label="Auto-lock when tab or window is hidden"
                  checked={lockOnTabHide}
                  disabled={isChangingPassword}
                  onChange={(e) => {
                    void onChangeLockOnTabHide(e.target.checked);
                  }}
                  className="mt-1 h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
                />
              </label>
            )}
          </div>

          {/* Interrupted Migration Recovery View OR Standard Change Master Password Form */}
          {passwordRotationState ? (
            <section
              aria-labelledby="migration-recovery-heading"
              className="space-y-4 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="mt-0.5 h-5 w-5 shrink-0 text-amber-400"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <h3
                    id="migration-recovery-heading"
                    className="text-sm font-semibold text-amber-200"
                  >
                    Pending Password Migration Recovery
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-300">
                    A previous password change was interrupted ({passwordRotationState.completedRecordIds.length} of{' '}
                    {passwordRotationState.newEnvelopes.length} remote file(s) updated). Both encrypted sets are safely preserved in IndexedDB.
                  </p>
                  {passwordRotationState.lastError && (
                    <p className="text-[11px] text-rose-300">
                      Last error: {passwordRotationState.lastError}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryMode('resume');
                    setRecoveryPassword('');
                    setError(null);
                  }}
                  disabled={isChangingPassword}
                  className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    recoveryMode === 'resume'
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Resume to New Password
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRecoveryMode('rollback');
                    setRecoveryPassword('');
                    setError(null);
                  }}
                  disabled={isChangingPassword}
                  className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
                    recoveryMode === 'rollback'
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-200'
                      : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  Roll Back to Previous Password
                </button>
              </div>

              <form onSubmit={handleSubmitRecovery} className="space-y-3">
                <div>
                  <label
                    htmlFor="recovery-master-password"
                    className="mb-1.5 block text-xs font-medium text-slate-200"
                  >
                    {recoveryMode === 'resume'
                      ? 'Enter New Master Password to Resume'
                      : 'Enter Previous Master Password to Roll Back'}
                  </label>
                  <div className="relative">
                    <input
                      id="recovery-master-password"
                      type={showRecoveryPwd ? 'text' : 'password'}
                      value={recoveryPassword}
                      disabled={isChangingPassword}
                      onChange={(e) => setRecoveryPassword(e.target.value)}
                      autoComplete="off"
                      placeholder={
                        recoveryMode === 'resume'
                          ? 'Your new master password'
                          : 'Your previous master password'
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowRecoveryPwd((s) => !s)}
                      aria-label={
                        showRecoveryPwd ? 'Hide recovery password' : 'Show recovery password'
                      }
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
                    >
                      {showRecoveryPwd ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                {progressMessage && (
                  <div className="flex items-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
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

                <button
                  type="submit"
                  disabled={isChangingPassword}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-amber-500 disabled:opacity-60"
                >
                  {isChangingPassword ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {recoveryMode === 'resume'
                      ? 'Resume & Verify Migration'
                      : 'Roll Back Migration'}
                  </span>
                </button>
              </form>
            </section>
          ) : (
            <section
              aria-labelledby="change-password-heading"
              className="space-y-4 rounded-xl border border-slate-800 bg-slate-950/60 p-4"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                  <KeyRound className="h-4 w-4" aria-hidden="true" />
                </div>
                <div>
                  <h3
                    id="change-password-heading"
                    className="text-sm font-semibold text-slate-100"
                  >
                    Change Master Password
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-400">
                    Re-encrypts every bank account with a fresh PBKDF2 salt &amp; AES-GCM nonce and updates <span className="font-mono text-slate-300">Bank/vault-config.json</span> in place.
                  </p>
                </div>
              </div>

              {!isInitialized ? (
                <div className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/70 p-3.5 text-xs text-slate-300">
                  <p>
                    Initialize your vault master password first before changing it.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      handleClose();
                      onRequestSetupVault();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Set Master Password</span>
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmitPasswordChange} className="space-y-3.5">
                  {recommendPasswordUpgrade && (
                    <div
                      role="status"
                      className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
                    >
                      Your current master password is shorter than {MIN_MASTER_PASSWORD_LENGTH} characters. Rotating to a {RECOMMENDED_MASTER_PASSWORD_LENGTH}+ character passphrase strengthens offline brute-force resistance.
                    </div>
                  )}

                  {driveBlockedForChange && (
                    <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                      Your vault is linked to Google Drive <span className="font-mono">Bank/</span>. Connect Google Drive while online before changing your master password so remote files update together.
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="settings-current-password"
                      className="mb-1.5 block text-xs font-medium text-slate-200"
                    >
                      Current Master Password
                    </label>
                    <div className="relative">
                      <input
                        id="settings-current-password"
                        type={showCurrent ? 'text' : 'password'}
                        value={currentPassword}
                        disabled={isChangingPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        autoComplete="current-password"
                        placeholder="Enter current master password"
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 pr-10 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurrent((s) => !s)}
                        aria-label={
                          showCurrent
                            ? 'Hide current master password'
                            : 'Show current master password'
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
                      >
                        {showCurrent ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="settings-new-password"
                      className="mb-1.5 block text-xs font-medium text-slate-200"
                    >
                      New Master Password
                    </label>
                    <div className="relative">
                      <input
                        id="settings-new-password"
                        type={showNew ? 'text' : 'password'}
                        value={newPassword}
                        disabled={isChangingPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        autoComplete="new-password"
                        placeholder={`Minimum ${MIN_MASTER_PASSWORD_LENGTH} characters (${RECOMMENDED_MASTER_PASSWORD_LENGTH}+ recommended)`}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 pr-10 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNew((s) => !s)}
                        aria-label={
                          showNew
                            ? 'Hide new master password'
                            : 'Show new master password'
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
                      >
                        {showNew ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    {newStrength ? (
                      <div className="mt-1.5 space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-slate-400">New Passphrase Strength</span>
                          <span
                            className={
                              newStrength.score >= 3
                                ? 'font-semibold text-emerald-400'
                                : newStrength.score === 2
                                  ? 'font-semibold text-cyan-300'
                                  : 'font-semibold text-amber-300'
                            }
                          >
                            {newStrength.label}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400">{newStrength.feedback}</p>
                      </div>
                    ) : (
                      <p className="mt-1 text-[11px] text-slate-400">
                        Minimum {MIN_MASTER_PASSWORD_LENGTH} characters ({RECOMMENDED_MASTER_PASSWORD_LENGTH}+ recommended).
                      </p>
                    )}
                  </div>

                  <div>
                    <label
                      htmlFor="settings-confirm-new-password"
                      className="mb-1.5 block text-xs font-medium text-slate-200"
                    >
                      Confirm New Master Password
                    </label>
                    <div className="relative">
                      <input
                        id="settings-confirm-new-password"
                        type={showConfirm ? 'text' : 'password'}
                        value={confirmNewPassword}
                        disabled={isChangingPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        autoComplete="new-password"
                        placeholder="Re-enter new master password"
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2 pr-10 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirm((s) => !s)}
                        aria-label={
                          showConfirm
                            ? 'Hide confirm new master password'
                            : 'Show confirm new master password'
                        }
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
                      >
                        {showConfirm ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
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

                  {successMessage && (
                    <div
                      role="status"
                      className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
                    >
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{successMessage}</span>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={handleClose}
                      disabled={isChangingPassword}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 disabled:opacity-50"
                    >
                      Close
                    </button>
                    <button
                      type="submit"
                      disabled={isChangingPassword || driveBlockedForChange}
                      className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
                    >
                      {isChangingPassword ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isChangingPassword ? 'Re-encrypting Vault…' : 'Update Master Password'}
                      </span>
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
