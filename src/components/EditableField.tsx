import { useEffect, useState, type ChangeEvent } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Landmark,
  Pencil,
  Upload,
  X,
} from 'lucide-react';
import { ACCOUNT_TYPES, fieldSchemas, isSafeImageDataUrl } from '@/src/schemas/bankSchema';
import type { BankAccountFormValues, EditableFieldKey } from '@/src/types/vault';

interface EditableFieldProps<K extends EditableFieldKey> {
  field: K;
  label: string;
  value: BankAccountFormValues[K];
  maskedDisplay?: string;
  sensitive?: boolean;
  mono?: boolean;
  inputType?: 'text' | 'url' | 'password' | 'select' | 'logo';
  hrefValue?: string;
  onSave: (field: K, newValue: BankAccountFormValues[K]) => Promise<void>;
}

export const AUTO_REMASK_MS = 30_000;

export function EditableField<K extends EditableFieldKey>({
  field,
  label,
  value,
  maskedDisplay,
  sensitive = false,
  mono = false,
  inputType = 'text',
  hrefValue,
  onSave,
}: EditableFieldProps<K>) {
  const [isEditing, setIsEditing] = useState(false);
  const [isRevealed, setIsRevealed] = useState(false);
  const [editRevealed, setEditRevealed] = useState(false);
  const [draft, setDraft] = useState<string>(String(value));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  useEffect(() => {
    if (!sensitive || !isRevealed) return;
    const timer = window.setTimeout(() => {
      setIsRevealed(false);
    }, AUTO_REMASK_MS);
    return () => window.clearTimeout(timer);
  }, [sensitive, isRevealed]);

  const handleOpenEdit = () => {
    setDraft(String(value));
    setError(null);
    setEditRevealed(false);
    setIsEditing(true);
  };

  const handleCancel = () => {
    setDraft(String(value));
    setError(null);
    setEditRevealed(false);
    setIsEditing(false);
  };

  const handleSave = async () => {
    setError(null);
    const normalized = field === 'ifscCode' ? draft.trim().toUpperCase() : draft;
    const result = fieldSchemas[field].safeParse(normalized);
    if (!result.success) {
      setError(result.error.issues[0]?.message ?? 'Invalid value');
      return;
    }

    setSaving(true);
    try {
      await onSave(field, result.data as BankAccountFormValues[K]);
      setIsEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save change');
    } finally {
      setSaving(false);
    }
  };

  const handleLogoFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      setError('Upload a PNG, JPEG, WEBP, or GIF image (SVG is disallowed).');
      return;
    }
    if (file.size > 500_000) {
      setError('Logo image must be under 500 KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      if (!isSafeImageDataUrl(dataUrl)) {
        setError('Unsupported or invalid image encoding.');
        return;
      }
      setError(null);
      setDraft(dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const displayText =
    sensitive && !isRevealed
      ? maskedDisplay ?? '••••••••••'
      : String(value) || '—';

  return (
    <div
      className="border-b border-slate-800/70 py-1.5"
      data-testid={`editable-field-${field}`}
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] font-medium text-slate-400">
          {label}
        </span>

        {!isEditing ? (
          <div className="flex items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              {inputType === 'logo' ? (
                <div className="flex items-center gap-2.5">
                  {value ? (
                    <img
                      src={String(value)}
                      alt={`${label} preview`}
                      referrerPolicy="no-referrer"
                      className="h-8 w-8 rounded-lg border border-slate-700 bg-slate-900 object-contain p-1"
                    />
                  ) : (
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-400">
                      <Landmark className="h-4 w-4" aria-hidden="true" />
                    </span>
                  )}
                  <span className="truncate text-sm text-slate-300">
                    {value
                      ? String(value).startsWith('data:')
                        ? 'Encrypted image'
                        : String(value)
                      : 'Default bank icon'}
                  </span>
                </div>
              ) : hrefValue ? (
                <a
                  href={hrefValue}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block max-w-full truncate text-sm text-cyan-400 underline-offset-4 hover:underline"
                >
                  {displayText}
                </a>
              ) : (
                <span
                  className={`block truncate text-sm text-slate-100 ${
                    mono ? 'font-mono tabular-nums' : ''
                  }`}
                >
                  {displayText}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {sensitive && (
                <button
                  type="button"
                  onClick={() => setIsRevealed((r) => !r)}
                  aria-label={isRevealed ? `Hide ${label}` : `Show ${label}`}
                  className="rounded-lg border border-slate-800 bg-slate-900/90 p-1.5 text-slate-300 transition-colors hover:border-slate-700 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500"
                >
                  {isRevealed ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={handleOpenEdit}
                aria-label={`Edit ${label}`}
                className="rounded-lg border border-slate-800 bg-slate-900/90 p-1.5 text-slate-300 transition-colors hover:border-emerald-500/50 hover:text-emerald-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {inputType === 'select' ? (
                <select
                  aria-label={label}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  className="min-w-[200px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                >
                  {ACCOUNT_TYPES.map((typeOption) => (
                    <option key={typeOption} value={typeOption}>
                      {typeOption}
                    </option>
                  ))}
                </select>
              ) : inputType === 'logo' ? (
                <div className="flex flex-1 flex-wrap items-center gap-2">
                  <input
                    type="url"
                    aria-label={`${label} URL`}
                    value={draft.startsWith('data:') ? '' : draft}
                    onChange={(e) => setDraft(e.target.value)}
                    placeholder="https://example.com/logo.png or upload image"
                    className="min-w-[200px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800">
                    <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Upload</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={handleLogoFile}
                      className="sr-only"
                    />
                  </label>
                  {draft && (
                    <button
                      type="button"
                      onClick={() => setDraft('')}
                      className="rounded-lg border border-slate-700 px-2.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
                    >
                      Clear
                    </button>
                  )}
                </div>
              ) : inputType === 'password' ? (
                <div className="relative min-w-[200px] flex-1">
                  <input
                    type={editRevealed ? 'text' : 'password'}
                    aria-label={label}
                    autoComplete="new-password"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    className={`w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none ${
                      mono ? 'font-mono tabular-nums' : ''
                    }`}
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => setEditRevealed((r) => !r)}
                    aria-label={editRevealed ? `Hide ${label} input` : `Show ${label} input`}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-200"
                  >
                    {editRevealed ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              ) : (
                <input
                  type={inputType}
                  aria-label={label}
                  value={draft}
                  onChange={(e) =>
                    setDraft(
                      field === 'ifscCode'
                        ? e.target.value.toUpperCase()
                        : e.target.value
                    )
                  }
                  className={`min-w-[200px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none ${
                    mono || field === 'ifscCode' ? 'font-mono tabular-nums' : ''
                  }`}
                  autoFocus
                />
              )}

              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-60"
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{saving ? 'Saving…' : 'Save'}</span>
              </button>

              <button
                type="button"
                onClick={handleCancel}
                disabled={saving}
                className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancel</span>
              </button>
            </div>

            {error && (
              <p className="text-xs text-rose-400" role="alert">
                {error}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
