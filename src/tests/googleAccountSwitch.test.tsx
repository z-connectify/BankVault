import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BankingVaultApp } from '@/src/app/BankingVaultApp';
import { MemoryVaultStore } from '@/src/db/indexedDb';
import { BankService } from '@/src/services/bankService';
import { decryptEnvelope } from '@/src/services/cryptoService';
import { TARGET_GOOGLE_ACCOUNT_EMAIL } from '@/src/services/googleAuthService';
import {
  DriveApiError,
  type DriveApiClient,
  type DriveFileMetadata,
} from '@/src/services/googleDriveService';
import { VaultSession } from '@/src/services/vaultService';
import type { BankAccountFormValues } from '@/src/types/vault';

class PerAccountDriveServer implements DriveApiClient {
  accountEmail: string;
  folders = new Map<string, string>();
  files = new Map<
    string,
    { id: string; folderId: string; name: string; content: unknown; modifiedTime: string }
  >();
  deleteCalls: string[] = [];
  createFolderCalls = 0;
  private counter = 1;

  constructor(accountEmail: string, initialFolderId?: string) {
    this.accountEmail = accountEmail;
    if (initialFolderId) {
      this.folders.set('Bank', initialFolderId);
    }
  }

  async findOrCreateBankFolder(folderName = 'Bank'): Promise<string> {
    const existing = this.folders.get(folderName);
    if (existing) return existing;
    this.createFolderCalls += 1;
    const id = `${this.accountEmail.split('@')[0]}_bank_${this.counter++}`;
    this.folders.set(folderName, id);
    return id;
  }

  async listFolderFiles(folderId: string): Promise<DriveFileMetadata[]> {
    return Array.from(this.files.values())
      .filter((f) => f.folderId === folderId)
      .map((f) => ({
        id: f.id,
        name: f.name,
        modifiedTime: f.modifiedTime,
        md5Checksum: `md5_${f.modifiedTime}`,
      }));
  }

  async getFileMetadata(fileId: string): Promise<DriveFileMetadata> {
    for (const [name, id] of this.folders.entries()) {
      if (id === fileId) {
        return {
          id,
          name,
          mimeType: 'application/vnd.google-apps.folder',
          trashed: false,
        };
      }
    }
    const f = this.files.get(fileId);
    if (!f) {
      throw new DriveApiError('File not found in this Google account', 404);
    }
    return {
      id: f.id,
      name: f.name,
      modifiedTime: f.modifiedTime,
      md5Checksum: `md5_${f.modifiedTime}`,
    };
  }

  async downloadJsonFile<T = unknown>(fileId: string): Promise<T> {
    const f = this.files.get(fileId);
    if (!f) {
      throw new DriveApiError('File not found in this Google account', 404);
    }
    return structuredClone(f.content) as T;
  }

  async createJsonFile(
    folderId: string,
    fileName: string,
    content: unknown
  ): Promise<DriveFileMetadata> {
    const id = `${this.accountEmail.split('@')[0]}_file_${this.counter++}`;
    const modifiedTime = new Date(Date.now() + this.counter * 1000).toISOString();
    this.files.set(id, {
      id,
      folderId,
      name: fileName,
      content: structuredClone(content),
      modifiedTime,
    });
    return {
      id,
      name: fileName,
      modifiedTime,
      md5Checksum: `md5_${modifiedTime}`,
    };
  }

  async updateJsonFile(fileId: string, content: unknown): Promise<DriveFileMetadata> {
    const f = this.files.get(fileId);
    if (!f) {
      throw new DriveApiError('File not found in this Google account', 404);
    }
    const modifiedTime = new Date(Date.now() + ++this.counter * 1000).toISOString();
    f.content = structuredClone(content);
    f.modifiedTime = modifiedTime;
    return {
      id: f.id,
      name: f.name,
      modifiedTime,
      md5Checksum: `md5_${modifiedTime}`,
    };
  }

