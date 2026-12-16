import { useState } from 'react';
import {
  Cloud,
  Edit3,
  Landmark,
  Trash2,
} from 'lucide-react';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { EditableField } from '@/src/components/EditableField';
import type {
  BankAccountFormValues,
  DecryptedBankView,
  EditableFieldKey,
} from '@/src/types/vault';
import {
  formatSyncTimestamp,
  maskAccountNumber,
  maskCardNumber,
  maskCustomerId,
  maskSecret,
} from '@/src/utils/masking';

interface BankDetailsProps {
  item: DecryptedBankView;
  onUpdateField: <K extends EditableFieldKey>(
    recordId: string,
    field: K,
    newValue: BankAccountFormValues[K]
  ) => Promise<void>;
  onEditAll: (item: DecryptedBankView) => void;
  onDelete: (recordId: string) => Promise<void>;
}

const SYNC_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  synced: { label: 'Synced to Google Drive', cls: 'text-emerald-400' },
  pending_upload: { label: 'Pending Drive Upload', cls: 'text-amber-400' },
  pending_update: { label: 'Pending Drive Update', cls: 'text-amber-400' },
  pending_delete: { label: 'Pending Deletion', cls: 'text-rose-400' },
  conflict: { label: 'Conflict Detected', cls: 'text-rose-400' },
  error: { label: 'Sync Error', cls: 'text-rose-400' },
};

export function BankDetails({
  item,
  onUpdateField,
  onEditAll,
  onDelete,
}: BankDetailsProps) {
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const { record, sync } = item;
  const syncBadge = SYNC_STATUS_LABELS[sync.syncStatus] ?? {
    label: sync.syncStatus,
    cls: 'text-slate-400',
  };

  const handleFieldSave = async <K extends EditableFieldKey>(
    field: K,
    newValue: BankAccountFormValues[K]
  ) => {
    await onUpdateField(record.recordId, field, newValue);
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDelete(record.recordId);
      setConfirmDeleteOpen(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="flex h-full min-h-0 flex-col rounded-xl border border-slate-800 bg-[#0B1220]/90 p-4 sm:p-5 backdrop-blur-md"
      data-testid="bank-details-view"
    >
      {/* Header Summary */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800 pb-3 shrink-0 sm:flex-nowrap">
        <div className="flex min-w-0 items-center gap-3">
          {record.bankLogo ? (
            <img
              src={record.bankLogo}
              alt={`${record.bankName} logo`}
              referrerPolicy="no-referrer"
              className="h-10 w-10 shrink-0 rounded-xl border border-slate-700 bg-slate-900 object-contain p-1"
            />
          ) : (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 text-emerald-400">
              <Landmark className="h-5 w-5" aria-hidden="true" />
            </div>
          )}

          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold text-white">{record.bankName}</h2>
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
              <span>{record.accountType}</span>
              <span aria-hidden="true">·</span>
              <span className="truncate font-mono text-slate-300">{sync.fileName}</span>
              <span aria-hidden="true">·</span>
              <span className={`inline-flex items-center gap-1 font-medium ${syncBadge.cls}`}>
                <Cloud className="h-3 w-3" aria-hidden="true" />
                <span>{syncBadge.label}</span>
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onEditAll(item)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Edit All Details</span>
          </button>

          <button
            type="button"
            onClick={() => setConfirmDeleteOpen(true)}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Delete Account</span>
          </button>
        </div>
      </div>

      {/* Individual Field Rows — Every editable field has its own Pencil button */}
      <div className="mt-2 grid flex-1 min-h-0 grid-cols-1 content-start gap-x-6 overflow-y-auto pr-1 md:grid-cols-2">
        <EditableField
          field="bankName"
          label="Bank Name"
          value={record.bankName}
          onSave={handleFieldSave}
        />
        <EditableField
          field="bankUrl"
          label="Bank URL"
          value={record.bankUrl}
          inputType="url"
          hrefValue={record.bankUrl}
          onSave={handleFieldSave}
        />
        <EditableField
          field="bankLogo"
          label="Bank Logo"
          value={record.bankLogo}
          inputType="logo"
          onSave={handleFieldSave}
        />
        <EditableField
          field="accountNumber"
          label="Account Number"
          value={record.accountNumber}
          maskedDisplay={maskAccountNumber(record.accountNumber)}
          sensitive
          mono
          onSave={handleFieldSave}
        />
        <EditableField
          field="accountType"
          label="Account Type"
          value={record.accountType}
          inputType="select"
          onSave={handleFieldSave}
        />
        <EditableField
          field="customerId"
          label="Customer ID"
          value={record.customerId}
          maskedDisplay={maskCustomerId(record.customerId)}
          sensitive
          mono
          onSave={handleFieldSave}
        />
        <EditableField
          field="ifscCode"
          label="IFSC Code"
          value={record.ifscCode}
          mono
          onSave={handleFieldSave}
        />
        <EditableField
          field="userId"
          label="User ID"
          value={record.userId}
          maskedDisplay={maskSecret(record.userId, 8)}
          sensitive
          mono
          onSave={handleFieldSave}
        />
        <EditableField
          field="loginPassword"
          label="Login Password"
          value={record.loginPassword}
          maskedDisplay={maskSecret(record.loginPassword, 10)}
          sensitive
          mono
          inputType="password"
          onSave={handleFieldSave}
        />
        <EditableField
          field="transactionPassword"
          label="Transaction Password"
          value={record.transactionPassword}
          maskedDisplay={maskSecret(record.transactionPassword, 10)}
          sensitive
          mono
          inputType="password"
          onSave={handleFieldSave}
        />
        <EditableField
          field="cardNumber"
          label="Card Number"
          value={record.cardNumber ?? ''}
          maskedDisplay={maskCardNumber(record.cardNumber ?? '')}
          sensitive={Boolean(record.cardNumber)}
          mono
          onSave={handleFieldSave}
        />
        <EditableField
          field="cardCvv"
          label="Card CVV"
          value={record.cardCvv ?? ''}
          maskedDisplay={record.cardCvv ? maskSecret(record.cardCvv, 8) : '—'}
          sensitive={Boolean(record.cardCvv)}
          mono
          inputType="password"
          onSave={handleFieldSave}
        />
        <EditableField
          field="cardPin"
          label="Card PIN"
          value={record.cardPin ?? ''}
          maskedDisplay={record.cardPin ? maskSecret(record.cardPin, 8) : '—'}
          sensitive={Boolean(record.cardPin)}
          mono
          inputType="password"
          onSave={handleFieldSave}
        />
      </div>

      {/* Record Metadata Footer */}
      <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-2.5 text-xs text-slate-400">
        <span className="font-mono">Record ID: {record.recordId}</span>
        <span className="tabular-nums">
          Updated {formatSyncTimestamp(record.updatedAt)} · Revision {record.version}
        </span>
      </div>

      <ConfirmDialog
        open={confirmDeleteOpen}
        title={`Delete ${record.bankName} account?`}
        description={`This will remove ${sync.fileName} from your local encrypted cache and delete it from your Google Drive Bank folder (a tombstone will prevent accidental restoration across devices).`}
        confirmLabel={deleting ? 'Deleting…' : 'Delete Account'}
        tone="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDeleteOpen(false)}
      />
    </div>
  );
}
