import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  Download,
  Landmark,
  Lock,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { DriveSyncStatus } from '@/src/components/DriveSyncStatus';
import type {
  DecryptedBankView,
  DriveConnectionMetadata,
  GlobalSyncStatus,
} from '@/src/types/vault';
import { maskAccountNumber } from '@/src/utils/masking';

interface LandingHeroProps {
  isUnlocked: boolean;
  isInitialized: boolean;
  totalAccountCount: number;
  searchQuery: string;
  suggestions?: DecryptedBankView[];
  onSearchQueryChange: (q: string) => void;
  onSearchSubmit: () => void;
  onSelectSuggestion?: (recordId: string, bankName: string) => void;
  onRequestUnlock?: () => void;
  onViewAllBanks: () => void;
  onAddBankClick: () => void;
  onToggleLock: () => void;
  onExportVault: () => void;
  onImportVault: () => void;
  onOpenSettings: () => void;
  hasPendingPasswordRecovery?: boolean;
  inactivityTimeoutMinutes: number;
  onChangeInactivityTimeout: (minutes: number) => void;
  globalSyncStatus: GlobalSyncStatus;
  driveConn: DriveConnectionMetadata;
  targetAccountEmail?: string;
  isTargetAccountMismatch?: boolean;
  syncError: string | null;
  isConnectingDrive: boolean;
  isSyncing: boolean;
  conflictCount: number;
  onConnectDrive: () => void;
  onSwitchToTargetDrive?: () => void;
  onSyncNow: () => void;
  onDisconnectDrive: () => void;
  onReviewConflicts: () => void;
}

function HighlightMatch({ text, query }: { text: string; query: string }) {
  const cleanQuery = query.trim();
  if (!cleanQuery) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(cleanQuery.toLowerCase());
  if (idx === -1) return <>{text}</>;
  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + cleanQuery.length);
  const after = text.slice(idx + cleanQuery.length);
  return (
    <>
      {before}
      <mark className="rounded bg-emerald-500/25 px-0.5 text-emerald-300">
        {match}
      </mark>
      {after}
    </>
  );
}

