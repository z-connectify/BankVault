import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BankingVaultApp } from '@/src/app/BankingVaultApp';
import { MemoryVaultStore } from '@/src/db/indexedDb';
import {
  BankService,
  PasswordRotationInterruptedError,
} from '@/src/services/bankService';
import { decryptEnvelope } from '@/src/services/cryptoService';
import {
  DriveConflictError,
  type DriveApiClient,
  type DriveFileMetadata,
} from '@/src/services/googleDriveService';
import { VaultSession } from '@/src/services/vaultService';
import type { BankAccountFormValues, VaultConfigFile } from '@/src/types/vault';

class ControllableDriveServer implements DriveApiClient {
  folders = new Map<string, string>();
  files = new Map<
    string,
    { id: string; folderId: string; name: string; content: unknown; modifiedTime: string }
  >();
  private counter = 1;
  failNextUpdateForFileName: string | null = null;
  updateCallCount = 0;

  async findOrCreateBankFolder(folderName = 'Bank'): Promise<string> {
    const existing = this.folders.get(folderName);
    if (existing) return existing;
    const id = `folder_${this.counter++}`;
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
    for (const [folderName, folderId] of this.folders.entries()) {
      if (folderId === fileId) {
        return {
          id: folderId,
          name: folderName,
          mimeType: 'application/vnd.google-apps.folder',
          trashed: false,
        };
      }
    }
    const f = this.files.get(fileId);
    if (!f) throw new Error('File not found');
    return {
      id: f.id,
      name: f.name,
      modifiedTime: f.modifiedTime,
      md5Checksum: `md5_${f.modifiedTime}`,
    };
  }

  async downloadJsonFile<T = unknown>(fileId: string): Promise<T> {
    const f = this.files.get(fileId);
    if (!f) throw new Error('File not found');
    return structuredClone(f.content) as T;
  }

