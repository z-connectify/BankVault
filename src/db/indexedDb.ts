import Dexie, { type Table } from 'dexie';
import type {
  BackupEntry,
  DriveConnectionMetadata,
  EncryptedBankEnvelope,
  LegacyMigrationJournal,
  PasswordRotationState,
  SyncMetadataRecord,
  VaultConfigFile,
  VaultSettings,
} from '@/src/types/vault';

export interface StoredEnvelopeRow {
  recordId: string;
  envelope: EncryptedBankEnvelope;
  updatedAt: string;
}

export interface VaultMetaRow {
  key:
    | 'vaultConfig'
    | 'driveConnection'
    | 'vaultSettings'
    | 'passwordRotationState'
    | 'legacyMigrationJournal';
  value:
    | VaultConfigFile
    | DriveConnectionMetadata
    | VaultSettings
    | PasswordRotationState
    | LegacyMigrationJournal;
}

export interface VaultStore {
  getEnvelope(recordId: string): Promise<EncryptedBankEnvelope | null>;
  getAllEnvelopes(): Promise<EncryptedBankEnvelope[]>;
  putEnvelope(envelope: EncryptedBankEnvelope): Promise<void>;
  deleteEnvelope(recordId: string): Promise<void>;

  getSyncMeta(recordId: string): Promise<SyncMetadataRecord | null>;
  getAllSyncMeta(): Promise<SyncMetadataRecord[]>;
  putSyncMeta(meta: SyncMetadataRecord): Promise<void>;
  deleteSyncMeta(recordId: string): Promise<void>;

  getVaultConfig(): Promise<VaultConfigFile | null>;
  saveVaultConfig(config: VaultConfigFile): Promise<void>;

  getDriveConnection(): Promise<DriveConnectionMetadata>;
  saveDriveConnection(conn: DriveConnectionMetadata): Promise<void>;

  getSettings(): Promise<VaultSettings>;
  saveSettings(settings: VaultSettings): Promise<void>;

  addBackup(entry: BackupEntry): Promise<void>;
  getBackups(): Promise<BackupEntry[]>;

  getPasswordRotationState(): Promise<PasswordRotationState | null>;
  savePasswordRotationState(state: PasswordRotationState | null): Promise<void>;
  getLegacyMigrationJournal(): Promise<LegacyMigrationJournal | null>;
  saveLegacyMigrationJournal(journal: LegacyMigrationJournal | null): Promise<void>;
  commitPasswordRotation(params: {
    config: VaultConfigFile;
    envelopes: EncryptedBankEnvelope[];
    syncMetas: SyncMetadataRecord[];
    driveConnection?: DriveConnectionMetadata;
  }): Promise<void>;
  clearWorkingVaultForAccountSwitch(): Promise<void>;

  clearAllData(): Promise<void>;
}

const DEFAULT_DRIVE_CONNECTION: DriveConnectionMetadata = {
  folderId: null,
  folderName: 'Bank',
  configFileId: null,
  connectedEmail: null,
  folderOwnerEmail: null,
  folderOwnerUid: null,
  targetAccountEmail: 'avijit.connectify@gmail.com',
  lastSyncedAt: null,
};

const DEFAULT_SETTINGS: VaultSettings = {
  inactivityTimeoutMinutes: 15,
  lockOnTabHide: false,
};

class SecureVaultDexieDB extends Dexie {
  envelopes!: Table<StoredEnvelopeRow, string>;
  syncMeta!: Table<SyncMetadataRecord, string>;
  vaultMeta!: Table<VaultMetaRow, string>;
  backups!: Table<BackupEntry, string>;

  constructor(dbName = 'SecureBankingVaultDB') {
    super(dbName);
    this.version(1).stores({
      envelopes: 'recordId, updatedAt',
      syncMeta: 'recordId, driveFileId, syncStatus, deleted, updatedAt',
      vaultMeta: 'key',
      backups: 'id, recordId, capturedAt',
    });
  }
}

export class DexieVaultStore implements VaultStore {
  private db: SecureVaultDexieDB;

  constructor(dbName = 'SecureBankingVaultDB') {
    this.db = new SecureVaultDexieDB(dbName);
  }

  async getEnvelope(recordId: string): Promise<EncryptedBankEnvelope | null> {
    const row = await this.db.envelopes.get(recordId);
    return row ? row.envelope : null;
  }

  async getAllEnvelopes(): Promise<EncryptedBankEnvelope[]> {
    const rows = await this.db.envelopes.toArray();
    return rows.map((r) => r.envelope);
  }

  async putEnvelope(envelope: EncryptedBankEnvelope): Promise<void> {
    await this.db.envelopes.put({
      recordId: envelope.recordId,
      envelope,
      updatedAt: envelope.updatedAt,
    });
  }

  async deleteEnvelope(recordId: string): Promise<void> {
    await this.db.envelopes.delete(recordId);
  }

  async getSyncMeta(recordId: string): Promise<SyncMetadataRecord | null> {
    return (await this.db.syncMeta.get(recordId)) ?? null;
  }