export function LandingHero({
  isUnlocked,
  isInitialized,
  totalAccountCount,
  searchQuery,
  suggestions = [],
  onSearchQueryChange,
  onSearchSubmit,
  onSelectSuggestion,
  onRequestUnlock,
  onViewAllBanks,
  onAddBankClick,
  onToggleLock,
  onExportVault,
  onImportVault,
  onOpenSettings,
  hasPendingPasswordRecovery = false,
  inactivityTimeoutMinutes,
  onChangeInactivityTimeout,
  globalSyncStatus,
  driveConn,
  targetAccountEmail,
  isTargetAccountMismatch,
  syncError,
  isConnectingDrive,
  isSyncing,
  conflictCount,
  onConnectDrive,
  onSwitchToTargetDrive,
  onSyncNow,
  onDisconnectDrive,
  onReviewConflicts,
}: LandingHeroProps) {
  const prefersReducedMotion = useReducedMotion();
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setHighlightedIndex(-1);
  }, [searchQuery]);

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target as Node)
      ) {
        setSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const showSuggestionsDropdown = suggestionsOpen && searchQuery.trim().length > 0;

  const handleSelectItem = (recordId: string, bankName: string) => {
    onSelectSuggestion?.(recordId, bankName);
    setSuggestionsOpen(false);
    setHighlightedIndex(-1);
  };

  const handleSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!showSuggestionsDropdown) {
      if (e.key === 'Escape' && searchQuery) {
        onSearchQueryChange('');
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setSuggestionsOpen(false);
      setHighlightedIndex(-1);
    } else if (e.key === 'ArrowDown' && suggestions.length > 0) {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp' && suggestions.length > 0) {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (e.key === 'Enter' && highlightedIndex >= 0 && suggestions[highlightedIndex]) {
      e.preventDefault();
      const chosen = suggestions[highlightedIndex];
      handleSelectItem(chosen.record.recordId, chosen.record.bankName);
    }
  };

  const handleSearchForm = (e: FormEvent) => {
    e.preventDefault();
    setSuggestionsOpen(false);
    onSearchSubmit();
  };

  return (
    <section
      className="relative z-30 shrink-0 border-b border-slate-800/80"
      aria-label="Secure Banking Vault Header and Controls"
    >
      {/* Top Navigation Bar — 3-zone contract */}
      <header className="relative z-10 mx-auto flex w-full max-w-7xl items-center justify-between gap-3 border-b border-slate-800/70 px-4 py-3 sm:gap-8 sm:px-6">
        <a
          href="#top"
          className="flex items-center gap-2 text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0 sm:gap-2.5 sm:text-lg"
        >
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </span>
          <span>Secure Banking Vault</span>
        </a>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-300"
        >
          <button
            type="button"
            onClick={onViewAllBanks}
            className="transition-colors hover:text-white whitespace-nowrap shrink-0"
          >
            All Banks
          </button>
          <button
            type="button"
            onClick={onExportVault}
            className="inline-flex items-center gap-1.5 transition-colors hover:text-white whitespace-nowrap shrink-0"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export Vault</span>
          </button>
          <button
            type="button"
            onClick={onImportVault}
            className="inline-flex items-center gap-1.5 transition-colors hover:text-white whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import Vault</span>
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className={`inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              hasPendingPasswordRecovery
                ? 'text-amber-300 hover:text-amber-200'
                : 'hover:text-white'
            }`}
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Settings</span>
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0 sm:gap-3">
          <button
            type="button"
            onClick={onAddBankClick}
            className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 sm:gap-2 sm:px-3.5 sm:py-2 sm:text-sm"
          >
            <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4" aria-hidden="true" />
            <span className="sm:hidden">Add Bank</span>
            <span className="hidden sm:inline">Add Bank Details</span>
          </button>
        </div>
      </header>

      {/* Compact Command Strip inside 100vh */}
      <div className="relative z-10 mx-auto w-full max-w-7xl px-4 py-4 sm:px-6">
        <div className="grid items-center gap-4 lg:grid-cols-12">
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-7 space-y-3"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h1
                className="text-xl font-bold tracking-tight text-white sm:text-2xl"
                style={{ textWrap: 'balance' }}
              >
                Zero-Knowledge Google Drive Banking Vault
              </h1>
              <span className="text-xs font-medium text-emerald-400">
                AES-256-GCM · PBKDF2 600k
              </span>
            </div>

            {/* Search Input + Search + View All Banks */}
            <form
              id="vault-search"
              onSubmit={handleSearchForm}
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <div ref={searchContainerRef} className="relative flex-1">
                <label htmlFor="hero-bank-search" className="sr-only">
                  Search saved banks by name, account number, type, customer ID, IFSC, or user ID
                </label>
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="hero-bank-search"
                  type="text"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={showSuggestionsDropdown}
                  aria-controls="bank-search-suggestions"
                  value={searchQuery}
                  onFocus={() => setSuggestionsOpen(true)}
                  onKeyDown={handleSearchKeyDown}
                  onChange={(e) => {
                    onSearchQueryChange(e.target.value);
                    setSuggestionsOpen(true);
                  }}
                  placeholder="Search bank name, account number, type, customer ID, IFSC, or user ID…"
                  className="w-full rounded-lg border border-slate-700/90 bg-[#0B1220]/95 py-2 pl-9 pr-8 text-sm text-slate-100 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      onSearchQueryChange('');
                      setSuggestionsOpen(false);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}

                {showSuggestionsDropdown && (
                  <div
                    id="bank-search-suggestions"
                    role="listbox"
                    aria-label="Bank search suggestions"
                    className="absolute left-0 right-0 top-full z-50 mt-1.5 max-h-72 overflow-y-auto rounded-xl border border-slate-700 bg-[#0B1220] p-1.5 shadow-2xl"
                  >
                    {!isUnlocked ? (
                      <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs text-slate-300">
                        <span>Unlock vault to view matching bank suggestions.</span>
                        {onRequestUnlock && (
                          <button
                            type="button"
                            onClick={() => {
                              setSuggestionsOpen(false);
                              onRequestUnlock();
                            }}
                            className="shrink-0 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
                          >
                            {isInitialized ? 'Unlock' : 'Set Password'}
                          </button>
                        )}
                      </div>
                    ) : suggestions.length === 0 ? (
                      <div className="px-3 py-2.5 text-xs text-slate-400">
                        No saved bank accounts matching &ldquo;{searchQuery.trim()}&rdquo;.
                      </div>
                    ) : (
                      suggestions.map((item, idx) => {
                        const isHighlighted = idx === highlightedIndex;
                        return (
                          <button
                            key={item.record.recordId}
                            type="button"
                            role="option"
                            aria-selected={isHighlighted}
                            onMouseDown={(e) => {
                              // Select before input blur closes the listbox
                              e.preventDefault();
                              handleSelectItem(
                                item.record.recordId,
                                item.record.bankName
                              );
                            }}
                            className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left transition-colors ${
                              isHighlighted
                                ? 'bg-emerald-500/20 text-white'
                                : 'text-slate-200 hover:bg-slate-800/80'
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2.5">
                              {item.record.bankLogo ? (
                                <img
                                  src={item.record.bankLogo}
                                  alt=""
                                  referrerPolicy="no-referrer"
                                  className="h-7 w-7 shrink-0 rounded-md border border-slate-700 bg-slate-900 object-contain p-0.5"
                                />
                              ) : (
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-700 bg-slate-900 text-emerald-400">
                                  <Landmark className="h-3.5 w-3.5" aria-hidden="true" />
                                </span>
                              )}
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-white">
                                  <HighlightMatch
                                    text={item.record.bankName}
                                    query={searchQuery}
                                  />
                                </p>
                                <p className="truncate text-[11px] text-slate-400">
                                  <HighlightMatch
                                    text={item.record.accountType}
                                    query={searchQuery}
                                  />{' '}
                                  ·{' '}
                                  <span className="font-mono">
                                    <HighlightMatch
                                      text={item.record.ifscCode}
                                      query={searchQuery}
                                    />
                                  </span>
                                </p>
                              </div>
                            </div>

                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-300">
                              {maskAccountNumber(item.record.accountNumber)}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="inline-flex flex-1 sm:flex-initial items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-cyan-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 sm:text-sm"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Search</span>
                </button>

                <button
                  type="button"
                  onClick={onViewAllBanks}
                  className="flex-1 sm:flex-initial whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900/90 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 sm:text-sm"
                >
                  View All Banks
                </button>
              </div>
            </form>

            {/* Quick Vault Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onToggleLock}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 ${
                  isUnlocked
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20 focus-visible:ring-emerald-500'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 focus-visible:ring-amber-500'
                }`}
              >
                {isUnlocked ? (
                  <>
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Lock Vault</span>
                  </>
                ) : (
                  <>
                    <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {isInitialized ? 'Unlock Vault' : 'Set Master Password'}
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onExportVault}
                className="md:hidden inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export Vault</span>
              </button>

              <button
                type="button"
                onClick={onImportVault}
                className="md:hidden inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Import Vault</span>
              </button>

              <button
                type="button"
                onClick={onOpenSettings}
                aria-label="Open Vault Settings"
                className={`md:hidden inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  hasPendingPasswordRecovery
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-slate-700 bg-slate-900/80 text-slate-200 hover:bg-slate-800'
                }`}
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Settings</span>
              </button>

              <div className="flex items-center gap-2 pl-1 text-xs text-slate-400">
                <label htmlFor="inactivity-timeout-select">Auto-lock</label>
                <select
                  id="inactivity-timeout-select"
                  value={inactivityTimeoutMinutes}
                  onChange={(e) =>
                    onChangeInactivityTimeout(Number(e.target.value))
                  }
                  className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
                >
                  <option value={5}>5 min</option>
                  <option value={15}>15 min</option>
                  <option value={30}>30 min</option>
                  <option value={60}>60 min</option>
                </select>
              </div>
            </div>
          </motion.div>

          {/* Right Column: Compact Account Count + Security State + Drive Status */}
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.3, delay: 0.04, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-5 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-4 rounded-xl border border-slate-800/90 bg-[#0B1220]/90 px-4 py-2.5 backdrop-blur-md">
              <div className="flex items-center gap-2.5">
                <span className="text-xs text-slate-400">Saved Accounts</span>
                <span
                  className="font-mono text-lg font-bold tabular-nums text-white"
                  data-testid="total-account-count"
                >
                  {totalAccountCount}
                </span>
              </div>
              <div className="h-4 w-px bg-slate-800" aria-hidden="true" />
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">Vault</span>
                <span
                  className={`text-xs font-semibold ${
                    isUnlocked ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                  data-testid="vault-lock-state"
                >
                  {isUnlocked
                    ? 'Unlocked'
                    : isInitialized
                      ? 'Locked'
                      : 'Setup Required'}
                </span>
              </div>
            </div>

            <DriveSyncStatus
              status={globalSyncStatus}
              driveConn={driveConn}
              targetAccountEmail={targetAccountEmail}
              isTargetAccountMismatch={isTargetAccountMismatch}
              syncError={syncError}
              isConnecting={isConnectingDrive}
              isSyncing={isSyncing}
              conflictCount={conflictCount}
              onConnect={onConnectDrive}
              onSwitchToTarget={onSwitchToTargetDrive}
              onSyncNow={onSyncNow}
              onDisconnect={onDisconnectDrive}
              onReviewConflicts={onReviewConflicts}
            />
          </motion.div>
        </div>
      </div>
    </section>
  );
}