  async createJsonFile(
    folderId: string,
    fileName: string,
    content: unknown
  ): Promise<DriveFileMetadata> {
    const id = `file_${this.counter++}`;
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

  async updateJsonFile(
    fileId: string,
    content: unknown,
    expectedModifiedTime?: string | null
  ): Promise<DriveFileMetadata> {
    const existing = this.files.get(fileId);
    if (!existing) throw new Error('File not found');
    this.updateCallCount += 1;
    if (
      this.failNextUpdateForFileName &&
      existing.name === this.failNextUpdateForFileName
    ) {
      this.failNextUpdateForFileName = null;
      throw new Error('Simulated 503 Drive network interruption');
    }
    if (expectedModifiedTime && existing.modifiedTime !== expectedModifiedTime) {
      throw new DriveConflictError('Remote modifiedTime mismatch', {
        id: existing.id,
        name: existing.name,
        modifiedTime: existing.modifiedTime,
      });
    }
    const modifiedTime = new Date(Date.now() + ++this.counter * 1000).toISOString();
    existing.content = structuredClone(content);
    existing.modifiedTime = modifiedTime;
    return {
      id: existing.id,
      name: existing.name,
      modifiedTime,
      md5Checksum: `md5_${modifiedTime}`,
    };
  }

  async deleteFile(fileId: string): Promise<void> {
    this.files.delete(fileId);
  }
}

const ACCOUNT_A: BankAccountFormValues = {
  bankName: 'HDFC Bank',
  bankUrl: 'https://netbanking.hdfcbank.com',
  bankLogo: '',
  accountNumber: '0004411223344',
  accountType: 'Savings',
  customerId: '00881122',
  ifscCode: 'HDFC0000412',
  userId: 'hdfc_alpha',
  loginPassword: 'HdfcLogin#99',
  transactionPassword: 'HdfcTxn#88',
  cardNumber: '4532987654321098',
  cardCvv: '319',
  cardPin: '7042',
};

const ACCOUNT_B: BankAccountFormValues = {
  bankName: 'Axis Bank',
  bankUrl: 'https://www.axisbank.com',
  bankLogo: '',
  accountNumber: '0009988776655',
  accountType: 'Current',
  customerId: '00554433',
  ifscCode: 'UTIB0000221',
  userId: 'axis_beta',
  loginPassword: 'AxisLogin#77',
  transactionPassword: 'AxisTxn#66',
  cardNumber: '',
  cardCvv: '',
  cardPin: '',
};

describe('Master Password Management, Staged Rotation & Recovery', () => {
  it('re-encrypts all records and Bank/vault-config.json in place, rejects old password, and unlocks on a fresh device', async () => {
    const drive = new ControllableDriveServer();
    const folderId = await drive.findOrCreateBankFolder('Bank');
    const store = new MemoryVaultStore();
    const session = new VaultSession(1200);
    await session.initializeVault(store, 'OldMaster#2026');
    await store.saveDriveConnection({
      folderId,
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: 'avijit.sri@gmail.com',
      lastSyncedAt: null,
    });

    const service = new BankService({
      store,
      session,
      getDriveClient: () => drive,
      isOnline: () => true,
    });

    const savedA = await service.createBankAccount(ACCOUNT_A);
    const savedB = await service.createBankAccount(ACCOUNT_B);
    await service.syncWithDrive();

    const oldFileIdA = (await store.getSyncMeta(savedA.record.recordId))?.driveFileId;
    const oldFileIdB = (await store.getSyncMeta(savedB.record.recordId))?.driveFileId;
    const oldConfigFileId = (await store.getDriveConnection()).configFileId;
    const oldEnvA = await store.getEnvelope(savedA.record.recordId);

    const findFolderSpy = vi.spyOn(drive, 'findOrCreateBankFolder');
    const createFileSpy = vi.spyOn(drive, 'createJsonFile');

    const result = await service.changeMasterPassword({
      currentPassword: 'OldMaster#2026',
      newPassword: 'NewMaster#2027',
      confirmNewPassword: 'NewMaster#2027',
    });

    expect(result.migratedCount).toBe(2);
    expect(result.verifiedCount).toBe(2);
    expect(result.cloudUpdated).toBe(true);

    // No duplicate Bank folder or duplicate bank files created
    expect(findFolderSpy).not.toHaveBeenCalled();
    expect(createFileSpy).not.toHaveBeenCalled();
    const folderFiles = await drive.listFolderFiles(folderId);
    expect(folderFiles).toHaveLength(3); // vault-config.json + 2 records

    // File IDs preserved in place
    expect((await store.getSyncMeta(savedA.record.recordId))?.driveFileId).toBe(oldFileIdA);
    expect((await store.getSyncMeta(savedB.record.recordId))?.driveFileId).toBe(oldFileIdB);
    expect((await store.getDriveConnection()).configFileId).toBe(oldConfigFileId);

    // Nonces & salts rotated for every envelope
    const newEnvA = await store.getEnvelope(savedA.record.recordId);
    expect(newEnvA?.encryption.nonce).not.toBe(oldEnvA?.encryption.nonce);
    expect(newEnvA?.encryption.salt).not.toBe(oldEnvA?.encryption.salt);

    // Plaintext secrets never appear in Drive files or local store
    for (const file of folderFiles) {
      const serialized = JSON.stringify(drive.files.get(file.id)?.content ?? '');
      expect(serialized).not.toContain('OldMaster#2026');
      expect(serialized).not.toContain('NewMaster#2027');
      expect(serialized).not.toContain('0004411223344');
      expect(serialized).not.toContain('HdfcLogin#99');
    }

    // Old password rejected, new password unlocks cleanly
    session.lock();
    await expect(session.unlockVault(store, 'OldMaster#2026')).rejects.toThrow();
    await session.unlockVault(store, 'NewMaster#2027');
    const decryptedList = await service.listDecryptedAccounts();
    expect(decryptedList).toHaveLength(2);
    expect(decryptedList.find((d) => d.record.recordId === savedA.record.recordId)?.record.accountNumber).toBe(
      '0004411223344'
    );
    expect(decryptedList.find((d) => d.record.recordId === savedA.record.recordId)?.record.cardPin).toBe(
      '7042'
    );

    // Fresh device pulls from Drive Bank/ and unlocks with NewMaster#2027 (and rejects OldMaster#2026)
    const freshStore = new MemoryVaultStore();
    const freshSession = new VaultSession(1200);
    await freshStore.saveDriveConnection({
      folderId,
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: 'avijit.sri@gmail.com',
      lastSyncedAt: null,
    });
    const freshService = new BankService({
      store: freshStore,
      session: freshSession,
      getDriveClient: () => drive,
      isOnline: () => true,
    });
    await freshService.syncWithDrive();
    await expect(freshSession.unlockVault(freshStore, 'OldMaster#2026')).rejects.toThrow();
    await freshSession.unlockVault(freshStore, 'NewMaster#2027');
    expect(await freshService.listDecryptedAccounts()).toHaveLength(2);

    // Confirm Drive vault-config.json contains migration metadata and no plaintext password
    const driveConfig = await drive.downloadJsonFile<VaultConfigFile>(oldConfigFileId!);
    expect(driveConfig.schemaVersion).toBe(2);
    expect(driveConfig.migration?.status).toBe('completed');
    expect(driveConfig.migration?.recordCount).toBe(2);
  });

  it('rejects wrong current password, mismatched confirmation, weak password, and preserves pre-migration data', async () => {
    const store = new MemoryVaultStore();
    const session = new VaultSession(1200);
    await session.initializeVault(store, 'StrongPass#1');
    const service = new BankService({
      store,
      session,
      getDriveClient: () => null,
      isOnline: () => true,
    });
    const created = await service.createBankAccount(ACCOUNT_A);

    await expect(
      service.changeMasterPassword({
        currentPassword: 'WrongCurrent#1',
        newPassword: 'StrongPass#2',
        confirmNewPassword: 'StrongPass#2',
      })
    ).rejects.toThrow(/incorrect/i);

    await expect(
      service.changeMasterPassword({
        currentPassword: 'StrongPass#1',
        newPassword: 'StrongPass#2',
        confirmNewPassword: 'MismatchPass#2',
      })
    ).rejects.toThrow(/match/i);

    await expect(
      service.changeMasterPassword({
        currentPassword: 'StrongPass#1',
        newPassword: 'short',
        confirmNewPassword: 'short',
      })
    ).rejects.toThrow(/8 characters/i);

    // Original password still unlocks and record intact
    session.lock();
    await session.unlockVault(store, 'StrongPass#1');
    const accounts = await service.listDecryptedAccounts();
    expect(accounts).toHaveLength(1);
    expect(accounts[0].record.recordId).toBe(created.record.recordId);
    expect(await store.getPasswordRotationState()).toBeNull();
  });

  it('handles Drive interruption mid-upload and supports resuming with new password OR rolling back to old password', async () => {
    const drive = new ControllableDriveServer();
    const folderId = await drive.findOrCreateBankFolder('Bank');
    const store = new MemoryVaultStore();
    const session = new VaultSession(1200);
    await session.initializeVault(store, 'InitialPass#1');
    await store.saveDriveConnection({
      folderId,
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: 'avijit.sri@gmail.com',
      lastSyncedAt: null,
    });

    const service = new BankService({
      store,
      session,
      getDriveClient: () => drive,
      isOnline: () => true,
    });
    const savedA = await service.createBankAccount(ACCOUNT_A);
    const savedB = await service.createBankAccount(ACCOUNT_B);
    await service.syncWithDrive();

    // Simulate interruption on the 2nd file upload
    drive.failNextUpdateForFileName = `bank_${savedB.record.recordId}.json`;

    let caughtError: unknown = null;
    try {
      await service.changeMasterPassword({
        currentPassword: 'InitialPass#1',
        newPassword: 'RotatedPass#2',
        confirmNewPassword: 'RotatedPass#2',
      });
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(PasswordRotationInterruptedError);
    // Session locked to prevent inconsistent edits
    expect(session.isUnlocked).toBe(false);

    // Recovery state persisted in IndexedDB without any plaintext password
    const pendingState = await store.getPasswordRotationState();
    expect(pendingState).not.toBeNull();
    expect(pendingState?.completedRecordIds).toEqual([savedA.record.recordId]);
    expect(pendingState?.pendingRecordIds).toEqual([savedB.record.recordId]);
    expect(JSON.stringify(pendingState)).not.toContain('InitialPass#1');
    expect(JSON.stringify(pendingState)).not.toContain('RotatedPass#2');

    // Scenario A: Roll back to previous password across Drive & IndexedDB
    const rollback = await service.rollbackPasswordRotation('InitialPass#1');
    expect(rollback.restoredCount).toBe(2);
    expect(await store.getPasswordRotationState()).toBeNull();

    // Verify all Drive files decrypt with InitialPass#1 again
    const remoteFiles = await drive.listFolderFiles(folderId);
    for (const file of remoteFiles) {
      if (file.name.startsWith('bank_')) {
        const raw = await drive.downloadJsonFile(file.id);
        const decrypted = await decryptEnvelope(raw, 'InitialPass#1');
        expect(decrypted).toBeTruthy();
      }
    }

    // Scenario B: Trigger partial interruption again, then RESUME to new password
    drive.failNextUpdateForFileName = `bank_${savedB.record.recordId}.json`;
    await expect(
      service.changeMasterPassword({
        currentPassword: 'InitialPass#1',
        newPassword: 'FinalPass#3',
        confirmNewPassword: 'FinalPass#3',
      })
    ).rejects.toBeInstanceOf(PasswordRotationInterruptedError);

    // Simulate browser refresh: instantiate brand-new VaultSession + BankService using same store & drive
    const afterRefreshSession = new VaultSession(1200);
    const afterRefreshService = new BankService({
      store,
      session: afterRefreshSession,
      getDriveClient: () => drive,
      isOnline: () => true,
    });

    // Wrong password rejected for resume
    await expect(
      afterRefreshService.resumePasswordRotation('WrongNewPass#3')
    ).rejects.toThrow(/does not match/i);

    const resumed = await afterRefreshService.resumePasswordRotation('FinalPass#3');
    expect(resumed.migratedCount).toBe(2);
    expect(resumed.cloudUpdated).toBe(true);
    expect(await store.getPasswordRotationState()).toBeNull();

    // Old password rejected, new password unlocks all records
    afterRefreshSession.lock();
    await expect(
      afterRefreshSession.unlockVault(store, 'InitialPass#1')
    ).rejects.toThrow();
    await afterRefreshSession.unlockVault(store, 'FinalPass#3');
    expect(await afterRefreshService.listDecryptedAccounts()).toHaveLength(2);
  });

  it('supports Settings -> Change Master Password UI flow, validation, and browser refresh recovery modal', async () => {
    const store = new MemoryVaultStore();
    const { unmount } = render(<BankingVaultApp store={store} iterations={1200} />);

    // Initialize vault & create one account
    fireEvent.click(screen.getAllByRole('button', { name: /Set Master Password/i })[0]);
    const setupDialog = screen.getByRole('dialog');
    fireEvent.change(within(setupDialog).getByLabelText(/^Master Password$/i), {
      target: { value: 'UiPass#111' },
    });
    fireEvent.change(within(setupDialog).getByLabelText(/Confirm Master Password/i), {
      target: { value: 'UiPass#111' },
    });
    fireEvent.click(within(setupDialog).getByRole('button', { name: /Initialize & Unlock/i }));
    await waitFor(() =>
      expect(screen.getByTestId('vault-lock-state')).toHaveTextContent('Unlocked')
    );

    fireEvent.click(screen.getAllByRole('button', { name: /Add Bank Details/i })[0]);
    const formDialog = screen.getByRole('dialog');
    fireEvent.change(within(formDialog).getByLabelText(/Bank Name/i), {
      target: { value: 'Kotak Mahindra' },
    });
    fireEvent.change(within(formDialog).getByLabelText(/Bank URL/i), {
      target: { value: 'https://netbanking.kotak.com' },
    });
    fireEvent.change(within(formDialog).getByLabelText(/Account Number/i), {
      target: { value: '00077112233' },
    });
    fireEvent.change(within(formDialog).getByLabelText(/Customer ID/i), {
      target: { value: '11223344' },
    });
    fireEvent.change(within(formDialog).getByLabelText(/IFSC Code/i), {
      target: { value: 'KKBK0000111' },
    });
    fireEvent.change(within(formDialog).getByLabelText(/User ID/i), {
      target: { value: 'kotak_user' },
    });
    fireEvent.change(within(formDialog).getByLabelText(/^Login Password/i), {
      target: { value: 'KotakLogin#1' },
    });
    fireEvent.change(within(formDialog).getByLabelText(/^Transaction Password/i), {
      target: { value: 'KotakTxn#1' },
    });
    fireEvent.click(within(formDialog).getByRole('button', { name: /Save Bank Details/i }));
    await waitFor(() =>
      expect(screen.getByTestId('total-account-count')).toHaveTextContent('1')
    );

    // Open Settings -> Change Master Password
    fireEvent.click(screen.getAllByRole('button', { name: /Settings/i })[0]);
    const settingsDialog = screen.getByRole('dialog');
    expect(within(settingsDialog).getByText('Change Master Password')).toBeInTheDocument();

    // Test Show/Hide password toggle & mismatch validation
    fireEvent.click(
      within(settingsDialog).getByRole('button', { name: /Show current master password/i })
    );
    expect(within(settingsDialog).getByLabelText(/^Current Master Password$/i)).toHaveAttribute(
      'type',
      'text'
    );

    fireEvent.change(within(settingsDialog).getByLabelText(/^Current Master Password$/i), {
      target: { value: 'UiPass#111' },
    });
    fireEvent.change(within(settingsDialog).getByLabelText(/^New Master Password$/i), {
      target: { value: 'UiPass#222' },
    });
    fireEvent.change(
      within(settingsDialog).getByLabelText(/^Confirm New Master Password$/i),
      {
        target: { value: 'Different#222' },
      }
    );
    fireEvent.click(
      within(settingsDialog).getByRole('button', { name: /Update Master Password/i })
    );
    expect(within(settingsDialog).getByRole('alert')).toHaveTextContent(/does not match/i);

    // Valid password change
    fireEvent.change(within(settingsDialog).getByLabelText(/^Current Master Password$/i), {
      target: { value: 'UiPass#111' },
    });
    fireEvent.change(within(settingsDialog).getByLabelText(/^New Master Password$/i), {
      target: { value: 'UiPass#222' },
    });
    fireEvent.change(
      within(settingsDialog).getByLabelText(/^Confirm New Master Password$/i),
      {
        target: { value: 'UiPass#222' },
      }
    );
    fireEvent.click(
      within(settingsDialog).getByRole('button', { name: /Update Master Password/i })
    );

    await waitFor(() => {
      expect(
        within(settingsDialog).getByText(/Master password changed and verified across 1 record/i)
      ).toBeInTheDocument();
    });

    // Inputs cleared in memory after update
    expect(
      (within(settingsDialog).getByLabelText(/^Current Master Password$/i) as HTMLInputElement).value
    ).toBe('');
    expect(
      (within(settingsDialog).getByLabelText(/^New Master Password$/i) as HTMLInputElement).value
    ).toBe('');

    fireEvent.click(within(settingsDialog).getByRole('button', { name: 'Close' }));

    // Lock vault, reject old password, unlock with new password
    fireEvent.click(screen.getByRole('button', { name: /Lock Vault/i }));
    expect(screen.getByTestId('vault-lock-state')).toHaveTextContent('Locked');

    fireEvent.click(screen.getAllByRole('button', { name: /Unlock Vault/i })[0]);
    const unlockDialog = screen.getByRole('dialog');
    fireEvent.change(within(unlockDialog).getByLabelText(/^Master Password$/i), {
      target: { value: 'UiPass#111' },
    });
    fireEvent.click(within(unlockDialog).getByRole('button', { name: /^Unlock Vault$/i }));
    await waitFor(() => {
      expect(within(unlockDialog).getByRole('alert')).toBeInTheDocument();
    });

    fireEvent.change(within(unlockDialog).getByLabelText(/^Master Password$/i), {
      target: { value: 'UiPass#222' },
    });
    fireEvent.click(within(unlockDialog).getByRole('button', { name: /^Unlock Vault$/i }));
    await waitFor(() => {
      expect(screen.getByTestId('vault-lock-state')).toHaveTextContent('Unlocked');
      expect(screen.getByText('Kotak Mahindra')).toBeInTheDocument();
    });

    // Simulate interrupted migration saved in IndexedDB across browser refresh
    const configBefore = (await store.getVaultConfig())!;
    const envsBefore = await store.getAllEnvelopes();
    await store.savePasswordRotationState({
      rotationId: 'rot_refresh_test',
      startedAt: new Date().toISOString(),
      phase: 'uploading_drive',
      oldConfig: configBefore,
      oldEnvelopes: envsBefore,
      newConfig: configBefore,
      newEnvelopes: envsBefore,
      driveFileIds: {},
      oldConfigFileId: null,
      pendingRecordIds: [envsBefore[0].recordId],
      completedRecordIds: [],
      configUpdatedRemote: false,
      hasDriveTarget: false,
      lastError: 'Simulated tab close during migration',
    });

    unmount();
    render(<BankingVaultApp store={store} iterations={1200} />);

    // Recovery modal auto-opens after browser refresh
    const recoveryDialog = await waitFor(() => screen.getByRole('dialog'));
    expect(
      within(recoveryDialog).getByText(/Pending Password Migration Recovery/i)
    ).toBeInTheDocument();

    fireEvent.change(
      within(recoveryDialog).getByLabelText(/Enter New Master Password to Resume/i),
      { target: { value: 'UiPass#222' } }
    );
    fireEvent.click(
      within(recoveryDialog).getByRole('button', { name: /Resume & Verify Migration/i })
    );

    await waitFor(() => {
      expect(
        within(recoveryDialog).getByText(/Migration completed and verified across 1 record/i)
      ).toBeInTheDocument();
    });
    expect(await store.getPasswordRotationState()).toBeNull();
  });
});