  async getAllSyncMeta(): Promise<SyncMetadataRecord[]> {
    return this.db.syncMeta.toArray();
  }

  async putSyncMeta(meta: SyncMetadataRecord): Promise<void> {
    await this.db.syncMeta.put(meta);
  }

  async deleteSyncMeta(recordId: string): Promise<void> {
    await this.db.syncMeta.delete(recordId);
  }

  async getVaultConfig(): Promise<VaultConfigFile | null> {
    const row = await this.db.vaultMeta.get('vaultConfig');
    return row ? (row.value as VaultConfigFile) : null;
  }

  async saveVaultConfig(config: VaultConfigFile): Promise<void> {
    await this.db.vaultMeta.put({ key: 'vaultConfig', value: config });
  }

  async getDriveConnection(): Promise<DriveConnectionMetadata> {
    const row = await this.db.vaultMeta.get('driveConnection');
    return row
      ? { ...DEFAULT_DRIVE_CONNECTION, ...(row.value as DriveConnectionMetadata) }
      : { ...DEFAULT_DRIVE_CONNECTION };
  }

  async saveDriveConnection(conn: DriveConnectionMetadata): Promise<void> {
    await this.db.vaultMeta.put({ key: 'driveConnection', value: conn });
  }

  async getSettings(): Promise<VaultSettings> {
    const row = await this.db.vaultMeta.get('vaultSettings');
    return row
      ? { ...DEFAULT_SETTINGS, ...(row.value as VaultSettings) }
      : { ...DEFAULT_SETTINGS };
  }

  async saveSettings(settings: VaultSettings): Promise<void> {
    await this.db.vaultMeta.put({ key: 'vaultSettings', value: settings });
  }

  async addBackup(entry: BackupEntry): Promise<void> {
    await this.db.backups.put(entry);
  }

  async getBackups(): Promise<BackupEntry[]> {
    return this.db.backups.orderBy('capturedAt').reverse().toArray();
  }

  async getPasswordRotationState(): Promise<PasswordRotationState | null> {
    const row = await this.db.vaultMeta.get('passwordRotationState');
    return row ? (row.value as PasswordRotationState) : null;
  }

  async savePasswordRotationState(state: PasswordRotationState | null): Promise<void> {
    if (state === null) {
      await this.db.vaultMeta.delete('passwordRotationState');
    } else {
      await this.db.vaultMeta.put({ key: 'passwordRotationState', value: state });
    }
  }

  async getLegacyMigrationJournal(): Promise<LegacyMigrationJournal | null> {
    const row = await this.db.vaultMeta.get('legacyMigrationJournal');
    return row ? (row.value as LegacyMigrationJournal) : null;
  }

  async saveLegacyMigrationJournal(journal: LegacyMigrationJournal | null): Promise<void> {
    if (journal === null) {
      await this.db.vaultMeta.delete('legacyMigrationJournal');
    } else {
      await this.db.vaultMeta.put({ key: 'legacyMigrationJournal', value: journal });
    }
  }

  async commitPasswordRotation(params: {
    config: VaultConfigFile;
    envelopes: EncryptedBankEnvelope[];
    syncMetas: SyncMetadataRecord[];
    driveConnection?: DriveConnectionMetadata;
  }): Promise<void> {
    await this.db.transaction(
      'rw',
      [this.db.envelopes, this.db.syncMeta, this.db.vaultMeta],
      async () => {
        await this.db.vaultMeta.put({ key: 'vaultConfig', value: params.config });
        for (const envelope of params.envelopes) {
          await this.db.envelopes.put({
            recordId: envelope.recordId,
            envelope,
            updatedAt: envelope.updatedAt,
          });
        }
        for (const meta of params.syncMetas) {
          await this.db.syncMeta.put(meta);
        }
        if (params.driveConnection) {
          await this.db.vaultMeta.put({
            key: 'driveConnection',
            value: params.driveConnection,
          });
        }
        await this.db.vaultMeta.delete('passwordRotationState');
      }
    );
  }

  async clearWorkingVaultForAccountSwitch(): Promise<void> {
    await this.db.transaction(
      'rw',
      [this.db.envelopes, this.db.syncMeta, this.db.vaultMeta],
      async () => {
        await this.db.envelopes.clear();
        await this.db.syncMeta.clear();
        await this.db.vaultMeta.delete('vaultConfig');
        await this.db.vaultMeta.delete('passwordRotationState');
        await this.db.vaultMeta.delete('legacyMigrationJournal');
      }
    );
  }

  async clearAllData(): Promise<void> {
    await this.db.transaction(
      'rw',
      [this.db.envelopes, this.db.syncMeta, this.db.vaultMeta, this.db.backups],
      async () => {
        await this.db.envelopes.clear();
        await this.db.syncMeta.clear();
        await this.db.vaultMeta.clear();
        await this.db.backups.clear();
      }
    );
  }
}

