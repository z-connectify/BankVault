import { describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import { MemoryVaultStore } from '@/src/db/indexedDb';
import { BankService } from '@/src/services/bankService';
import {
  DriveConflictError,
  RealGoogleDriveClient,
  type DriveApiClient,
  type DriveFileMetadata,
} from '@/src/services/googleDriveService';
import {
  applyImportZip,
  exportBankZip,
  parseAndValidateImportZip,
  VaultSession,
} from '@/src/services/vaultService';
import type { BankAccountFormValues, EditableFieldKey } from '@/src/types/vault';

class InMemoryDriveServer implements DriveApiClient {
  folders = new Map<string, string>(); // folderName -> id
  files = new Map<
    string,
    { id: string; folderId: string; name: string; content: unknown; modifiedTime: string }
  >();
  private counter = 1;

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

const BASE_ACCOUNT: BankAccountFormValues = {
  bankName: 'ICICI Bank',
  bankUrl: 'https://infinity.icicibank.com',
  bankLogo: '',
  accountNumber: '000556677889',
  accountType: 'Salary',
  customerId: '00445566',
  ifscCode: 'ICIC0000123',
  userId: 'icici_user_01',
  loginPassword: 'IciciLogin#1',
  transactionPassword: 'IciciTxn#1',
  cardNumber: '4532111122223333',
  cardCvv: '814',
  cardPin: '2468',
};

describe('BankService, Google Drive HTTP client, Sync, Conflict & Backup', () => {
  it('RealGoogleDriveClient creates/reuses Bank folder, uploads JSON, and updates in place via PATCH', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const parsedUrl = new URL(String(input));
      const url = parsedUrl.pathname + parsedUrl.search;
      const qParam = parsedUrl.searchParams.get('q') ?? '';
      const method = init?.method ?? 'GET';
      if (parsedUrl.pathname.endsWith('/drive/v3/files') && method === 'GET' && qParam.includes("name = 'Bank'")) {
        return new Response(JSON.stringify({ files: [] }), { status: 200 });
      }
      if (url.includes('/drive/v3/files?fields=id') && method === 'POST') {
        return new Response(JSON.stringify({ id: 'drive_bank_folder_1', name: 'Bank' }), {
          status: 200,
        });
      }
      if (url.includes('/upload/drive/v3/files?uploadType=multipart') && method === 'POST') {
        return new Response(
          JSON.stringify({
            id: 'drive_file_1',
            name: 'bank_rec_123.json',
            modifiedTime: '2026-12-14T10:00:00.000Z',
            md5Checksum: 'abc',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/drive/v3/files/drive_file_1?fields=') && method === 'GET') {
        return new Response(
          JSON.stringify({
            id: 'drive_file_1',
            name: 'bank_rec_123.json',
            modifiedTime: '2026-12-14T10:00:00.000Z',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/upload/drive/v3/files/drive_file_1?uploadType=media') && method === 'PATCH') {
        return new Response(
          JSON.stringify({
            id: 'drive_file_1',
            name: 'bank_rec_123.json',
            modifiedTime: '2026-12-14T10:05:00.000Z',
            md5Checksum: 'def',
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchMock as typeof fetch;
    try {
      const client = new RealGoogleDriveClient(() => 'mock_oauth_token');
      const folderId = await client.findOrCreateBankFolder('Bank');
      expect(folderId).toBe('drive_bank_folder_1');

      const created = await client.createJsonFile(folderId, 'bank_rec_123.json', { hello: 'world' });
      expect(created.id).toBe('drive_file_1');

      const updated = await client.updateJsonFile(
        created.id,
        { hello: 'updated' },
        '2026-12-14T10:00:00.000Z'
      );
      expect(updated.modifiedTime).toBe('2026-12-14T10:05:00.000Z');
      expect(fetchMock).toHaveBeenCalledTimes(5);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('adds multiple accounts at same bank, updates every field in-place without duplicates, and propagates deletions', async () => {
    const store = new MemoryVaultStore();
    const session = new VaultSession();
    await session.initializeVault(store, 'StrongMasterVault#99');

    const drive = new InMemoryDriveServer();
    const folderId = await drive.findOrCreateBankFolder('Bank');
    await store.saveDriveConnection({
      folderId,
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: 'user@example.com',
      lastSyncedAt: null,
    });

    const service = new BankService({
      store,
      session,
      getDriveClient: () => drive,
      isOnline: () => true,
    });

    const first = await service.createBankAccount(BASE_ACCOUNT);
    const second = await service.createBankAccount({
      ...BASE_ACCOUNT,
      accountNumber: '000998877665',
      accountType: 'Savings',
    });

    expect(first.cloudSynced).toBe(true);
    expect(second.cloudSynced).toBe(true);
    expect(first.record.recordId).not.toBe(second.record.recordId);

    const filesAfterCreate = await drive.listFolderFiles(folderId);
    expect(filesAfterCreate).toHaveLength(2);

    // Edit every individual field on first record and verify zero duplicate Drive files
    const updates: Array<[EditableFieldKey, string]> = [
      ['bankName', 'ICICI Wealth Bank'],
      ['bankUrl', 'https://wealth.icicibank.com'],
      ['bankLogo', 'https://wealth.icicibank.com/logo.png'],
      ['accountNumber', '000111222333'],
      ['accountType', 'Current'],
      ['customerId', '00887766'],
      ['ifscCode', 'ICIC0009999'],
      ['userId', 'icici_wealth_user'],
      ['loginPassword', 'NewLogin#99'],
      ['transactionPassword', 'NewTxn#99'],
      ['cardNumber', '5412000011112222'],
      ['cardCvv', '905'],
      ['cardPin', '7531'],
    ];

    for (const [field, val] of updates) {
      const outcome = await service.updateBankField(
        first.record.recordId,
        field,
        val as BankAccountFormValues[typeof field]
      );
      expect(outcome.cloudSynced).toBe(true);
    }

    const filesAfterEdits = await drive.listFolderFiles(folderId);
    expect(filesAfterEdits).toHaveLength(2);

    const list = await service.listDecryptedAccounts();
    const edited = list.find((item) => item.record.recordId === first.record.recordId);
    expect(edited?.record.accountNumber).toBe('000111222333');
    expect(edited?.record.ifscCode).toBe('ICIC0009999');
    expect(edited?.record.cardNumber).toBe('5412000011112222');
    expect(edited?.record.cardCvv).toBe('905');
    expect(edited?.record.cardPin).toBe('7531');
    expect(edited?.record.version).toBe(14);

    // Delete second account and verify deletion + tombstone propagation
    const delOutcome = await service.deleteBankAccount(second.record.recordId);
    expect(delOutcome.cloudDeleted).toBe(true);

    const filesAfterDelete = await drive.listFolderFiles(folderId);
    expect(filesAfterDelete.some((f) => f.name.includes(second.record.recordId))).toBe(false);

    // Second device syncs and should NOT resurrect deleted account
    const device2Store = new MemoryVaultStore();
    const device2Session = new VaultSession();
    await device2Session.initializeVault(device2Store, 'StrongMasterVault#99');
    await device2Store.saveDriveConnection({
      folderId,
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: 'user@example.com',
      lastSyncedAt: null,
    });
    const device2Service = new BankService({
      store: device2Store,
      session: device2Session,
      getDriveClient: () => drive,
      isOnline: () => true,
    });
    const syncRes = await device2Service.syncWithDrive();
    expect(syncRes.errors).toEqual([]);
    const device2List = await device2Service.listDecryptedAccounts();
    expect(device2List).toHaveLength(1);
    expect(device2List[0].record.recordId).toBe(first.record.recordId);
  }, 30000);

  it('queues offline edits and detects/resolves Drive conflicts without silently overwriting', async () => {
    const store = new MemoryVaultStore();
    const session = new VaultSession();
    await session.initializeVault(store, 'MasterOfflineVault#1');

    const drive = new InMemoryDriveServer();
    const folderId = await drive.findOrCreateBankFolder('Bank');
    await store.saveDriveConnection({
      folderId,
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: 'user@example.com',
      lastSyncedAt: null,
    });

    let online = true;
    const service = new BankService({
      store,
      session,
      getDriveClient: () => drive,
      isOnline: () => online,
    });

    const created = await service.createBankAccount(BASE_ACCOUNT);
    expect(created.cloudSynced).toBe(true);

    // Go offline and edit userId locally
    online = false;
    const offlineUpdate = await service.updateBankField(
      created.record.recordId,
      'userId',
      'offline_user_id'
    );
    expect(offlineUpdate.cloudSynced).toBe(false);
    expect(offlineUpdate.sync.syncStatus).toBe('pending_update');

    // Meanwhile another device updates the SAME field on Drive
    const remoteFileId = created.sync.driveFileId!;
    const remoteEnvelope = await drive.downloadJsonFile(remoteFileId);
    const decryptedRemote = await session.decryptRecord(remoteEnvelope as never);
    const updatedRemoteRecord = {
      ...decryptedRemote,
      userId: 'remote_device_user',
      updatedAt: new Date(Date.now() + 5000).toISOString(),
      version: decryptedRemote.version + 1,
    };
    const reEncryptedRemote = await session.encryptRecord(updatedRemoteRecord);
    await drive.updateJsonFile(remoteFileId, reEncryptedRemote);

    // Come back online and sync -> should detect conflict!
    online = true;
    const syncResult = await service.syncWithDrive();
    expect(syncResult.conflicts).toHaveLength(1);
    expect(syncResult.conflicts[0].canAutoMerge).toBe(false);

    // User resolves keeping remote copy
    await service.resolveConflict(syncResult.conflicts[0], 'keep_remote');
    const finalRecords = await service.listDecryptedAccounts();
    expect(finalRecords[0].record.userId).toBe('remote_device_user');

    // Recoverable backups were saved before resolution
    const backups = await store.getBackups();
    expect(backups.length).toBeGreaterThanOrEqual(2);
  }, 30000);

  it('exports Bank.zip without plaintext and validates imports with conflict confirmation', async () => {
    const store = new MemoryVaultStore();
    const session = new VaultSession();
    await session.initializeVault(store, 'ZipMasterVault#2026');
    const service = new BankService({
      store,
      session,
      getDriveClient: () => null,
      isOnline: () => false,
    });

    const created = await service.createBankAccount(BASE_ACCOUNT);
    const zipBlob = await exportBankZip(store);
    const zipBuffer = await zipBlob.arrayBuffer();

    // Verify no plaintext credentials appear anywhere in exported ZIP
    const exportedZip = await JSZip.loadAsync(zipBuffer);
    for (const name of Object.keys(exportedZip.files)) {
      const entry = exportedZip.files[name];
      if (!entry.dir) {
        const text = await entry.async('string');
        expect(text).not.toContain('IciciLogin#1');
        expect(text).not.toContain('000556677889');
        expect(text).not.toContain('4532111122223333');
        expect(text).not.toContain('2468');
        expect(text).not.toContain('ZipMasterVault#2026');
      }
    }

    // Import into a fresh store
    const targetStore = new MemoryVaultStore();
    const parsedFresh = await parseAndValidateImportZip(zipBuffer, targetStore);
    expect(parsedFresh.newEnvelopes).toHaveLength(1);
    expect(parsedFresh.conflicts).toHaveLength(0);

    const applied = await applyImportZip(parsedFresh, targetStore, {});
    expect(applied.imported).toBe(1);

    // Modify record in original store, re-export, and inspect conflict in targetStore
    await service.updateBankField(created.record.recordId, 'bankName', 'ICICI Updated');
    const secondZipBuf = await (await exportBankZip(store)).arrayBuffer();
    const parsedConflict = await parseAndValidateImportZip(secondZipBuf, targetStore);
    expect(parsedConflict.conflicts).toHaveLength(1);

    // Reject path-traversal ZIP
    const evilZip = new JSZip();
    evilZip.file('../malicious.json', '{"bad": true}');
    const evilBuf = await evilZip.generateAsync({ type: 'uint8array' });
    await expect(parseAndValidateImportZip(evilBuf, targetStore)).rejects.toThrow(
      /unsafe archive entry path/
    );
  }, 30000);

  it('reuses existing Bank folder ID, adopts remote vault-config.json on fresh browsers, and safely migrates legacy plaintext files', async () => {
    const drive = new InMemoryDriveServer();
    const existingFolderId = await drive.findOrCreateBankFolder('Bank');

    // Device A sets up vault-config.json and an encrypted record on Drive
    const storeA = new MemoryVaultStore();
    const sessionA = new VaultSession();
    const configA = await sessionA.initializeVault(storeA, 'RealVaultPass#2026');
    await storeA.saveDriveConnection({
      folderId: existingFolderId,
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: 'avijit@example.com',
      lastSyncedAt: null,
    });
    const serviceA = new BankService({
      store: storeA,
      session: sessionA,
      getDriveClient: () => drive,
      isOnline: () => true,
    });
    await serviceA.createBankAccount(BASE_ACCOUNT);
    await serviceA.syncWithDrive();

    // Also place a legacy plaintext JSON record inside the same Bank folder
    const legacyFile = await drive.createJsonFile(existingFolderId, 'legacy_sbi.json', {
      bankName: 'Legacy SBI',
      bankUrl: 'https://retail.onlinesbi.sbi',
      accountNumber: '000999888777',
      accountType: 'Savings',
      customerId: '00112233',
      ifscCode: 'SBIN0001234',
      userId: 'legacy_user',
      loginPassword: 'LegacyPass#1',
      transactionPassword: 'LegacyTxn#2',
    });

    // Fresh GitHub-hosted browser starts with empty IndexedDB (but accidentally clicked setup or didn't)
    const storeB = new MemoryVaultStore();
    const sessionB = new VaultSession();
    await sessionB.initializeVault(storeB, 'TemporaryLocalPass#1');
    await storeB.saveDriveConnection({
      folderId: existingFolderId,
      folderName: 'Bank',
      configFileId: null,
      connectedEmail: 'avijit@example.com',
      lastSyncedAt: null,
    });
    const findSpy = vi.spyOn(drive, 'findOrCreateBankFolder');

    const serviceB = new BankService({
      store: storeB,
      session: sessionB,
      getDriveClient: () => drive,
      isOnline: () => true,
    });

    const syncRes = await serviceB.syncWithDrive();
    // Existing folder ID was reused directly without creating/searching duplicate folders
    expect(findSpy).not.toHaveBeenCalled();
    // Adopted Device A's vault-config.json because local had 0 accounts
    expect(syncRes.adoptedRemoteConfig).toBe(true);
    const savedConfigB = await storeB.getVaultConfig();
    expect(savedConfigB?.vaultId).toBe(configA.vaultId);

    // Legacy plaintext file was detected and NOT overwritten before unlock & confirmation
    expect(syncRes.legacyPlaintextFiles).toHaveLength(1);
    expect(drive.files.has(legacyFile.id)).toBe(true);

    // Unlock fresh browser with real vault password
    sessionB.lock();
    await sessionB.unlockVault(storeB, 'RealVaultPass#2026');

    // Run controlled 7-step migration with explicit deletion opt-in
    const migration = await serviceB.migrateLegacyPlaintextFiles(syncRes.legacyPlaintextFiles, {
      deleteOriginals: true,
    });
    expect(migration.migratedCount).toBe(1);
    expect(migration.failed).toEqual([]);

    // Old plaintext file removed ONLY after encrypted replacement was verified on Drive
    expect(drive.files.has(legacyFile.id)).toBe(false);
    const folderFiles = await drive.listFolderFiles(existingFolderId);
    expect(folderFiles.some((f) => f.name.startsWith('bank_'))).toBe(true);
    for (const file of folderFiles) {
      const text = JSON.stringify(drive.files.get(file.id)?.content ?? '');
      expect(text).not.toContain('LegacyPass#1');
      expect(text).not.toContain('000999888777');
    }

    // Both accounts decrypt cleanly in Store B (including leading zeros)
    const accounts = await serviceB.listDecryptedAccounts();
    expect(accounts).toHaveLength(2);
    expect(accounts.some((a) => a.record.accountNumber === '000999888777')).toBe(true);
  }, 30000);
});
