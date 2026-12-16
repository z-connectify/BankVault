import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, ShieldCheck, X } from 'lucide-react';
import heroBackdrop from '@/src/assets/images/hero_vault_backdrop_1797245910437.jpg';
import { AccountSwitchModal } from '@/src/components/AccountSwitchModal';
import { BankDetails } from '@/src/components/BankDetails';
import { BankForm } from '@/src/components/BankForm';
import { BankSearch } from '@/src/components/BankSearch';
import { ConfirmDialog } from '@/src/components/ConfirmDialog';
import { ConflictResolutionModal } from '@/src/components/ConflictResolutionModal';
import { ImportExportModal } from '@/src/components/ImportExportModal';
import { LandingHero } from '@/src/components/LandingHero';
import { LegacyMigrationModal } from '@/src/components/LegacyMigrationModal';
import { VaultLockScreen } from '@/src/components/VaultLockScreen';
import { VaultSettingsModal } from '@/src/components/VaultSettingsModal';
import {
  useVaultController,
  type UseVaultControllerOptions,
} from '@/src/hooks/useVaultController';
import type { BankAccountFormValues, DecryptedBankView } from '@/src/types/vault';

export function BankingVaultApp(props?: UseVaultControllerOptions) {
  const vault = useVaultController(props);

  const [lockModalOpen, setLockModalOpen] = useState(false);
  const [pendingActionAfterUnlock, setPendingActionAfterUnlock] = useState<
    'add_bank' | null
  >(null);
  const [bankFormOpen, setBankFormOpen] = useState(false);
  const [editingAccount, setEditingAccount] = useState<DecryptedBankView | null>(null);
  const [backupModal, setBackupModal] = useState<{
    open: boolean;
    tab: 'export' | 'import';
  }>({ open: false, tab: 'export' });
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [legacyModalOpen, setLegacyModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);

  useEffect(() => {
    if (vault.legacyPlaintextFiles.length > 0) {
      setLegacyModalOpen(true);
    }
  }, [vault.legacyPlaintextFiles.length]);

  useEffect(() => {
    if (vault.passwordRotationState) {
      setSettingsModalOpen(true);
    }
  }, [vault.passwordRotationState]);

  useEffect(() => {
    if (!vault.isUnlocked) {
      setBankFormOpen(false);
      setEditingAccount(null);
      setConflictModalOpen(false);
      setBackupModal((prev) => ({ ...prev, open: false }));
    }
  }, [vault.isUnlocked]);


  const handleAddBankClick = () => {
    if (!vault.isUnlocked) {
      setPendingActionAfterUnlock('add_bank');
      setLockModalOpen(true);
      return;
    }
    setEditingAccount(null);
    setBankFormOpen(true);
  };

  const handleToggleLock = () => {
    if (vault.isUnlocked) {
      vault.lockVault();
      vault.pushNotice('info', 'Vault locked and decrypted records cleared from memory.');
    } else {
      setPendingActionAfterUnlock(null);
      setLockModalOpen(true);
    }
  };

  const handleUnlockSuccess = async (password: string) => {
    await vault.unlockVault(password);
    setLockModalOpen(false);
    if (pendingActionAfterUnlock === 'add_bank') {
      setPendingActionAfterUnlock(null);
      setEditingAccount(null);
      setBankFormOpen(true);
    }
  };

  const handleInitializeSuccess = async (password: string) => {
    await vault.setupVault(password);
    setLockModalOpen(false);
    if (pendingActionAfterUnlock === 'add_bank') {
      setPendingActionAfterUnlock(null);
      setEditingAccount(null);
      setBankFormOpen(true);
    }
  };

  const handleBankFormSubmit = async (values: BankAccountFormValues) => {
    if (editingAccount) {
      await vault.updateAccount(editingAccount.record.recordId, values);
    } else {
      await vault.createAccount(values);
    }
  };

  return (
    <div
      id="top"
      className="relative flex min-h-screen flex-col overflow-x-clip bg-[#060B14] text-slate-100 lg:h-screen lg:overflow-hidden"
    >
      {/* Architectural dark navy vault backdrop with calibrated contrast scrim */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        <img
          src={heroBackdrop}
          alt=""
          className="h-full w-full object-cover opacity-30"
          referrerPolicy="no-referrer"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#060B14]/92 via-[#060B14]/86 to-[#060B14]/96" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(16,185,129,0.10),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(6,182,212,0.08),transparent_55%)]" />
      </div>

      <LandingHero
        isUnlocked={vault.isUnlocked}
        isInitialized={vault.isInitialized}
        totalAccountCount={vault.totalAccountCount}
        searchQuery={vault.searchQuery}
        suggestions={vault.searchSuggestions}
        onSearchQueryChange={vault.setSearchQuery}
        onSearchSubmit={() => {
          vault.runSearch(vault.searchQuery);
        }}
        onSelectSuggestion={(recordId, bankName) => {
          vault.setSelectedRecordId(recordId);
          vault.runSearch(bankName);
        }}
        onRequestUnlock={() => setLockModalOpen(true)}
        onViewAllBanks={() => {
          vault.viewAllBanks();
        }}
        onAddBankClick={handleAddBankClick}
        onToggleLock={handleToggleLock}
        onExportVault={() => setBackupModal({ open: true, tab: 'export' })}
        onImportVault={() => setBackupModal({ open: true, tab: 'import' })}
        onOpenSettings={() => setSettingsModalOpen(true)}
        hasPendingPasswordRecovery={Boolean(vault.passwordRotationState)}
        inactivityTimeoutMinutes={vault.inactivityTimeoutMinutes}
        onChangeInactivityTimeout={vault.updateInactivityTimeout}
        globalSyncStatus={vault.globalSyncStatus}
        driveConn={vault.driveConn}
        targetAccountEmail={vault.targetAccountEmail}
        isTargetAccountMismatch={vault.isTargetAccountMismatch}
        syncError={vault.syncError}
        isConnectingDrive={vault.isConnectingDrive}
        isSyncing={vault.isSyncing}
        conflictCount={vault.conflicts.length}
        onConnectDrive={() => {
          void vault.connectGoogleDrive();
        }}
        onSwitchToTargetDrive={() => {
          void vault.connectGoogleDrive(vault.targetAccountEmail);
        }}
        onSyncNow={() => {
          void vault.syncNow();
        }}
        onDisconnectDrive={() => setConfirmDisconnectOpen(true)}
        onReviewConflicts={() => setConflictModalOpen(true)}
      />

      {/* Vault Workspace Section — fills remaining 100vh height */}
      <main
        id="vault-workspace"
        className="relative z-10 mx-auto flex w-full max-w-7xl flex-1 min-h-0 flex-col px-4 py-4 sm:px-6"
      >
        <div className="grid flex-1 min-h-0 gap-5 lg:grid-cols-12">
          <div className="flex min-h-0 flex-col lg:col-span-5">
            <BankSearch
              isUnlocked={vault.isUnlocked}
              isInitialized={vault.isInitialized}
              totalCount={vault.totalAccountCount}
              accounts={vault.filteredAccounts}
              selectedRecordId={vault.selectedRecordId}
              searchQuery={vault.searchQuery}
              appliedQuery={vault.appliedSearchQuery}
              hideSearchBar
              onSearchQueryChange={vault.setSearchQuery}
              onSearchSubmit={() => vault.runSearch(vault.searchQuery)}
              onViewAll={vault.viewAllBanks}
              onSelectAccount={vault.setSelectedRecordId}
              onUnlockClick={() => setLockModalOpen(true)}
              onAddBankClick={handleAddBankClick}
            />
          </div>

          <div className="flex min-h-0 flex-col lg:col-span-7">
            {vault.isUnlocked && vault.selectedAccount ? (
              <BankDetails
                item={vault.selectedAccount}
                onUpdateField={async (recordId, field, value) => {
                  await vault.updateField(recordId, field, value);
                }}
                onEditAll={(item) => {
                  setEditingAccount(item);
                  setBankFormOpen(true);
                }}
                onDelete={vault.deleteAccount}
              />
            ) : (
              <div className="flex h-full min-h-[260px] flex-col items-center justify-center rounded-xl border border-slate-800 bg-[#0B1220]/90 p-6 text-center backdrop-blur-md">
                <ShieldCheck className="h-9 w-9 text-slate-500" aria-hidden="true" />
                <h3 className="mt-3 text-base font-semibold text-slate-200">
                  {vault.isUnlocked
                    ? 'Select an account to view and edit details'
                    : 'Encrypted details hidden while vault is locked'}
                </h3>
                <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-slate-400">
                  {vault.isUnlocked
                    ? 'Account numbers and passwords remain masked by default. Every field includes an individual pencil button for targeted updates.'
                    : 'Unlock with your master password to decrypt locally cached JSON envelopes.'}
                </p>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Quiet Compact Footer */}
      <footer className="relative z-10 shrink-0 border-t border-slate-800/80 bg-[#060B14]/90 px-4 py-2.5 sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>Secure Banking Vault · Client-side AES-256-GCM + Google Drive API v3</span>
          <span>Bank/bank_&lt;record-id&gt;.json · Zero plaintext credentials stored</span>
        </div>
      </footer>

      {/* Modals */}
      <VaultLockScreen
        open={lockModalOpen}
        isInitialized={vault.isInitialized}
        onUnlock={handleUnlockSuccess}
        onInitialize={handleInitializeSuccess}
        onClose={() => {
          setPendingActionAfterUnlock(null);
          setLockModalOpen(false);
        }}
      />

      <BankForm
        open={vault.isUnlocked && bankFormOpen}
        mode={editingAccount ? 'edit' : 'create'}
        initialValues={
          editingAccount
            ? {
                bankName: editingAccount.record.bankName,
                bankUrl: editingAccount.record.bankUrl,
                bankLogo: editingAccount.record.bankLogo,
                accountNumber: editingAccount.record.accountNumber,
                accountType: editingAccount.record.accountType,
                customerId: editingAccount.record.customerId,
                ifscCode: editingAccount.record.ifscCode,
                userId: editingAccount.record.userId,
                loginPassword: editingAccount.record.loginPassword,
                transactionPassword: editingAccount.record.transactionPassword,
                cardNumber: editingAccount.record.cardNumber ?? '',
                cardCvv: editingAccount.record.cardCvv ?? '',
                cardPin: editingAccount.record.cardPin ?? '',
              }
            : undefined
        }
        onSubmit={handleBankFormSubmit}
        onClose={() => {
          setBankFormOpen(false);
          setEditingAccount(null);
        }}
      />

      <ImportExportModal
        open={backupModal.open}
        initialTab={backupModal.tab}
        totalAccounts={vault.totalAccountCount}
        onExportZip={vault.exportZip}
        onInspectImportZip={vault.inspectImportZip}
        onCommitImportZip={vault.commitImportZip}
        onClose={() => setBackupModal((prev) => ({ ...prev, open: false }))}
      />

      <ConflictResolutionModal
        open={vault.isUnlocked && conflictModalOpen}
        conflicts={vault.conflicts}
        onResolve={vault.resolveConflictItem}
        onClose={() => setConflictModalOpen(false)}
      />

      <LegacyMigrationModal
        open={legacyModalOpen}
        files={vault.legacyPlaintextFiles}
        isUnlocked={vault.isUnlocked}
        isMigrating={vault.isMigratingLegacy}
        onUnlockClick={() => setLockModalOpen(true)}
        onExportEncryptedBackup={vault.exportEncryptedLegacyZip}
        onMigrate={vault.migrateLegacyFiles}
        onClose={() => setLegacyModalOpen(false)}
      />

      <VaultSettingsModal
        open={settingsModalOpen}
        isInitialized={vault.isInitialized}
        isUnlocked={vault.isUnlocked}
        recommendPasswordUpgrade={vault.recommendPasswordUpgrade}
        inactivityTimeoutMinutes={vault.inactivityTimeoutMinutes}
        lockOnTabHide={vault.lockOnTabHide}
        isChangingPassword={vault.isChangingPassword}
        progressMessage={vault.passwordRotationProgress}
        passwordRotationState={vault.passwordRotationState}
        hasDriveFolder={Boolean(vault.driveConn.folderId)}
        isDriveAuthenticated={vault.isDriveAuthenticated}
        isConnectingDrive={vault.isConnectingDrive}
        driveConn={vault.driveConn}
        targetAccountEmail={vault.targetAccountEmail}
        isTargetAccountMismatch={vault.isTargetAccountMismatch}
        isOnline={vault.isOnline}
        onConnectDriveAccount={() => {
          void vault.connectGoogleDrive(vault.targetAccountEmail);
        }}
        onChangeInactivityTimeout={vault.updateInactivityTimeout}
        onChangeLockOnTabHide={vault.updateLockOnTabHide}
        onChangeMasterPassword={vault.changeMasterPassword}
        onResumeRotation={vault.resumePasswordRotation}
        onRollbackRotation={vault.rollbackPasswordRotation}
        onRequestSetupVault={() => setLockModalOpen(true)}
        onClose={() => setSettingsModalOpen(false)}
      />

      <AccountSwitchModal
        open={Boolean(vault.pendingAccountSwitch)}
        summary={vault.pendingAccountSwitch}
        isMigrating={vault.isMigratingAccountSwitch}
        progressMessage={vault.accountSwitchProgress}
        onConfirm={vault.confirmAccountSwitchMigration}
        onCancel={vault.cancelAccountSwitch}
      />

      <ConfirmDialog
        open={confirmDisconnectOpen}
        title="Disconnect Google Drive?"
        description="Your Google Drive session token will be cleared from memory. Locally cached encrypted records in IndexedDB will remain intact for offline access."
        confirmLabel="Disconnect Drive"
        tone="primary"
        onConfirm={() => {
          setConfirmDisconnectOpen(false);
          void vault.disconnectDrive();
        }}
        onCancel={() => setConfirmDisconnectOpen(false)}
      />

      {/* Toast Notifications */}
      {vault.notices.length > 0 && (
        <div
          className="pointer-events-none fixed bottom-4 left-4 z-50 flex w-full max-w-sm flex-col gap-2 pr-8 sm:pr-0"
          aria-live="polite"
        >
          {vault.notices.map((notice) => (
            <div
              key={notice.id}
              className={`pointer-events-auto flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs shadow-xl backdrop-blur-md ${
                notice.type === 'success'
                  ? 'border-emerald-500/40 bg-[#0B1220]/95 text-emerald-200'
                  : notice.type === 'error'
                    ? 'border-rose-500/40 bg-[#0B1220]/95 text-rose-200'
                    : notice.type === 'warning'
                      ? 'border-amber-500/40 bg-[#0B1220]/95 text-amber-200'
                      : 'border-cyan-500/40 bg-[#0B1220]/95 text-cyan-200'
              }`}
            >
              {notice.type === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : notice.type === 'error' || notice.type === 'warning' ? (
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <span className="flex-1 leading-relaxed">{notice.message}</span>
              <button
                type="button"
                onClick={() => vault.dismissNotice(notice.id)}
                aria-label="Dismiss notification"
                className="rounded p-0.5 opacity-70 hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