  async deleteFile(fileId: string): Promise<void> {
    this.deleteCalls.push(fileId);
    this.files.delete(fileId);
  }
}

const SAMPLE_BANK_1: BankAccountFormValues = {
  bankName: 'HDFC Bank',
  bankUrl: 'https://netbanking.hdfcbank.com',
  bankLogo: '',
  accountNumber: '50100987654321',
  accountType: 'Savings',
  customerId: 'HDFC884120',
  ifscCode: 'HDFC0001234',
  userId: 'avijit_hdfc',
  loginPassword: 'HdfcLogin#2026',
  transactionPassword: 'HdfcTxn#2026',
  cardNumber: '',
  cardCvv: '',
  cardPin: '',
};

const SAMPLE_BANK_2: BankAccountFormValues = {
  bankName: 'ICICI Bank',
  bankUrl: 'https://infinity.icicibank.com',
  bankLogo: '',
  accountNumber: '002201554433',
  accountType: 'Current',
  customerId: 'ICIC772199',
  ifscCode: 'ICIC0000022',
  userId: 'avijit_icici',
  loginPassword: 'IciciLogin#2026',
  transactionPassword: 'IciciTxn#2026',
  cardNumber: '',
  cardCvv: '',
  cardPin: '',
};

describe('Google Drive Target Account (avijit.connectify@gmail.com) & Safe Account Switching', () => {
  it('resolves or creates a fresh Bank folder on the target account without reusing the old account folder ID', async () => {
    const oldDrive = new PerAccountDriveServer('avijit.sri@gmail.com', 'old_folder_999');
    const targetDrive = new PerAccountDriveServer(TARGET_GOOGLE_ACCOUNT_EMAIL);
    const store = new MemoryVaultStore();
    const session = new VaultSession(1000);
    await session.initializeVault(store, 'MasterPass!2026');

    const service = new BankService({
      store,
      session,
      getDriveClient: () => targetDrive,
      isOnline: () => true,
    });

    // Simulate previous folder ownership under old account
    await store.saveDriveConnection({
      folderId: 'old_folder_999',
      folderName: 'Bank',
      configFileId: 'old_cfg_1',
      connectedEmail: null,
      folderOwnerEmail: 'avijit.sri@gmail.com',
      targetAccountEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      lastSyncedAt: '2026-01-01T00:00:00.000Z',
    });

    // Even if targetDrive had an identically named folder ID test, resolveBankFolder must not reuse old_folder_999
    const resolvedTargetFolder = await service.resolveBankFolder(
      targetDrive,
      'old_folder_999',
      {
        previousOwnerEmail: 'avijit.sri@gmail.com',
        signedInEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      }
    );

    expect(resolvedTargetFolder).not.toBe('old_folder_999');
    expect(targetDrive.folders.get('Bank')).toBe(resolvedTargetFolder);
    expect(targetDrive.createFolderCalls).toBe(1);

    // Re-calling resolves the exact same Bank folder without creating duplicates
    const resolvedAgain = await service.resolveBankFolder(
      targetDrive,
      resolvedTargetFolder,
      {
        previousOwnerEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
        signedInEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      }
    );
    expect(resolvedAgain).toBe(resolvedTargetFolder);
    expect(targetDrive.createFolderCalls).toBe(1);
    expect(oldDrive.deleteCalls).toHaveLength(0);
  });

  it('inspects record counts and safely migrates encrypted records to avijit.connectify@gmail.com without altering old Drive or creating duplicates', async () => {
    const oldDrive = new PerAccountDriveServer('avijit.sri@gmail.com', 'old_folder_111');
    const targetDrive = new PerAccountDriveServer(TARGET_GOOGLE_ACCOUNT_EMAIL);
    let activeDrive: DriveApiClient = oldDrive;

    const store = new MemoryVaultStore();
    const session = new VaultSession(1000);
    await session.initializeVault(store, 'StrongVault#2026');

    const service = new BankService({
      store,
      session,
      getDriveClient: () => activeDrive,
      isOnline: () => true,
    });

    // Connect old account & save 1 synced record
    const oldFolderId = await service.resolveBankFolder(oldDrive, null);
    await store.saveDriveConnection({
      folderId: oldFolderId,
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: 'avijit.sri@gmail.com',
      folderOwnerEmail: 'avijit.sri@gmail.com',
      targetAccountEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      lastSyncedAt: null,
    });

    const acc1 = await service.createBankAccount(SAMPLE_BANK_1);
    expect(acc1.cloudSynced).toBe(true);
    const oldSnapshotCount = oldDrive.files.size;

    // Disconnect old Drive, then create a second local-only record offline
    activeDrive = null as unknown as DriveApiClient;
    const serviceOffline = new BankService({
      store,
      session,
      getDriveClient: () => null,
      isOnline: () => true,
    });
    const acc2 = await serviceOffline.createBankAccount(SAMPLE_BANK_2);
    expect(acc2.cloudSynced).toBe(false);

    // Now switch active Drive to avijit.connectify@gmail.com
    activeDrive = targetDrive;
    const prevConn = await store.getDriveConnection();
    const summary = await service.inspectAccountSwitch({
      drive: targetDrive,
      signedInEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      previousConn: prevConn,
    });

    expect(summary.isTargetAccountMatch).toBe(true);
    expect(summary.requiresConfirmation).toBe(true);
    expect(summary.previousDriveSyncedCount).toBe(1);
    expect(summary.localOnlyCount).toBe(1);
    expect(summary.targetAccountRecordCount).toBe(0);
    expect(summary.targetFolderId).not.toBe(oldFolderId);

    // Execute confirmed migration to target account
    const migResult = await service.executeAccountSwitchMigration({
      drive: targetDrive,
      summary,
      mode: 'migrate_to_target',
    });

    expect(migResult.verifiedCount).toBe(2);
    expect(migResult.targetFolderId).toBe(summary.targetFolderId);

    // Old account Drive was never modified or deleted
    expect(oldDrive.deleteCalls).toHaveLength(0);
    expect(oldDrive.files.size).toBe(oldSnapshotCount);

    // Target Drive has vault-config.json + 2 bank_*.json files, all encrypted & zero duplicates
    const targetFiles = await targetDrive.listFolderFiles(summary.targetFolderId);
    expect(targetFiles.map((f) => f.name).sort()).toEqual([
      `bank_${acc1.record.recordId}.json`,
      `bank_${acc2.record.recordId}.json`,
      'vault-config.json',
    ].sort());

    for (const file of targetFiles) {
      const rawJson = JSON.stringify(
        await targetDrive.downloadJsonFile(file.id)
      );
      expect(rawJson).not.toContain('HDFC Bank');
      expect(rawJson).not.toContain('50100987654321');
      expect(rawJson).not.toContain('StrongVault#2026');
    }

    // Encrypted backups captured locally
    const backups = await store.getBackups();
    expect(backups.length).toBeGreaterThanOrEqual(2);

    // Editing a migrated record updates existing file on target Drive in place without duplicates
    await service.updateBankField(acc1.record.recordId, 'ifscCode', 'HDFC0009999');
    const afterUpdateFiles = await targetDrive.listFolderFiles(summary.targetFolderId);
    expect(afterUpdateFiles).toHaveLength(3);
    const updatedFile = afterUpdateFiles.find(
      (f) => f.name === `bank_${acc1.record.recordId}.json`
    )!;
    const downloadedEnvelope = await targetDrive.downloadJsonFile(updatedFile.id);
    const decrypted = await decryptEnvelope<{ ifscCode: string }>(
      downloadedEnvelope as never,
      'StrongVault#2026'
    );
    expect(decrypted.ifscCode).toBe('HDFC0009999');
  });

  it('aborts migration when target Bank folder already contains a vault with a different master password', async () => {
    const targetDrive = new PerAccountDriveServer(TARGET_GOOGLE_ACCOUNT_EMAIL, 'target_bank_1');

    // Seed target Drive with a vault initialized under a DIFFERENT password
    const otherStore = new MemoryVaultStore();
    const otherSession = new VaultSession(1000);
    await otherSession.initializeVault(otherStore, 'DifferentRemotePass!99');
    const remoteConfig = await otherStore.getVaultConfig();
    await targetDrive.createJsonFile('target_bank_1', 'vault-config.json', remoteConfig);

    // Local vault uses a different password
    const localStore = new MemoryVaultStore();
    const localSession = new VaultSession(1000);
    await localSession.initializeVault(localStore, 'LocalPass!111');
    const localService = new BankService({
      store: localStore,
      session: localSession,
      getDriveClient: () => targetDrive,
      isOnline: () => true,
    });
    await localService.createBankAccount(SAMPLE_BANK_1);

    const summary = await localService.inspectAccountSwitch({
      drive: targetDrive,
      signedInEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      previousConn: await localStore.getDriveConnection(),
    });
    expect(summary.targetRemoteConfigExists).toBe(true);

    await expect(
      localService.executeAccountSwitchMigration({
        drive: targetDrive,
        summary,
        mode: 'migrate_to_target',
      })
    ).rejects.toThrow(/different master password/i);

    // Target Drive config remains untouched
    expect(await targetDrive.listFolderFiles('target_bank_1')).toHaveLength(1);
  });

  it('supports use_target_only mode by preserving local backups and switching cleanly to target cloud vault', async () => {
    const oldDrive = new PerAccountDriveServer('avijit.sri@gmail.com', 'old_folder_222');
    const targetDrive = new PerAccountDriveServer(TARGET_GOOGLE_ACCOUNT_EMAIL, 'target_folder_333');

    // Populate target account with its own existing encrypted vault + 1 bank record
    const targetSeedStore = new MemoryVaultStore();
    const targetSeedSession = new VaultSession(1000);
    await targetSeedSession.initializeVault(targetSeedStore, 'TargetAccountPass!99');
    const targetSeedService = new BankService({
      store: targetSeedStore,
      session: targetSeedSession,
      getDriveClient: () => targetDrive,
      isOnline: () => true,
    });
    await targetDrive.createJsonFile(
      'target_folder_333',
      'vault-config.json',
      await targetSeedStore.getVaultConfig()
    );
    await targetSeedStore.saveDriveConnection({
      folderId: 'target_folder_333',
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      folderOwnerEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      targetAccountEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      lastSyncedAt: null,
    });
    const remoteRec = await targetSeedService.createBankAccount(SAMPLE_BANK_2);
    expect(remoteRec.cloudSynced).toBe(true);

    // Local browser currently holds an old-account record
    const localStore = new MemoryVaultStore();
    const localSession = new VaultSession(1000);
    await localSession.initializeVault(localStore, 'OldAccountPass!11');
    const localService = new BankService({
      store: localStore,
      session: localSession,
      getDriveClient: () => oldDrive,
      isOnline: () => true,
    });
    await localStore.saveDriveConnection({
      folderId: 'old_folder_222',
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: 'avijit.sri@gmail.com',
      folderOwnerEmail: 'avijit.sri@gmail.com',
      targetAccountEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      lastSyncedAt: null,
    });
    await localService.createBankAccount(SAMPLE_BANK_1);
    const oldFileCount = oldDrive.files.size;

    const switchedService = new BankService({
      store: localStore,
      session: localSession,
      getDriveClient: () => targetDrive,
      isOnline: () => true,
    });
    const summary = await switchedService.inspectAccountSwitch({
      drive: targetDrive,
      signedInEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
      previousConn: await localStore.getDriveConnection(),
    });
    expect(summary.targetAccountRecordCount).toBe(1);
    expect(summary.previousDriveSyncedCount).toBe(1);

    const outcome = await switchedService.executeAccountSwitchMigration({
      drive: targetDrive,
      summary,
      mode: 'use_target_only',
    });

    expect(outcome.downloadedCount).toBe(1);
    expect(localSession.isUnlocked).toBe(false);
    expect((await localStore.getBackups()).length).toBeGreaterThanOrEqual(1);
    expect(oldDrive.files.size).toBe(oldFileCount);
    expect(oldDrive.deleteCalls).toHaveLength(0);

    // Working vault now unlocks with target account master password and contains SAMPLE_BANK_2
    await localSession.unlockVault(localStore, 'TargetAccountPass!99');
    const unlockedList = await switchedService.listDecryptedAccounts();
    expect(unlockedList).toHaveLength(1);
    expect(unlockedList[0].record.bankName).toBe(SAMPLE_BANK_2.bankName);
  });

  it('shows mismatch alert for wrong account, requires confirmation in UI modal, and displays avijit.connectify@gmail.com + Folder ID after migration', async () => {
    const wrongDrive = new PerAccountDriveServer('avijit.sri@gmail.com', 'folder_old_77');
    const targetDrive = new PerAccountDriveServer(TARGET_GOOGLE_ACCOUNT_EMAIL, 'folder_target_88');

    const store = new MemoryVaultStore();
    let currentAccount = 'avijit.sri@gmail.com';
    let currentToken: string | null = null;

    const authConnector = async (loginHint?: string) => {
      if (loginHint === TARGET_GOOGLE_ACCOUNT_EMAIL && currentAccount === 'ready_target') {
        currentAccount = TARGET_GOOGLE_ACCOUNT_EMAIL;
      }
      currentToken = `tok_${currentAccount}`;
      return { userEmail: currentAccount, accessToken: currentToken };
    };

    const driveClientFactory = () => {
      return currentAccount === TARGET_GOOGLE_ACCOUNT_EMAIL ? targetDrive : wrongDrive;
    };

    render(
      <BankingVaultApp
        store={store}
        iterations={1000}
        authConnector={authConnector}
        authDisconnector={async () => {
          currentToken = null;
        }}
        driveClientFactory={driveClientFactory}
      />
    );

    // 1. Initialize vault and add a bank account
    fireEvent.click(screen.getAllByRole('button', { name: /Set Master Password/i })[0]);
    const setupDialog = screen.getByRole('dialog');
    fireEvent.change(within(setupDialog).getByLabelText(/^Master Password$/i), {
      target: { value: 'VaultUiPass#2026' },
    });
    fireEvent.change(within(setupDialog).getByLabelText(/Confirm Master Password/i), {
      target: { value: 'VaultUiPass#2026' },
    });
    fireEvent.click(within(setupDialog).getByRole('button', { name: /Initialize & Unlock/i }));

    await waitFor(() => {
      expect(screen.getByTestId('vault-lock-state')).toHaveTextContent('Unlocked');
    });

    fireEvent.click(screen.getAllByRole('button', { name: /Add Bank Details/i })[0]);
    const formDialog = screen.getByRole('dialog');
    fireEvent.change(within(formDialog).getByLabelText(/Bank Name/i), {
      target: { value: SAMPLE_BANK_1.bankName },
    });
    fireEvent.change(within(formDialog).getByLabelText(/Bank URL/i), {
      target: { value: SAMPLE_BANK_1.bankUrl },
    });
    fireEvent.change(within(formDialog).getByLabelText(/Account Number/i), {
      target: { value: SAMPLE_BANK_1.accountNumber },
    });
    fireEvent.change(within(formDialog).getByLabelText(/Customer ID/i), {
      target: { value: SAMPLE_BANK_1.customerId },
    });
    fireEvent.change(within(formDialog).getByLabelText(/IFSC Code/i), {
      target: { value: SAMPLE_BANK_1.ifscCode },
    });
    fireEvent.change(within(formDialog).getByLabelText(/User ID/i), {
      target: { value: SAMPLE_BANK_1.userId },
    });
    fireEvent.change(within(formDialog).getByLabelText(/^Login Password/i), {
      target: { value: SAMPLE_BANK_1.loginPassword },
    });
    fireEvent.change(within(formDialog).getByLabelText(/^Transaction Password/i), {
      target: { value: SAMPLE_BANK_1.transactionPassword },
    });
    fireEvent.click(within(formDialog).getByRole('button', { name: /Save Bank Details/i }));

    await waitFor(() => {
      expect(screen.getByTestId('total-account-count')).toHaveTextContent('1');
    });

    // 2. Connect with wrong account first -> AccountSwitchModal prompts for local-only record confirmation
    currentAccount = 'avijit.sri@gmail.com';
    fireEvent.click(screen.getByRole('button', { name: /Connect Google Drive/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Confirm Google Drive Account Switch/i })
      ).toBeInTheDocument();
    });
    expect(screen.getByText(/differs from target avijit\.connectify@gmail\.com/i)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /Migrate & Sync 1 Record\(s\) to This Account/i })
    );

    // Connected to wrong account -> mismatch banner + Switch Account button visible
    await waitFor(() => {
      expect(screen.getByTestId('drive-account-mismatch-banner')).toBeInTheDocument();
    });
    expect(screen.getByTestId('drive-folder-id')).toHaveTextContent('folder_old_77');

    // 3. Switch to avijit.connectify@gmail.com
    currentAccount = TARGET_GOOGLE_ACCOUNT_EMAIL;
    fireEvent.click(screen.getByRole('button', { name: /Switch Account/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Confirm Google Drive Account Switch/i })
      ).toBeInTheDocument();
    });

    // Test cancelling first -> does not migrate to targetDrive
    fireEvent.click(screen.getByRole('button', { name: /Cancel Switch/i }));
    await waitFor(() => {
      expect(
        screen.queryByRole('heading', { name: /Confirm Google Drive Account Switch/i })
      ).not.toBeInTheDocument();
    });
    expect(await targetDrive.listFolderFiles('folder_target_88')).toHaveLength(0);

    // Reconnect and confirm migration to avijit.connectify@gmail.com
    fireEvent.click(screen.getByRole('button', { name: /Connect Google Drive/i }));
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Confirm Google Drive Account Switch/i })
      ).toBeInTheDocument();
    });
    fireEvent.click(
      screen.getByRole('button', { name: /Migrate & Sync 1 Record\(s\) to This Account/i })
    );

    await waitFor(() => {
      expect(screen.getByTestId('drive-connected-email')).toHaveTextContent(
        TARGET_GOOGLE_ACCOUNT_EMAIL
      );
    });
    expect(screen.queryByTestId('drive-account-mismatch-banner')).not.toBeInTheDocument();
    expect(screen.getByTestId('drive-folder-id')).toHaveTextContent('folder_target_88');

    // Target Drive now contains encrypted vault-config.json and bank record
    const targetFiles = await targetDrive.listFolderFiles('folder_target_88');
    expect(targetFiles).toHaveLength(2);
    expect(wrongDrive.deleteCalls).toHaveLength(0);

    // Open Settings modal and check Google Drive Account section displays target email + folder ID
    fireEvent.click(screen.getAllByRole('button', { name: /Settings/i })[0]);
    await waitFor(() => {
      expect(screen.getByTestId('settings-connected-email')).toHaveTextContent(
        TARGET_GOOGLE_ACCOUNT_EMAIL
      );
    });
    expect(screen.getByTestId('settings-folder-info')).toHaveTextContent('folder_target_88');
  });
});
