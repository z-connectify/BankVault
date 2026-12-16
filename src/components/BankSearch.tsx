import { type FormEvent } from 'react';
import {
  Cloud,
  Landmark,
  Lock,
  Plus,
  Search,
  Unlock,
} from 'lucide-react';
import type { DecryptedBankView } from '@/src/types/vault';
import { maskAccountNumber } from '@/src/utils/masking';

interface BankSearchProps {
  isUnlocked: boolean;
  isInitialized: boolean;
  totalCount: number;
  accounts: DecryptedBankView[];
  selectedRecordId: string | null;
  searchQuery: string;
  appliedQuery: string;
  hideSearchBar?: boolean;
  onSearchQueryChange: (q: string) => void;
  onSearchSubmit: () => void;
  onViewAll: () => void;
  onSelectAccount: (recordId: string) => void;
  onUnlockClick: () => void;
  onAddBankClick: () => void;
}

export function BankSearch({
  isUnlocked,
  isInitialized,
  totalCount,
  accounts,
  selectedRecordId,
  searchQuery,
  appliedQuery,
  hideSearchBar = false,
  onSearchQueryChange,
  onSearchSubmit,
  onViewAll,
  onSelectAccount,
  onUnlockClick,
  onAddBankClick,
}: BankSearchProps) {
  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSearchSubmit();
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      {!hideSearchBar && (
        <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <label htmlFor="workspace-bank-search" className="sr-only">
              Search banking records
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="workspace-bank-search"
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Filter by Bank, Account No, IFSC, Customer ID…"
              className="w-full rounded-lg border border-slate-700 bg-[#0B1220] py-2 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-cyan-500"
          >
            <Search className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Search</span>
          </button>

          <button
            type="button"
            onClick={onViewAll}
            className="whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800"
          >
            View All Banks
          </button>
        </form>
      )}

      {!isUnlocked ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Lock className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-lg font-semibold text-white">
            {isInitialized ? 'Vault is Locked' : 'Initialize Your Banking Vault'}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">
            {totalCount > 0
              ? `${totalCount} encrypted account file(s) are cached locally. Unlock the vault with your master password to search and view credentials.`
              : 'Set a master password to start storing encrypted bank accounts locally and in your Google Drive Bank folder.'}
          </p>
          <button
            type="button"
            onClick={onUnlockClick}
            className="mt-5 inline-flex items-center gap-2 whitespace-nowrap rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500"
          >
            <Unlock className="h-4 w-4" aria-hidden="true" />
            <span>{isInitialized ? 'Unlock Vault' : 'Set Master Password'}</span>
          </button>
        </div>
      ) : accounts.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1220] p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-800 text-slate-400">
            <Landmark className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-lg font-semibold text-white">
            {appliedQuery.trim()
              ? 'No matching bank accounts found'
              : 'No bank accounts saved yet'}
          </h3>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-400">
            {appliedQuery.trim()
              ? `No encrypted records matched "${appliedQuery.trim()}". Try clearing the filter or viewing all banks.`
              : 'Add your first bank account to encrypt it with AES-256-GCM and store it inside Google Drive.'}
          </p>
          <div className="mt-5 flex items-center justify-center gap-3">
            {appliedQuery.trim() && (
              <button
                type="button"
                onClick={onViewAll}
                className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800"
              >
                View All Banks
              </button>
            )}
            <button
              type="button"
              onClick={onAddBankClick}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add Bank Details</span>
            </button>
          </div>
        </div>
      ) : (
        <div
          className="flex-1 min-h-0 overflow-y-auto divide-y divide-slate-800/80 rounded-xl border border-slate-800 bg-[#0B1220]/90 backdrop-blur-md"
          role="list"
          aria-label="Bank accounts list"
        >
          {accounts.map(({ record, sync }) => {
            const isSelected = record.recordId === selectedRecordId;
            return (
              <button
                key={record.recordId}
                type="button"
                role="listitem"
                onClick={() => onSelectAccount(record.recordId)}
                className={`flex w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-emerald-500 ${
                  isSelected
                    ? 'bg-emerald-500/10'
                    : 'hover:bg-slate-900/80'
                }`}
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  {record.bankLogo ? (
                    <img
                      src={record.bankLogo}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-10 w-10 shrink-0 rounded-lg border border-slate-700 bg-slate-900 object-contain p-1"
                    />
                  ) : (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-emerald-400">
                      <Landmark className="h-5 w-5" aria-hidden="true" />
                    </span>
                  )}

                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-white">
                      {record.bankName}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                      <span className="font-mono tabular-nums text-slate-300">
                        {maskAccountNumber(record.accountNumber)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{record.accountType}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{record.ifscCode}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 text-xs">
                  <Cloud
                    className={`h-3.5 w-3.5 ${
                      sync.syncStatus === 'synced'
                        ? 'text-emerald-400'
                        : sync.syncStatus === 'conflict'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="hidden sm:inline text-slate-400">
                    {sync.syncStatus === 'synced'
                      ? 'Synced'
                      : sync.syncStatus === 'conflict'
                        ? 'Conflict'
                        : 'Pending'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
