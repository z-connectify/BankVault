import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import {
  masterPasswordSchema,
  MIN_MASTER_PASSWORD_LENGTH,
  RECOMMENDED_MASTER_PASSWORD_LENGTH,
} from '@/src/schemas/bankSchema';
import { evaluatePassphraseStrength } from '@/src/utils/passwordStrength';

interface VaultLockScreenProps {
  open: boolean;
  isInitialized: boolean;
  onUnlock: (password: string) => Promise<void>;
  onInitialize: (password: string) => Promise<void>;
  onClose?: () => void;
  title?: string;
}

export function VaultLockScreen({
  open,
  isInitialized,
  onUnlock,
  onInitialize,
  onClose,
  title,
}: VaultLockScreenProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  useEffect(() => {
    if (open) {
      setError(null);
      setShowPassword(false);
      setPassword('');
      setConfirmPassword('');
    }
  }, [open]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  if (!open) return null;

  const strength = !isInitialized && password ? evaluatePassphraseStrength(password) : null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (cooldownSeconds > 0) return;
    setError(null);

    if (!isInitialized) {
      const parsed = masterPasswordSchema.safeParse(password);
      if (!parsed.success) {
        setError(parsed.error.issues[0]?.message ?? 'Invalid master password');
        return;
      }
      if (password !== confirmPassword) {
        setError('Master passwords do not match');
        return;
      }
    } else if (!password) {
      setError('Enter your master password');
      return;
    }

    setSubmitting(true);
    try {
      if (isInitialized) {
        await onUnlock(password);
      } else {
        await onInitialize(password);
      }
      setFailedAttempts(0);
      setCooldownSeconds(0);
      setPassword('');
      setConfirmPassword('');
    } catch (err) {
      const nextFailures = failedAttempts + 1;
      setFailedAttempts(nextFailures);
      if (isInitialized && nextFailures >= 5) {
        const waitSec = nextFailures >= 7 ? 30 : nextFailures === 6 ? 15 : 5;
        setCooldownSeconds(waitSec);
      }
      setError(err instanceof Error ? err.message : 'Unable to unlock vault');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-lock-heading"
    >
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0B1220] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              {isInitialized ? (
                <Lock className="h-5 w-5" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <div>
              <h2
                id="vault-lock-heading"
                className="text-lg font-semibold text-slate-100"
              >
                {title ??
                  (isInitialized
                    ? 'Unlock Secure Banking Vault'
                    : 'Create Vault Master Password')}
              </h2>
              <p className="text-xs text-slate-400">
                {isInitialized
                  ? 'Derives AES-256-GCM key locally via PBKDF2 (600,000 iterations).'
                  : 'Your master password never leaves this browser or reaches Google Drive.'}
              </p>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close vault unlock dialog"
              className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="vault-master-password"
              className="mb-1.5 block text-sm font-medium text-slate-200"
            >
              Master Password
            </label>
            <div className="relative">
              <input
                id="vault-master-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={isInitialized ? 'current-password' : 'new-password'}
                placeholder={
                  isInitialized
                    ? 'Enter your master password'
                    : `Minimum ${MIN_MASTER_PASSWORD_LENGTH} characters (${RECOMMENDED_MASTER_PASSWORD_LENGTH}+ recommended)`
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 pr-10 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                autoFocus
              />
              <button
                type="button"
                onClick={() => setShowPassword((s) => !s)}
                aria-label={showPassword ? 'Hide master password' : 'Show master password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
            {!isInitialized && (
              <div className="mt-2 space-y-1.5">
                {strength ? (
                  <>
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Passphrase Strength</span>
                      <span
                        data-testid="setup-password-strength-label"
                        className={
                          strength.score >= 3
                            ? 'font-semibold text-emerald-400'
                            : strength.score === 2
                              ? 'font-semibold text-cyan-300'
                              : 'font-semibold text-amber-300'
                        }
                      >
                        {strength.label}
                      </span>
                    </div>
                    <div className="grid grid-cols-4 gap-1" aria-hidden="true">
                      {[0, 1, 2, 3].map((idx) => (
                        <span
                          key={idx}
                          className={`h-1 rounded-full ${
                            idx < strength.score
                              ? strength.score >= 3
                                ? 'bg-emerald-500'
                                : strength.score === 2
                                  ? 'bg-cyan-400'
                                  : 'bg-amber-400'
                              : 'bg-slate-800'
                          }`}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-400">{strength.feedback}</p>
                  </>
                ) : (
                  <p className="text-[11px] text-slate-400">
                    Use at least {MIN_MASTER_PASSWORD_LENGTH} characters ({RECOMMENDED_MASTER_PASSWORD_LENGTH}+ multi-word passphrase recommended).
                  </p>
                )}
              </div>
            )}
          </div>

          {!isInitialized && (
            <div>
              <label
                htmlFor="vault-confirm-password"
                className="mb-1.5 block text-sm font-medium text-slate-200"
              >
                Confirm Master Password
              </label>
              <input
                id="vault-confirm-password"
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="Re-enter master password"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>
          )}

          {cooldownSeconds > 0 && (
            <p
              className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
              role="status"
              data-testid="unlock-cooldown-notice"
            >
              Too many failed attempts. Wait {cooldownSeconds}s before retrying (browser UI cooldown only; does not prevent offline brute-force of cached vault files).
            </p>
          )}

          {error && (
            <p
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
              role="alert"
            >
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-300 transition-colors hover:bg-slate-800"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={submitting || cooldownSeconds > 0}
              className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
            >
              <KeyRound className="h-4 w-4" aria-hidden="true" />
              <span>
                {cooldownSeconds > 0
                  ? `Wait ${cooldownSeconds}s`
                  : submitting
                    ? 'Deriving Key…'
                    : isInitialized
                      ? 'Unlock Vault'
                      : 'Initialize & Unlock'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