export class MemoryVaultStore implements VaultStore {
  private envelopes = new Map<string, EncryptedBankEnvelope>();
  private syncMeta = new Map<string, SyncMetadataRecord>();
  private vaultConfig: VaultConfigFile | null = null;
  private driveConnection: DriveConnectionMetadata = { ...DEFAULT_DRIVE_CONNECTION };
  private settings: VaultSettings = { ...DEFAULT_SETTINGS };
  private backups: BackupEntry[] = [];
  private passwordRotationState: PasswordRotationState | null = null;
  private legacyMigrationJournal: LegacyMigrationJournal | null = null;

  async getEnvelope(recordId: string): Promise<EncryptedBankEnvelope | null> {
    return this.envelopes.get(recordId) ?? null;
  }

  async getAllEnvelopes(): Promise<EncryptedBankEnvelope[]> {
    return Array.from(this.envelopes.values());
  }

  async putEnvelope(envelope: EncryptedBankEnvelope): Promise<void> {
    this.envelopes.set(envelope.recordId, structuredClone(envelope));
  }

  async deleteEnvelope(recordId: string): Promise<void> {
    this.envelopes.delete(recordId);
  }

  async getSyncMeta(recordId: string): Promise<SyncMetadataRecord | null> {
    const found = this.syncMeta.get(recordId);
    return found ? structuredClone(found) : null;
  }

  async getAllSyncMeta(): Promise<SyncMetadataRecord[]> {
    return Array.from(this.syncMeta.values()).map((m) => structuredClone(m));
  }

  async putSyncMeta(meta: SyncMetadataRecord): Promise<void> {
    this.syncMeta.set(meta.recordId, structuredClone(meta));
  }

  async deleteSyncMeta(recordId: string): Promise<void> {
    this.syncMeta.delete(recordId);
  }

  async getVaultConfig(): Promise<VaultConfigFile | null> {
    return this.vaultConfig ? structuredClone(this.vaultConfig) : null;
  }

  async saveVaultConfig(config: VaultConfigFile): Promise<void> {
    this.vaultConfig = structuredClone(config);
  }

  async getDriveConnection(): Promise<DriveConnectionMetadata> {
    return structuredClone(this.driveConnection);
  }

  async saveDriveConnection(conn: DriveConnectionMetadata): Promise<void> {
    this.driveConnection = structuredClone(conn);
  }

  async getSettings(): Promise<VaultSettings> {
    return structuredClone(this.settings);
  }

  async saveSettings(settings: VaultSettings): Promise<void> {
    this.settings = structuredClone(settings);
  }

  async addBackup(entry: BackupEntry): Promise<void> {
    this.backups.unshift(structuredClone(entry));
  }

  async getBackups(): Promise<BackupEntry[]> {
    return structuredClone(this.backups);
  }

  async getPasswordRotationState(): Promise<PasswordRotationState | null> {
    return this.passwordRotationState
      ? structuredClone(this.passwordRotationState)
      : null;
  }

  async savePasswordRotationState(state: PasswordRotationState | null): Promise<void> {
    this.passwordRotationState = state ? structuredClone(state) : null;
  }

  async getLegacyMigrationJournal(): Promise<LegacyMigrationJournal | null> {
    return this.legacyMigrationJournal
      ? structuredClone(this.legacyMigrationJournal)
      : null;
  }

  async saveLegacyMigrationJournal(journal: LegacyMigrationJournal | null): Promise<void> {
    this.legacyMigrationJournal = journal ? structuredClone(journal) : null;
  }

  async commitPasswordRotation(params: {
    config: VaultConfigFile;
    envelopes: EncryptedBankEnvelope[];
    syncMetas: SyncMetadataRecord[];
    driveConnection?: DriveConnectionMetadata;
  }): Promise<void> {
    this.vaultConfig = structuredClone(params.config);
    for (const envelope of params.envelopes) {
      this.envelopes.set(envelope.recordId, structuredClone(envelope));
    }
    for (const meta of params.syncMetas) {
      this.syncMeta.set(meta.recordId, structuredClone(meta));
    }
    if (params.driveConnection) {
      this.driveConnection = structuredClone(params.driveConnection);
    }
    this.passwordRotationState = null;
  }

  async clearWorkingVaultForAccountSwitch(): Promise<void> {
    this.envelopes.clear();
    this.syncMeta.clear();
    this.vaultConfig = null;
    this.passwordRotationState = null;
    this.legacyMigrationJournal = null;
  }

  async clearAllData(): Promise<void> {
    this.envelopes.clear();
    this.syncMeta.clear();
    this.vaultConfig = null;
    this.driveConnection = { ...DEFAULT_DRIVE_CONNECTION };
    this.settings = { ...DEFAULT_SETTINGS };
    this.backups = [];
    this.passwordRotationState = null;
    this.legacyMigrationJournal = null;
  }
}

let defaultStore: VaultStore | null = null;

export function getVaultStore(): VaultStore {
  if (!defaultStore) {
    defaultStore =
      typeof indexedDB !== 'undefined' ? new DexieVaultStore() : new MemoryVaultStore();
  }
  return defaultStore;
}
