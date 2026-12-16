import { useEffect, useState, type ChangeEvent } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Landmark,
  RotateCcw,
  Save,
  Upload,
  X,
} from 'lucide-react';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import {
  ACCOUNT_TYPES,
  bankAccountFormSchema,
  isSafeImageDataUrl,
} from '@/src/schemas/bankSchema';
import type { BankAccountFormValues } from '@/src/types/vault';
import { isHttpsPreferredWarning } from '@/src/utils/masking';

interface BankFormProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialValues?: BankAccountFormValues;
  onSubmit: (values: BankAccountFormValues) => Promise<void>;
  onClose: () => void;
}

const EMPTY_VALUES: BankAccountFormValues = {
  bankName: '',
  bankUrl: '',
  bankLogo: '',
  accountNumber: '',
  accountType: 'Savings',
  customerId: '',
  ifscCode: '',
  userId: '',
  loginPassword: '',
  transactionPassword: '',
  cardNumber: '',
  cardCvv: '',
  cardPin: '',
};

export function BankForm({
  open,
  mode,
  initialValues,
  onSubmit,
  onClose,
}: BankFormProps) {
  const [showLoginPwd, setShowLoginPwd] = useState(false);
  const [showTxPwd, setShowTxPwd] = useState(false);
  const [showCardCvv, setShowCardCvv] = useState(false);
  const [showCardPin, setShowCardPin] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<BankAccountFormValues>({
    resolver: zodResolver(bankAccountFormSchema),
    defaultValues: initialValues ?? EMPTY_VALUES,
    mode: 'onBlur',
  });

  useEffect(() => {
    if (open) {
      reset(initialValues ?? EMPTY_VALUES);
      setSubmitError(null);
      setLogoError(null);
      setShowLoginPwd(false);
      setShowTxPwd(false);
      setShowCardCvv(false);
      setShowCardPin(false);
    }
  }, [open, initialValues, reset]);

  if (!open) return null;

  const currentLogo = watch('bankLogo');
  const currentUrl = watch('bankUrl');
  const showHttpsWarning = currentUrl && isHttpsPreferredWarning(currentUrl);

  const handleRequestClose = () => {
    if (isDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onClose();
    }
  };

  const handleLogoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      setLogoError('Upload a PNG, JPEG, WEBP, or GIF image (SVG is not permitted).');
      return;
    }
    if (file.size > 500_000) {
      setLogoError('Logo image must be under 500 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      if (!isSafeImageDataUrl(dataUrl)) {
        setLogoError('Invalid image format.');
        return;
      }
      setLogoError(null);
      setValue('bankLogo', dataUrl, { shouldDirty: true, shouldValidate: true });
    };
    reader.readAsDataURL(file);
  };

  const onValidSubmit = async (values: BankAccountFormValues) => {
    setSubmitError(null);
    try {
      await onSubmit({
        ...values,
        ifscCode: values.ifscCode.trim().toUpperCase(),
      });
      onClose();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to save bank details'
      );
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bank-form-heading"
    >
      <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-800 bg-[#0B1220] shadow-2xl">
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-800 px-6 pb-3 pt-4">
          <div>
            <h2 id="bank-form-heading" className="text-lg font-bold text-white">
              {mode === 'create' ? 'Add Bank Details' : 'Edit All Bank Details'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              All account, login, and debit card fields are encrypted locally with AES-256-GCM before saving to IndexedDB and Google Drive.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRequestClose}
            aria-label="Close bank form"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onValidSubmit)} className="flex min-h-0 flex-1 flex-col" noValidate>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
          {/* Section 1: Bank Information */}
          <fieldset className="space-y-3">
            <legend className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Bank Information
            </legend>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="field-bankName"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Bank Name *
                </label>
                <input
                  id="field-bankName"
                  type="text"
                  placeholder="e.g. State Bank of India"
                  {...register('bankName')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                {errors.bankName && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.bankName.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="field-bankUrl"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Bank URL *
                </label>
                <input
                  id="field-bankUrl"
                  type="url"
                  placeholder="https://retail.onlinesbi.sbi"
                  {...register('bankUrl')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                {errors.bankUrl && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.bankUrl.message}
                  </p>
                )}
                {showHttpsWarning && !errors.bankUrl && (
                  <p className="mt-1 text-xs text-amber-400">
                    HTTPS is strongly recommended for banking portals.
                  </p>
                )}
              </div>
            </div>

            <div>
              <label
                htmlFor="field-bankLogo"
                className="mb-1.5 block text-xs font-medium text-slate-200"
              >
                Bank Logo (URL or Image Upload)
              </label>
              <div className="flex flex-wrap items-center gap-3">
                {currentLogo ? (
                  <img
                    src={currentLogo}
                    alt="Bank logo preview"
                    referrerPolicy="no-referrer"
                    className="h-11 w-11 shrink-0 rounded-lg border border-slate-700 bg-slate-900 object-contain p-1"
                  />
                ) : (
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-400">
                    <Landmark className="h-5 w-5" aria-hidden="true" />
                  </div>
                )}

                <input
                  id="field-bankLogo"
                  type="url"
                  placeholder="https://example.com/bank-logo.png"
                  value={currentLogo.startsWith('data:') ? '' : currentLogo}
                  onChange={(e) =>
                    setValue('bankLogo', e.target.value, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                  }
                  className="min-w-[200px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />

                <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800">
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Upload Image</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleLogoUpload}
                    className="sr-only"
                  />
                </label>

                {currentLogo && (
                  <button
                    type="button"
                    onClick={() =>
                      setValue('bankLogo', '', { shouldDirty: true, shouldValidate: true })
                    }
                    className="rounded-lg border border-slate-700 px-2.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    Clear
                  </button>
                )}
              </div>
              {(errors.bankLogo || logoError) && (
                <p className="mt-1 text-xs text-rose-400" role="alert">
                  {logoError ?? errors.bankLogo?.message}
                </p>
              )}
            </div>
          </fieldset>

          {/* Section 2: Account Information */}
          <fieldset className="space-y-3 border-t border-slate-800 pt-3.5">
            <legend className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Account Information
            </legend>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="field-accountNumber"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Account Number *
                </label>
                <input
                  id="field-accountNumber"
                  type="text"
                  inputMode="numeric"
                  placeholder="Preserves leading zeros (e.g. 000123456789)"
                  {...register('accountNumber')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm tabular-nums text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                {errors.accountNumber && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.accountNumber.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="field-accountType"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Account Type *
                </label>
                <select
                  id="field-accountType"
                  {...register('accountType')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                >
                  {ACCOUNT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                {errors.accountType && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.accountType.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="field-customerId"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Customer ID *
                </label>
                <input
                  id="field-customerId"
                  type="text"
                  placeholder="e.g. 00987654"
                  {...register('customerId')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm tabular-nums text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                {errors.customerId && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.customerId.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="field-ifscCode"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  IFSC Code *
                </label>
                <input
                  id="field-ifscCode"
                  type="text"
                  maxLength={11}
                  placeholder="e.g. SBIN0001234"
                  {...register('ifscCode', {
                    onChange: (e) => {
                      e.target.value = e.target.value.toUpperCase();
                    },
                  })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm uppercase tabular-nums text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                {errors.ifscCode && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.ifscCode.message}
                  </p>
                )}
              </div>
            </div>
          </fieldset>

          {/* Section 3: Login Credentials */}
          <fieldset className="space-y-3 border-t border-slate-800 pt-3.5">
            <legend className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Login Credentials
            </legend>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="field-userId"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  User ID *
                </label>
                <input
                  id="field-userId"
                  type="text"
                  autoComplete="off"
                  placeholder="Netbanking username"
                  {...register('userId')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                {errors.userId && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.userId.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="field-loginPassword"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Login Password *
                </label>
                <div className="relative">
                  <input
                    id="field-loginPassword"
                    type={showLoginPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Login password"
                    {...register('loginPassword')}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPwd((s) => !s)}
                    aria-label={showLoginPwd ? 'Hide login password' : 'Show login password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
                  >
                    {showLoginPwd ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {errors.loginPassword && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.loginPassword.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="field-transactionPassword"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Transaction Password *
                </label>
                <div className="relative">
                  <input
                    id="field-transactionPassword"
                    type={showTxPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Transaction password"
                    {...register('transactionPassword')}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 font-mono text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowTxPwd((s) => !s)}
                    aria-label={
                      showTxPwd
                        ? 'Hide transaction password'
                        : 'Show transaction password'
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
                  >
                    {showTxPwd ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {errors.transactionPassword && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.transactionPassword.message}
                  </p>
                )}
              </div>
            </div>
          </fieldset>

          {/* Section 4: Debit Card Details */}
          <fieldset className="space-y-3 border-t border-slate-800 pt-3.5">
            <legend className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Debit Card Details
            </legend>

            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="field-cardNumber"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Card Number
                </label>
                <input
                  id="field-cardNumber"
                  type="text"
                  inputMode="numeric"
                  maxLength={23}
                  autoComplete="off"
                  placeholder="12–19 digits"
                  {...register('cardNumber')}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm tabular-nums text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                {errors.cardNumber && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.cardNumber.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="field-cardCvv"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Card CVV
                </label>
                <div className="relative">
                  <input
                    id="field-cardCvv"
                    type={showCardCvv ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={4}
                    autoComplete="new-password"
                    placeholder="3–4 digits"
                    {...register('cardCvv')}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 font-mono text-sm tabular-nums text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCardCvv((s) => !s)}
                    aria-label={showCardCvv ? 'Hide card CVV' : 'Show card CVV'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
                  >
                    {showCardCvv ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {errors.cardCvv && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.cardCvv.message}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="field-cardPin"
                  className="mb-1.5 block text-xs font-medium text-slate-200"
                >
                  Card PIN
                </label>
                <div className="relative">
                  <input
                    id="field-cardPin"
                    type={showCardPin ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={6}
                    autoComplete="new-password"
                    placeholder="4–6 digits"
                    {...register('cardPin')}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 font-mono text-sm tabular-nums text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCardPin((s) => !s)}
                    aria-label={showCardPin ? 'Hide card PIN' : 'Show card PIN'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
                  >
                    {showCardPin ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                {errors.cardPin && (
                  <p className="mt-1 text-xs text-rose-400" role="alert">
                    {errors.cardPin.message}
                  </p>
                )}
              </div>
            </div>
          </fieldset>

          {submitError && (
            <div
              className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
              role="alert"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}
          </div>

          {/* Action Row */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-slate-800 px-6 py-3">
            <button
              type="button"
              onClick={() => reset(initialValues ?? EMPTY_VALUES)}
              className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset Form</span>
            </button>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleRequestClose}
                className="whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-300 transition-colors hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
              >
                <Save className="h-4 w-4" aria-hidden="true" />
                <span>{isSubmitting ? 'Encrypting & Saving…' : 'Save Bank Details'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Discard unsaved changes?"
        description="You have unsaved changes in this bank account form. Closing now will discard your edits."
        confirmLabel="Discard Changes"
        cancelLabel="Keep Editing"
        tone="danger"
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </div>
  );
}
