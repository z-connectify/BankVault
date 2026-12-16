import JSZip from 'jszip';
import type { VaultStore } from '@/src/db/indexedDb';
import {
  ACCOUNT_TYPES,
  bankAccountFormSchema,
  decryptedBankRecordSchema,
  encryptedEnvelopeSchema,
  fieldSchemas,
  masterPasswordSchema,
  vaultConfigSchema,
  VERIFIER_RECORD_ID,
} from '@/src/schemas/bankSchema';
import {
  createKeyCache,
  decryptEnvelope,
  encryptJsonPayload,
  generateOpaqueRecordId,
  sha256Hex,
} from '@/src/services/cryptoService';
import {
  DriveApiError,
  DriveConflictError,
  type DriveApiClient,
  type DriveFileMetadata,
} from '@/src/services/googleDriveService';
import { attemptThreeWayFieldMerge, type VaultSession } from '@/src/services/vaultService';
import {
  isTargetGoogleAccount,
  TARGET_GOOGLE_ACCOUNT_EMAIL,
} from '@/src/services/googleAuthService';
import type {
  AccountSwitchMigrationResult,
  AccountSwitchSummary,
  AccountType,
  BankAccountFormValues,
  BankAccountRecord,
  ChangeMasterPasswordResult,
  ConflictItem,
  DecryptedBankView,
  DriveConnectionMetadata,
  EditableFieldKey,
  EncryptedBankEnvelope,
  LegacyMigrationJournalEntry,
  LegacyMigrationResult,
  LegacyPlaintextFile,
  PasswordRotationState,
  SyncMetadataRecord,
  TombstoneEntry,
  VaultConfigFile,
} from '@/src/types/vault';

export class PasswordRotationInterruptedError extends Error {
  rotationState: PasswordRotationState;
  constructor(message: string, rotationState: PasswordRotationState) {
    super(message);
    this.name = 'PasswordRotationInterruptedError';
    this.rotationState = rotationState;
  }
}

export interface SaveOutcome {
  record: BankAccountRecord;
  sync: SyncMetadataRecord;
  cloudSynced: boolean;
  cloudError?: string;
  conflict?: ConflictItem;
}

export interface SyncRunResult {
  syncedCount: number;
  uploadedCount: number;
  downloadedCount: number;
  deletedCount: number;
  conflicts: ConflictItem[];
  legacyPlaintextFiles: LegacyPlaintextFile[];
  adoptedRemoteConfig?: boolean;
  lastSyncedAt: string | null;
  errors: string[];
}

function assertEncryptedBankEnvelope(
  raw: unknown,
  expectedRecordId?: string
): EncryptedBankEnvelope {
  const parsed = encryptedEnvelopeSchema.parse(raw);
  if (parsed.recordId === VERIFIER_RECORD_ID) {
    throw new Error('Reserved verifier domain cannot be stored as a bank record envelope.');
  }
  if (expectedRecordId && parsed.recordId !== expectedRecordId) {
    throw new Error(
      `Envelope recordId mismatch: expected ${expectedRecordId}, found ${parsed.recordId}.`
    );
  }
  return parsed;
}

function isLegacyPlaintextBankRecord(raw: unknown): raw is Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  if ('ciphertext' in obj && 'encryption' in obj) {
    return false;
  }
  return (
    'bankName' in obj ||
    'accountNumber' in obj ||
    'ifscCode' in obj ||
    'userId' in obj ||
    'customerId' in obj
  );
}

function normalizeLegacyRecord(raw: Record<string, unknown>): BankAccountRecord {
  const now = new Date().toISOString();
  const rawRecordId = typeof raw.recordId === 'string' ? raw.recordId.trim() : '';
  const recordId = /^[A-Za-z0-9_-]{4,128}$/.test(rawRecordId)
    ? rawRecordId
    : generateOpaqueRecordId();

  const rawType = typeof raw.accountType === 'string' ? raw.accountType.trim() : '';
  const accountType: AccountType = (ACCOUNT_TYPES as readonly string[]).includes(rawType)
    ? (rawType as AccountType)
    : 'Other';

  const rawUrl = typeof raw.bankUrl === 'string' && raw.bankUrl.trim()
    ? raw.bankUrl.trim()
    : 'https://bank.local';

  const rawIfsc = typeof raw.ifscCode === 'string' ? raw.ifscCode.trim().toUpperCase() : '';
  const ifscCode = /^[A-Z]{4}0[A-Z0-9]{6}$/.test(rawIfsc) ? rawIfsc : 'BANK0000000';

  const candidate: BankAccountRecord = {
    recordId,
    bankName: String(raw.bankName ?? 'Migrated Bank Account').trim() || 'Migrated Bank Account',
    bankUrl: rawUrl,
    bankLogo: typeof raw.bankLogo === 'string' ? raw.bankLogo.trim() : '',
    accountNumber: String(raw.accountNumber ?? '0000').trim() || '0000',
    accountType,
    customerId: String(raw.customerId ?? '00').trim() || '00',
    ifscCode,
    userId: String(raw.userId ?? 'migrated_user').trim() || 'migrated_user',
    loginPassword: String(raw.loginPassword ?? 'migrated'),
    transactionPassword: String(raw.transactionPassword ?? 'migrated'),
    cardNumber: typeof raw.cardNumber === 'string' ? raw.cardNumber.replace(/[\s-]+/g, '').trim() : '',
    cardCvv: typeof raw.cardCvv === 'string' ? raw.cardCvv.trim() : '',
    cardPin: typeof raw.cardPin === 'string' ? raw.cardPin.trim() : '',
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt.length >= 10 ? raw.createdAt : now,
    updatedAt: now,
    version: typeof raw.version === 'number' && raw.version >= 1 ? Math.floor(raw.version) + 1 : 1,
  };

  return decryptedBankRecordSchema.parse(candidate);
}

function mergeTombstones(
  a: TombstoneEntry[] = [],
  b: TombstoneEntry[] = []
): TombstoneEntry[] {
  const map = new Map<string, TombstoneEntry>();
  for (const item of [...a, ...b]) {
    const existing = map.get(item.recordId);
    if (!existing || item.deletedAt > existing.deletedAt) {
      map.set(item.recordId, item);
    }
  }
  return Array.from(map.values());
}

export class BankService {
  private store: VaultStore;
  private session: VaultSession;
  private getDriveClient: () => DriveApiClient | null;
  private isOnline: () => boolean;

  constructor(options: {
    store: VaultStore;
    session: VaultSession;
    getDriveClient: () => DriveApiClient | null;
    isOnline?: () => boolean;
  }) {
    this.store = options.store;
    this.session = options.session;
    this.getDriveClient = options.getDriveClient;
    this.isOnline =
      options.isOnline ??
      (() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  }

  async getAccountCount(): Promise<number> {
    const envelopes = await this.store.getAllEnvelopes();
    const syncMetas = await this.store.getAllSyncMeta();
    const deletedSet = new Set(
      syncMetas.filter((m) => m.deleted).map((m) => m.recordId)
    );
    return envelopes.filter((e) => !deletedSet.has(e.recordId)).length;
  }

  async listDecryptedAccounts(): Promise<DecryptedBankView[]> {
    this.session.requirePassword();
    const envelopes = await this.store.getAllEnvelopes();
    const syncMetas = await this.store.getAllSyncMeta();
    const metaMap = new Map(syncMetas.map((m) => [m.recordId, m]));

    const results: DecryptedBankView[] = [];
    for (const envelope of envelopes) {
      const meta = metaMap.get(envelope.recordId);
      if (meta?.deleted) continue;

      const record = await this.session.decryptRecord(envelope);
      results.push({
        record,
        sync: meta ?? {
          recordId: envelope.recordId,
          driveFileId: null,
          fileName: `bank_${envelope.recordId}.json`,
          driveModifiedTime: null,
          driveEtagOrMd5: null,
          lastSyncedHash: null,
          syncStatus: 'pending_upload',
          updatedAt: envelope.updatedAt,
          deleted: false,
        },
      });
    }

    return results.sort((a, b) =>
      b.record.updatedAt.localeCompare(a.record.updatedAt)
    );
  }

  async createBankAccount(values: BankAccountFormValues): Promise<SaveOutcome> {
    this.session.requirePassword();
    const parsed = bankAccountFormSchema.parse(values);
    const recordId = generateOpaqueRecordId();
    const now = new Date().toISOString();

    const record: BankAccountRecord = {
      ...parsed,
      recordId,
      createdAt: now,
      updatedAt: now,
      version: 1,
      fieldTimestamps: {
        bankName: now,
        bankUrl: now,
        bankLogo: now,
        accountNumber: now,
        accountType: now,
        customerId: now,
        ifscCode: now,
        userId: now,
        loginPassword: now,
        transactionPassword: now,
        cardNumber: now,
        cardCvv: now,
        cardPin: now,
      },
    };

    const envelope = await this.session.encryptRecord(record);
    await this.store.putEnvelope(envelope);

    let syncMeta: SyncMetadataRecord = {
      recordId,
      driveFileId: null,
      fileName: `bank_${recordId}.json`,
      driveModifiedTime: null,
      driveEtagOrMd5: null,
      lastSyncedHash: null,
      syncStatus: 'pending_upload',
      updatedAt: now,
      deleted: false,
    };
    await this.store.putSyncMeta(syncMeta);

    const drive = this.getDriveClient();
    const driveConn = await this.store.getDriveConnection();

    if (drive && driveConn.folderId && this.isOnline()) {
      try {
        const uploaded = await this.uploadNewOrExistingRecord(
          drive,
          driveConn.folderId,
          envelope,
          syncMeta
        );
        syncMeta = uploaded;
        await this.store.saveDriveConnection({
          ...driveConn,
          lastSyncedAt: new Date().toISOString(),
        });
        return { record, sync: syncMeta, cloudSynced: true };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Drive upload failed';
        syncMeta = { ...syncMeta, lastError: message };
        await this.store.putSyncMeta(syncMeta);
        return { record, sync: syncMeta, cloudSynced: false, cloudError: message };
      }
    }

    return { record, sync: syncMeta, cloudSynced: false };
  }

  async updateBankField<K extends EditableFieldKey>(
    recordId: string,
    field: K,
    newValue: BankAccountFormValues[K]
  ): Promise<SaveOutcome> {
    this.session.requirePassword();
    const validator = fieldSchemas[field];
    const validatedValue = validator.parse(newValue) as BankAccountFormValues[K];

    const existingEnvelope = await this.store.getEnvelope(recordId);
    if (!existingEnvelope) {
      throw new Error('Bank account record not found');
    }
    const existingRecord = await this.session.decryptRecord(existingEnvelope);
    const now = new Date().toISOString();

    const updatedRecord: BankAccountRecord = {
      ...existingRecord,
      [field]: validatedValue,
      updatedAt: now,
      version: existingRecord.version + 1,
      fieldTimestamps: {
        ...(existingRecord.fieldTimestamps ?? {}),
        [field]: now,
      },
    };

    return this.persistRecordUpdate(updatedRecord, existingEnvelope);
  }

  async updateBankAccount(
    recordId: string,
    values: BankAccountFormValues
  ): Promise<SaveOutcome> {
    this.session.requirePassword();
    const parsed = bankAccountFormSchema.parse(values);

    const existingEnvelope = await this.store.getEnvelope(recordId);
    if (!existingEnvelope) {
      throw new Error('Bank account record not found');
    }
    const existingRecord = await this.session.decryptRecord(existingEnvelope);
    const now = new Date().toISOString();

    const updatedTimestamps = { ...(existingRecord.fieldTimestamps ?? {}) };
    (Object.keys(parsed) as EditableFieldKey[]).forEach((key) => {
      if (parsed[key] !== existingRecord[key]) {
        updatedTimestamps[key] = now;
      }
    });

    const updatedRecord: BankAccountRecord = {
      ...existingRecord,
      ...parsed,
      updatedAt: now,
      version: existingRecord.version + 1,
      fieldTimestamps: updatedTimestamps,
    };

    return this.persistRecordUpdate(updatedRecord, existingEnvelope);
  }

  private async persistRecordUpdate(
    updatedRecord: BankAccountRecord,
    previousEnvelope: EncryptedBankEnvelope
  ): Promise<SaveOutcome> {
    const newEnvelope = assertEncryptedBankEnvelope(
      await this.session.encryptRecord(updatedRecord),
      updatedRecord.recordId
    );
    await this.store.putEnvelope(newEnvelope);

    const prevMeta = await this.store.getSyncMeta(updatedRecord.recordId);
    let syncMeta: SyncMetadataRecord = {
      recordId: updatedRecord.recordId,
      driveFileId: prevMeta?.driveFileId ?? null,
      fileName: prevMeta?.fileName ?? `bank_${updatedRecord.recordId}.json`,
      driveModifiedTime: prevMeta?.driveModifiedTime ?? null,
      driveEtagOrMd5: prevMeta?.driveEtagOrMd5 ?? null,
      lastSyncedHash: prevMeta?.lastSyncedHash ?? null,
      syncStatus: prevMeta?.driveFileId ? 'pending_update' : 'pending_upload',
      baseEnvelopeJson:
        prevMeta?.baseEnvelopeJson ??
        (prevMeta?.syncStatus === 'synced' ? JSON.stringify(previousEnvelope) : undefined),
      updatedAt: updatedRecord.updatedAt,
      deleted: false,
    };
    await this.store.putSyncMeta(syncMeta);

    const drive = this.getDriveClient();
    const driveConn = await this.store.getDriveConnection();

    if (drive && driveConn.folderId && this.isOnline()) {
      try {
        if (syncMeta.driveFileId) {
          const updatedFile = await drive.updateJsonFile(
            syncMeta.driveFileId,
            newEnvelope,
            syncMeta.driveModifiedTime
          );
          const hash = await sha256Hex(JSON.stringify(newEnvelope));
          syncMeta = {
            ...syncMeta,
            driveModifiedTime: updatedFile.modifiedTime ?? new Date().toISOString(),
            driveEtagOrMd5: updatedFile.md5Checksum ?? null,
            lastSyncedHash: hash,
            baseEnvelopeJson: JSON.stringify(newEnvelope),
            syncStatus: 'synced',
            lastError: undefined,
            updatedAt: newEnvelope.updatedAt,
          };
          await this.store.putSyncMeta(syncMeta);
          await this.store.saveDriveConnection({
            ...driveConn,
            lastSyncedAt: new Date().toISOString(),
          });
          return { record: updatedRecord, sync: syncMeta, cloudSynced: true };
        } else {
          syncMeta = await this.uploadNewOrExistingRecord(
            drive,
            driveConn.folderId,
            newEnvelope,
            syncMeta
          );
          await this.store.saveDriveConnection({
            ...driveConn,
            lastSyncedAt: new Date().toISOString(),
          });
          return { record: updatedRecord, sync: syncMeta, cloudSynced: true };
        }
      } catch (err) {
        if (err instanceof DriveConflictError && syncMeta.driveFileId) {
          const remoteRaw = await drive.downloadJsonFile(syncMeta.driveFileId);
          const remoteEnvelope = assertEncryptedBankEnvelope(remoteRaw, updatedRecord.recordId);
          const conflict = await this.buildConflictItem(
            updatedRecord.recordId,
            syncMeta.fileName,
            syncMeta.driveFileId,
            newEnvelope,
            remoteEnvelope,
            syncMeta.baseEnvelopeJson
          );
          syncMeta = {
            ...syncMeta,
            syncStatus: 'conflict',
            lastError: 'Remote version changed on Google Drive',
          };
          await this.store.putSyncMeta(syncMeta);
          return {
            record: updatedRecord,
            sync: syncMeta,
            cloudSynced: false,
            cloudError: 'Conflict detected with newer Google Drive file',
            conflict,
          };
        }

        const message = err instanceof Error ? err.message : 'Drive update failed';
        syncMeta = { ...syncMeta, lastError: message };
        await this.store.putSyncMeta(syncMeta);
        return {
          record: updatedRecord,
          sync: syncMeta,
          cloudSynced: false,
          cloudError: message,
        };
      }
    }

    return { record: updatedRecord, sync: syncMeta, cloudSynced: false };
  }

  async deleteBankAccount(recordId: string): Promise<{ cloudDeleted: boolean; error?: string }> {
    this.session.requirePassword();
    const existingEnvelope = await this.store.getEnvelope(recordId);
    const existingMeta = await this.store.getSyncMeta(recordId);
    const now = new Date().toISOString();

    if (existingEnvelope) {
      await this.store.addBackup({
        id: `bkp_del_${Date.now()}_${recordId}`,
        recordId,
        source: 'local',
        envelope: existingEnvelope,
        capturedAt: now,
        reason: 'Recoverable snapshot created before account deletion',
      });
    }

    // Record tombstone in local vault config
    const config = await this.store.getVaultConfig();
    if (config) {
      const updatedConfig: VaultConfigFile = {
        ...config,
        tombstones: mergeTombstones(config.tombstones, [{ recordId, deletedAt: now }]),
        updatedAt: now,
      };
      await this.store.saveVaultConfig(updatedConfig);
    }

    await this.store.deleteEnvelope(recordId);

    const drive = this.getDriveClient();
    const driveConn = await this.store.getDriveConnection();

    if (drive && driveConn.folderId && this.isOnline()) {
      try {
        if (existingMeta?.driveFileId) {
          await drive.deleteFile(existingMeta.driveFileId);
        }
        await this.syncVaultConfigToDrive(drive, driveConn.folderId, driveConn.configFileId);
        await this.store.deleteSyncMeta(recordId);
        await this.store.saveDriveConnection({
          ...driveConn,
          lastSyncedAt: new Date().toISOString(),
        });
        return { cloudDeleted: true };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to delete from Drive';
        await this.store.putSyncMeta({
          recordId,
          driveFileId: existingMeta?.driveFileId ?? null,
          fileName: existingMeta?.fileName ?? `bank_${recordId}.json`,
          driveModifiedTime: existingMeta?.driveModifiedTime ?? null,
          driveEtagOrMd5: existingMeta?.driveEtagOrMd5 ?? null,
          lastSyncedHash: existingMeta?.lastSyncedHash ?? null,
          syncStatus: 'pending_delete',
          lastError: message,
          updatedAt: now,
          deleted: true,
        });
        return { cloudDeleted: false, error: message };
      }
    }

    // Offline or Drive not connected: keep tombstone & pending_delete metadata if file exists remotely
    if (existingMeta?.driveFileId) {
      await this.store.putSyncMeta({
        ...existingMeta,
        syncStatus: 'pending_delete',
        deleted: true,
        updatedAt: now,
      });
    } else {
      await this.store.deleteSyncMeta(recordId);
    }
    return { cloudDeleted: false };
  }

  private async uploadNewOrExistingRecord(
    drive: DriveApiClient,
    folderId: string,
    envelope: EncryptedBankEnvelope,
    meta: SyncMetadataRecord
  ): Promise<SyncMetadataRecord> {
    const validatedEnvelope = assertEncryptedBankEnvelope(envelope, meta.recordId);
    // Idempotency: check if file already exists on Drive before creating a new one
    const files = await drive.listFolderFiles(folderId);
    const existingRemote = files.find((f) => f.name === meta.fileName);

    let resultFile: DriveFileMetadata;
    if (existingRemote) {
      resultFile = await drive.updateJsonFile(existingRemote.id, validatedEnvelope);
    } else {
      resultFile = await drive.createJsonFile(folderId, meta.fileName, validatedEnvelope);
    }

    const hash = await sha256Hex(JSON.stringify(validatedEnvelope));
    const updatedMeta: SyncMetadataRecord = {
      ...meta,
      driveFileId: resultFile.id,
      driveModifiedTime: resultFile.modifiedTime ?? new Date().toISOString(),
      driveEtagOrMd5: resultFile.md5Checksum ?? null,
      lastSyncedHash: hash,
      baseEnvelopeJson: JSON.stringify(validatedEnvelope),
      syncStatus: 'synced',
      lastError: undefined,
      updatedAt: validatedEnvelope.updatedAt,
      deleted: false,
    };
    await this.store.putSyncMeta(updatedMeta);
    return updatedMeta;
  }

  private async syncVaultConfigToDrive(
    drive: DriveApiClient,
    folderId: string,
    knownConfigFileId: string | null
  ): Promise<string | null> {
    const rawConfig = await this.store.getVaultConfig();
    if (!rawConfig) return knownConfigFileId;
    const localConfig = vaultConfigSchema.parse(rawConfig);

    if (knownConfigFileId) {
      try {
        await drive.updateJsonFile(knownConfigFileId, localConfig);
        return knownConfigFileId;
      } catch (err) {
        if (!(err instanceof DriveApiError && err.status === 404)) {
          throw err;
        }
      }
    }

    const files = await drive.listFolderFiles(folderId);
    const existing = files.find((f) => f.name === 'vault-config.json');
    if (existing) {
      await drive.updateJsonFile(existing.id, localConfig);
      return existing.id;
    }

    const created = await drive.createJsonFile(folderId, 'vault-config.json', localConfig);
    return created.id;
  }

  private async buildConflictItem(
    recordId: string,
    fileName: string,
    driveFileId: string,
    localEnvelope: EncryptedBankEnvelope,
    remoteEnvelope: EncryptedBankEnvelope,
    baseEnvelopeJson?: string
  ): Promise<ConflictItem> {
    await this.store.addBackup({
      id: `bkp_conflict_local_${Date.now()}_${recordId}`,
      recordId,
      source: 'local',
      envelope: localEnvelope,
      capturedAt: new Date().toISOString(),
      reason: 'Local copy preserved on conflict detection',
    });
    await this.store.addBackup({
      id: `bkp_conflict_remote_${Date.now()}_${recordId}`,
      recordId,
      source: 'remote',
      envelope: remoteEnvelope,
      capturedAt: new Date().toISOString(),
      reason: 'Remote copy preserved on conflict detection',
    });

    const localRecord = (await this.session.tryDecryptWithSession(localEnvelope)) ?? undefined;
    const remoteRecord = (await this.session.tryDecryptWithSession(remoteEnvelope)) ?? undefined;

    let baseRecord: BankAccountRecord | null = null;
    if (baseEnvelopeJson) {
      try {
        const parsedBase = encryptedEnvelopeSchema.parse(JSON.parse(baseEnvelopeJson));
        baseRecord = await this.session.tryDecryptWithSession(parsedBase);
      } catch {
        baseRecord = null;
      }
    }

    let canAutoMerge = false;
    let mergedRecord: BankAccountRecord | undefined;
    if (localRecord && remoteRecord) {
      const mergeAttempt = attemptThreeWayFieldMerge(baseRecord, localRecord, remoteRecord);
      canAutoMerge = mergeAttempt.canAutoMerge;
      mergedRecord = mergeAttempt.merged ?? undefined;
    }

    return {
      recordId,
      fileName,
      driveFileId,
      localEnvelope,
      remoteEnvelope,
      localRecord,
      remoteRecord,
      mergedRecord,
      canAutoMerge,
      detectedAt: new Date().toISOString(),
    };
  }

  async resolveConflict(
    conflict: ConflictItem,
    choice: 'keep_local' | 'keep_remote' | 'use_merged'
  ): Promise<void> {
    const drive = this.getDriveClient();
    const driveConn = await this.store.getDriveConnection();

    let chosenEnvelope: EncryptedBankEnvelope;
    if (choice === 'keep_remote') {
      chosenEnvelope = conflict.remoteEnvelope;
    } else if (choice === 'use_merged' && conflict.mergedRecord) {
      chosenEnvelope = await this.session.encryptRecord(conflict.mergedRecord);
    } else {
      chosenEnvelope = conflict.localEnvelope;
    }

    await this.store.putEnvelope(chosenEnvelope);

    if (choice === 'keep_remote') {
      const remoteMeta = drive
        ? await drive.getFileMetadata(conflict.driveFileId)
        : null;
      const hash = await sha256Hex(JSON.stringify(chosenEnvelope));
      await this.store.putSyncMeta({
        recordId: conflict.recordId,
        driveFileId: conflict.driveFileId,
        fileName: conflict.fileName,
        driveModifiedTime: remoteMeta?.modifiedTime ?? chosenEnvelope.updatedAt,
        driveEtagOrMd5: remoteMeta?.md5Checksum ?? null,
        lastSyncedHash: hash,
        baseEnvelopeJson: JSON.stringify(chosenEnvelope),
        syncStatus: 'synced',
        updatedAt: chosenEnvelope.updatedAt,
        deleted: false,
      });
      return;
    }

    if (drive && driveConn.folderId && this.isOnline()) {
      const updated = await drive.updateJsonFile(conflict.driveFileId, chosenEnvelope);
      const hash = await sha256Hex(JSON.stringify(chosenEnvelope));
      await this.store.putSyncMeta({
        recordId: conflict.recordId,
        driveFileId: conflict.driveFileId,
        fileName: conflict.fileName,
        driveModifiedTime: updated.modifiedTime ?? new Date().toISOString(),
        driveEtagOrMd5: updated.md5Checksum ?? null,
        lastSyncedHash: hash,
        baseEnvelopeJson: JSON.stringify(chosenEnvelope),
        syncStatus: 'synced',
        updatedAt: chosenEnvelope.updatedAt,
        deleted: false,
      });
      await this.store.saveDriveConnection({
        ...driveConn,
        lastSyncedAt: new Date().toISOString(),
      });
    } else {
      await this.store.putSyncMeta({
        recordId: conflict.recordId,
        driveFileId: conflict.driveFileId,
        fileName: conflict.fileName,
        driveModifiedTime: null,
        driveEtagOrMd5: null,
        lastSyncedHash: null,
        syncStatus: 'pending_update',
        updatedAt: chosenEnvelope.updatedAt,
        deleted: false,
      });
    }
  }

  async resolveBankFolder(
    drive: DriveApiClient,
    knownFolderId: string | null,
    accountCheck?: {
      previousOwnerEmail?: string | null;
      signedInEmail?: string | null;
      previousOwnerUid?: string | null;
      signedInUid?: string | null;
    }
  ): Promise<string> {
    const prevOwner = accountCheck?.previousOwnerEmail?.trim().toLowerCase() || null;
    const signedEmail = accountCheck?.signedInEmail?.trim().toLowerCase() || null;
    const prevUid = accountCheck?.previousOwnerUid?.trim() || null;
    const signedUid = accountCheck?.signedInUid?.trim() || null;

    const uidMatch = !prevUid || !signedUid || prevUid === signedUid;
    const isSameAccount =
      !accountCheck ||
      (Boolean(prevOwner) && Boolean(signedEmail) && prevOwner === signedEmail && uidMatch);

    if (knownFolderId && isSameAccount) {
      try {
        const meta = await drive.getFileMetadata(knownFolderId);
        if (
          !meta.trashed &&
          (!meta.mimeType || meta.mimeType === 'application/vnd.google-apps.folder')
        ) {
          return meta.id;
        }
      } catch {
        // Stored folderId no longer accessible; fall back to searching by exact name 'Bank'
      }
    }
    return drive.findOrCreateBankFolder('Bank');
  }

  async syncWithDrive(): Promise<SyncRunResult> {
    const drive = this.getDriveClient();
    if (!drive) {
      throw new Error('Google Drive is not connected');
    }
    if (!this.isOnline()) {
      throw new Error('Cannot synchronize while offline');
    }

    const conn = await this.store.getDriveConnection();
    const folderId = await this.resolveBankFolder(drive, conn.folderId);
    const remoteFiles = await drive.listFolderFiles(folderId);

    const result: SyncRunResult = {
      syncedCount: 0,
      uploadedCount: 0,
      downloadedCount: 0,
      deletedCount: 0,
      conflicts: [],
      legacyPlaintextFiles: [],
      lastSyncedAt: null,
      errors: [],
    };

    // 1. Synchronize vault-config.json and merge tombstones
    const remoteConfigMeta = remoteFiles.find((f) => f.name === 'vault-config.json');
    let localConfig = await this.store.getVaultConfig();
    let configFileId = remoteConfigMeta?.id ?? conn.configFileId;

    if (remoteConfigMeta) {
      try {
        const remoteConfigRaw = await drive.downloadJsonFile(remoteConfigMeta.id);
        const remoteConfig = vaultConfigSchema.parse(remoteConfigRaw);
        if (!localConfig) {
          localConfig = remoteConfig;
          await this.store.saveVaultConfig(localConfig);
        } else {
          const existingLocalEnvelopes = await this.store.getAllEnvelopes();
          const mergedTombstones = mergeTombstones(
            localConfig.tombstones,
            remoteConfig.tombstones
          );
          if (
            localConfig.vaultId !== remoteConfig.vaultId &&
            existingLocalEnvelopes.length === 0
          ) {
            // Preserve the existing Google Drive vault-config.json on fresh browsers
            localConfig = {
              ...remoteConfig,
              tombstones: mergedTombstones,
            };
            await this.store.saveVaultConfig(localConfig);
            result.adoptedRemoteConfig = true;
          } else if (mergedTombstones.length !== localConfig.tombstones.length) {
            localConfig = {
              ...localConfig,
              tombstones: mergedTombstones,
              updatedAt: new Date().toISOString(),
            };
            await this.store.saveVaultConfig(localConfig);
          }
          if (mergedTombstones.length !== remoteConfig.tombstones.length) {
            await drive.updateJsonFile(remoteConfigMeta.id, localConfig);
          }
        }
      } catch (err) {
        result.errors.push(
          `Failed to validate remote vault-config.json: ${err instanceof Error ? err.message : 'unknown error'}`
        );
      }
    } else if (localConfig) {
      const created = await drive.createJsonFile(
        folderId,
        'vault-config.json',
        localConfig
      );
      configFileId = created.id;
    }

    const tombstoneMap = new Map(
      (localConfig?.tombstones ?? []).map((t) => [t.recordId, t])
    );

    // 2. Index remote bank_*.json files and check any other JSON files for legacy plaintext records
    const remoteBankFiles = new Map<string, DriveFileMetadata>();
    const otherJsonFiles: DriveFileMetadata[] = [];
    for (const file of remoteFiles) {
      if (file.name === 'vault-config.json') continue;
      if (file.mimeType === 'application/vnd.google-apps.folder') continue;
      const match = /^bank_([A-Za-z0-9_-]+)\.json$/.exec(file.name);
      if (match) {
        remoteBankFiles.set(match[1], file);
      } else if (file.name.endsWith('.json')) {
        otherJsonFiles.push(file);
      }
    }

    for (const legacyCandidate of otherJsonFiles) {
      try {
        const raw = await drive.downloadJsonFile(legacyCandidate.id);
        if (isLegacyPlaintextBankRecord(raw)) {
          result.legacyPlaintextFiles.push({
            driveFileId: legacyCandidate.id,
            fileName: legacyCandidate.name,
            modifiedTime: legacyCandidate.modifiedTime,
            rawRecord: raw,
          });
        }
      } catch {
        // Ignore unreadable non-vault JSON files without modifying them
      }
    }

    // 3. Apply remote tombstones locally & process pending local deletions
    const allLocalMeta = await this.store.getAllSyncMeta();
    const localMetaMap = new Map(allLocalMeta.map((m) => [m.recordId, m]));

    for (const [recordId, tombstone] of tombstoneMap.entries()) {
      const remoteFile = remoteBankFiles.get(recordId);
      const localEnv = await this.store.getEnvelope(recordId);
      if (localEnv && localEnv.updatedAt <= tombstone.deletedAt) {
        await this.store.deleteEnvelope(recordId);
        await this.store.deleteSyncMeta(recordId);
      }
      if (remoteFile) {
        await drive.deleteFile(remoteFile.id);
        remoteBankFiles.delete(recordId);
        result.deletedCount += 1;
      }
    }

    for (const meta of allLocalMeta) {
      if (meta.deleted || meta.syncStatus === 'pending_delete') {
        const remoteFile = remoteBankFiles.get(meta.recordId);
        if (meta.driveFileId) {
          await drive.deleteFile(meta.driveFileId);
        } else if (remoteFile) {
          await drive.deleteFile(remoteFile.id);
        }
        remoteBankFiles.delete(meta.recordId);
        await this.store.deleteEnvelope(meta.recordId);
        await this.store.deleteSyncMeta(meta.recordId);
        result.deletedCount += 1;
      }
    }

    // 4. Download / compare remote bank files
    for (const [recordId, remoteFile] of remoteBankFiles.entries()) {
      const localEnvelope = await this.store.getEnvelope(recordId);
      const localMeta = localMetaMap.get(recordId);

      if (!localEnvelope) {
        try {
          const raw = await drive.downloadJsonFile(remoteFile.id);
          const parsedEnvelope = encryptedEnvelopeSchema.safeParse(raw);
          if (!parsedEnvelope.success) {
            if (isLegacyPlaintextBankRecord(raw)) {
              result.legacyPlaintextFiles.push({
                driveFileId: remoteFile.id,
                fileName: remoteFile.name,
                modifiedTime: remoteFile.modifiedTime,
                rawRecord: raw,
              });
              continue;
            }
            throw new Error(
              parsedEnvelope.error.issues[0]?.message ?? 'invalid encrypted envelope format'
            );
          }
          const remoteEnvelope = assertEncryptedBankEnvelope(parsedEnvelope.data, recordId);
          const hash = await sha256Hex(JSON.stringify(remoteEnvelope));
          await this.store.putEnvelope(remoteEnvelope);
          await this.store.putSyncMeta({
            recordId,
            driveFileId: remoteFile.id,
            fileName: remoteFile.name,
            driveModifiedTime: remoteFile.modifiedTime ?? null,
            driveEtagOrMd5: remoteFile.md5Checksum ?? null,
            lastSyncedHash: hash,
            baseEnvelopeJson: JSON.stringify(remoteEnvelope),
            syncStatus: 'synced',
            updatedAt: remoteEnvelope.updatedAt,
            deleted: false,
          });
          result.downloadedCount += 1;
          result.syncedCount += 1;
        } catch (err) {
          result.errors.push(
            `Skipped invalid remote file ${remoteFile.name}: ${err instanceof Error ? err.message : 'invalid format'}`
          );
        }
        continue;
      }

      const remoteChanged =
        !localMeta?.driveModifiedTime ||
        localMeta.driveModifiedTime !== remoteFile.modifiedTime ||
        (localMeta.driveEtagOrMd5 &&
          remoteFile.md5Checksum &&
          localMeta.driveEtagOrMd5 !== remoteFile.md5Checksum);

      const localDirty =
        localMeta?.syncStatus === 'pending_upload' ||
        localMeta?.syncStatus === 'pending_update' ||
        localMeta?.syncStatus === 'conflict';

      if (remoteChanged && !localDirty) {
        try {
          const raw = await drive.downloadJsonFile(remoteFile.id);
          const remoteEnvelope = assertEncryptedBankEnvelope(raw, recordId);
          const hash = await sha256Hex(JSON.stringify(remoteEnvelope));
          await this.store.putEnvelope(remoteEnvelope);
          await this.store.putSyncMeta({
            recordId,
            driveFileId: remoteFile.id,
            fileName: remoteFile.name,
            driveModifiedTime: remoteFile.modifiedTime ?? null,
            driveEtagOrMd5: remoteFile.md5Checksum ?? null,
            lastSyncedHash: hash,
            baseEnvelopeJson: JSON.stringify(remoteEnvelope),
            syncStatus: 'synced',
            updatedAt: remoteEnvelope.updatedAt,
            deleted: false,
          });
          result.downloadedCount += 1;
          result.syncedCount += 1;
        } catch (err) {
          result.errors.push(
            `Failed to update from ${remoteFile.name}: ${err instanceof Error ? err.message : 'invalid format'}`
          );
        }
      } else if (remoteChanged && localDirty) {
        try {
          const raw = await drive.downloadJsonFile(remoteFile.id);
          const remoteEnvelope = assertEncryptedBankEnvelope(raw, recordId);
          const remoteHash = await sha256Hex(JSON.stringify(remoteEnvelope));
          const localHash = await sha256Hex(JSON.stringify(localEnvelope));

          if (remoteHash === localHash) {
            await this.store.putSyncMeta({
              recordId,
              driveFileId: remoteFile.id,
              fileName: remoteFile.name,
              driveModifiedTime: remoteFile.modifiedTime ?? null,
              driveEtagOrMd5: remoteFile.md5Checksum ?? null,
              lastSyncedHash: remoteHash,
              baseEnvelopeJson: JSON.stringify(remoteEnvelope),
              syncStatus: 'synced',
              updatedAt: remoteEnvelope.updatedAt,
              deleted: false,
            });
            result.syncedCount += 1;
          } else {
            const conflict = await this.buildConflictItem(
              recordId,
              remoteFile.name,
              remoteFile.id,
              localEnvelope,
              remoteEnvelope,
              localMeta?.baseEnvelopeJson
            );
            if (conflict.canAutoMerge && conflict.mergedRecord && this.session.isUnlocked) {
              const mergedEnvelope = await this.session.encryptRecord(conflict.mergedRecord);
              const updated = await drive.updateJsonFile(remoteFile.id, mergedEnvelope);
              const hash = await sha256Hex(JSON.stringify(mergedEnvelope));
              await this.store.putEnvelope(mergedEnvelope);
              await this.store.putSyncMeta({
                recordId,
                driveFileId: remoteFile.id,
                fileName: remoteFile.name,
                driveModifiedTime: updated.modifiedTime ?? new Date().toISOString(),
                driveEtagOrMd5: updated.md5Checksum ?? null,
                lastSyncedHash: hash,
                baseEnvelopeJson: JSON.stringify(mergedEnvelope),
                syncStatus: 'synced',
                updatedAt: mergedEnvelope.updatedAt,
                deleted: false,
              });
              result.uploadedCount += 1;
              result.syncedCount += 1;
            } else {
              await this.store.putSyncMeta({
                ...(localMeta ?? {
                  recordId,
                  driveFileId: remoteFile.id,
                  fileName: remoteFile.name,
                  driveModifiedTime: remoteFile.modifiedTime ?? null,
                  driveEtagOrMd5: remoteFile.md5Checksum ?? null,
                  lastSyncedHash: null,
                  updatedAt: localEnvelope.updatedAt,
                  deleted: false,
                }),
                driveFileId: remoteFile.id,
                syncStatus: 'conflict',
                lastError: 'Conflicting edits on local and Google Drive',
              });
              result.conflicts.push(conflict);
            }
          }
        } catch (err) {
          result.errors.push(
            `Conflict check failed for ${remoteFile.name}: ${err instanceof Error ? err.message : 'unknown error'}`
          );
        }
      } else if (!remoteChanged && localDirty) {
        // Safe to push local update to existing remote file
        const updated = await drive.updateJsonFile(remoteFile.id, localEnvelope);
        const hash = await sha256Hex(JSON.stringify(localEnvelope));
        await this.store.putSyncMeta({
          recordId,
          driveFileId: remoteFile.id,
          fileName: remoteFile.name,
          driveModifiedTime: updated.modifiedTime ?? new Date().toISOString(),
          driveEtagOrMd5: updated.md5Checksum ?? null,
          lastSyncedHash: hash,
          baseEnvelopeJson: JSON.stringify(localEnvelope),
          syncStatus: 'synced',
          updatedAt: localEnvelope.updatedAt,
          deleted: false,
        });
        result.uploadedCount += 1;
        result.syncedCount += 1;
      } else {
        result.syncedCount += 1;
      }
    }

    // 5. Upload local-only records that don't exist on Drive yet (or whose remote file went missing)
    const allEnvelopes = await this.store.getAllEnvelopes();
    for (const rawLocalEnvelope of allEnvelopes) {
      if (rawLocalEnvelope.recordId === VERIFIER_RECORD_ID) continue;
      if (remoteBankFiles.has(rawLocalEnvelope.recordId)) continue;
      if (tombstoneMap.has(rawLocalEnvelope.recordId)) continue;
      const meta = localMetaMap.get(rawLocalEnvelope.recordId);
      if (meta?.deleted) continue;

      const localEnvelope = assertEncryptedBankEnvelope(rawLocalEnvelope);
      // Re-upload safely with idempotent create so local data is never discarded
      const fileName = `bank_${localEnvelope.recordId}.json`;
      const created = await drive.createJsonFile(folderId, fileName, localEnvelope);
      const hash = await sha256Hex(JSON.stringify(localEnvelope));
      await this.store.putSyncMeta({
        recordId: localEnvelope.recordId,
        driveFileId: created.id,
        fileName,
        driveModifiedTime: created.modifiedTime ?? new Date().toISOString(),
        driveEtagOrMd5: created.md5Checksum ?? null,
        lastSyncedHash: hash,
        baseEnvelopeJson: JSON.stringify(localEnvelope),
        syncStatus: 'synced',
        updatedAt: localEnvelope.updatedAt,
        deleted: false,
      });
      result.uploadedCount += 1;
      result.syncedCount += 1;
    }

    const syncedAt =
      result.errors.length === 0 && result.conflicts.length === 0
        ? new Date().toISOString()
        : conn.lastSyncedAt;

    await this.store.saveDriveConnection({
      ...conn,
      folderId,
      configFileId: configFileId ?? null,
      lastSyncedAt: syncedAt,
    });

    result.lastSyncedAt = syncedAt;
    return result;
  }

  async exportEncryptedLegacyRecordsZip(
    candidates: LegacyPlaintextFile[]
  ): Promise<Blob> {
    this.session.requirePassword();
    if (candidates.length === 0) {
      throw new Error('No legacy unencrypted files selected for encrypted backup.');
    }

    const zip = new JSZip();
    const bankFolder = zip.folder('Bank');
    if (!bankFolder) {
      throw new Error('Failed to initialize encrypted backup archive');
    }

    const config = await this.store.getVaultConfig();
    if (config) {
      bankFolder.file('vault-config.json', JSON.stringify(vaultConfigSchema.parse(config), null, 2));
    }

    for (const candidate of candidates) {
      const record = normalizeLegacyRecord(candidate.rawRecord);
      const envelope = assertEncryptedBankEnvelope(
        await this.session.encryptRecord(record),
        record.recordId
      );
      bankFolder.file(
        `bank_${envelope.recordId}.json`,
        JSON.stringify(envelope, null, 2)
      );
    }

    return zip.generateAsync({ type: 'blob' });
  }

  async migrateLegacyPlaintextFiles(
    candidates: LegacyPlaintextFile[],
    options?: { deleteOriginals?: boolean }
  ): Promise<LegacyMigrationResult> {
    this.session.requirePassword();
    const drive = this.getDriveClient();
    if (!drive) {
      throw new Error('Google Drive is not connected');
    }
    if (!this.isOnline()) {
      throw new Error('Cannot migrate records while offline');
    }

    const deleteOriginals = options?.deleteOriginals ?? true;
    const conn = await this.store.getDriveConnection();
    const folderId = await this.resolveBankFolder(drive, conn.folderId);
    const existingRemoteFiles = await drive.listFolderFiles(folderId);
    const remoteByName = new Map(existingRemoteFiles.map((f) => [f.name, f]));

    let migratedCount = 0;
    const failed: Array<{ fileName: string; error: string }> = [];
    const journalEntries: LegacyMigrationJournalEntry[] = [];

    for (const candidate of candidates) {
      let targetRecordId = 'unknown';
      let targetFileName = candidate.fileName;
      let uploadedFileId: string | null = null;
      try {
        // Normalize legacy fields and encrypt locally
        const record = normalizeLegacyRecord(candidate.rawRecord);
        targetRecordId = record.recordId;
        targetFileName = `bank_${record.recordId}.json`;

        const envelope = assertEncryptedBankEnvelope(
          await this.session.encryptRecord(record),
          record.recordId
        );

        // Verify local decryption before modifying Drive
        const verifiedLocal = await this.session.decryptRecord(envelope);
        if (
          verifiedLocal.recordId !== record.recordId ||
          verifiedLocal.accountNumber !== record.accountNumber
        ) {
          throw new Error('Pre-upload decryption verification mismatch');
        }

        // Preserve encrypted backup snapshot locally before touching Drive
        await this.store.addBackup({
          id: `bkp_legacy_${Date.now()}_${record.recordId}`,
          recordId: record.recordId,
          source: 'remote',
          envelope,
          capturedAt: new Date().toISOString(),
          reason: `Encrypted backup prior to migrating legacy file ${candidate.fileName}`,
        });

        // Upload encrypted replacement idempotently
        const existingTarget = remoteByName.get(targetFileName);
        const uploadedFile =
          candidate.fileName === targetFileName
            ? await drive.updateJsonFile(candidate.driveFileId, envelope)
            : existingTarget
              ? await drive.updateJsonFile(existingTarget.id, envelope)
              : await drive.createJsonFile(folderId, targetFileName, envelope);
        uploadedFileId = uploadedFile.id;
        remoteByName.set(targetFileName, uploadedFile);

        // Re-download & confirm decryption from Drive before removing old plaintext
        const remoteRaw = await drive.downloadJsonFile(uploadedFile.id);
        const parsedRemote = assertEncryptedBankEnvelope(remoteRaw, record.recordId);
        const verifiedRemote = await this.session.decryptRecord(parsedRemote);
        if (verifiedRemote.recordId !== record.recordId) {
          throw new Error('Post-upload Drive verification failed');
        }

        const hash = await sha256Hex(JSON.stringify(parsedRemote));
        await this.store.putEnvelope(parsedRemote);
        await this.store.putSyncMeta({
          recordId: record.recordId,
          driveFileId: uploadedFile.id,
          fileName: targetFileName,
          driveModifiedTime: uploadedFile.modifiedTime ?? new Date().toISOString(),
          driveEtagOrMd5: uploadedFile.md5Checksum ?? null,
          lastSyncedHash: hash,
          baseEnvelopeJson: JSON.stringify(parsedRemote),
          syncStatus: 'synced',
          updatedAt: parsedRemote.updatedAt,
          deleted: false,
        });

        let entryStatus: LegacyMigrationJournalEntry['status'] = 'migrated';
        // Remove old plaintext file ONLY if separate target was created/verified AND deletion is authorized
        if (candidate.fileName !== targetFileName) {
          if (deleteOriginals) {
            await drive.deleteFile(candidate.driveFileId);
          } else {
            entryStatus = 'pending_cleanup';
          }
        }

        journalEntries.push({
          legacyDriveFileId: candidate.driveFileId,
          legacyFileName: candidate.fileName,
          targetRecordId,
          targetFileName,
          targetDriveFileId: uploadedFileId,
          status: entryStatus,
          updatedAt: new Date().toISOString(),
        });

        migratedCount += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Migration failed';
        journalEntries.push({
          legacyDriveFileId: candidate.driveFileId,
          legacyFileName: candidate.fileName,
          targetRecordId,
          targetFileName,
          targetDriveFileId: uploadedFileId,
          status: 'failed',
          error: message,
          updatedAt: new Date().toISOString(),
        });
        failed.push({
          fileName: candidate.fileName,
          error: message,
        });
      }
    }

    await this.store.saveLegacyMigrationJournal({
      updatedAt: new Date().toISOString(),
      entries: journalEntries,
    });

    return { migratedCount, failed };
  }

  private async upsertVaultConfigObjectToDrive(
    drive: DriveApiClient,
    folderId: string,
    knownConfigFileId: string | null,
    configToSave: VaultConfigFile
  ): Promise<DriveFileMetadata> {
    const validatedConfig = vaultConfigSchema.parse(configToSave);
    if (knownConfigFileId) {
      try {
        return await drive.updateJsonFile(knownConfigFileId, validatedConfig);
      } catch (err) {
        if (!(err instanceof DriveApiError && err.status === 404)) {
          throw err;
        }
      }
    }
    const files = await drive.listFolderFiles(folderId);
    const existing = files.find((f) => f.name === 'vault-config.json');
    if (existing) {
      return await drive.updateJsonFile(existing.id, validatedConfig);
    }
    return await drive.createJsonFile(folderId, 'vault-config.json', validatedConfig);
  }

  private async verifyPlaintextDecryptionUncached(
    config: VaultConfigFile,
    envelopes: EncryptedBankEnvelope[],
    expectedRecords: BankAccountRecord[],
    password: string
  ): Promise<void> {
    await this.session.verifyPassword(config, password);
    if (envelopes.length !== expectedRecords.length) {
      throw new Error('Encrypted record count mismatch during verification.');
    }
    const expectedMap = new Map(expectedRecords.map((r) => [r.recordId, r]));
    const verifyCache = createKeyCache();
    try {
      for (const env of envelopes) {
        const decrypted = decryptedBankRecordSchema.parse(
          await decryptEnvelope<BankAccountRecord>(env, password, verifyCache)
        );
        const expected = expectedMap.get(env.recordId);
        if (!expected) {
          throw new Error(`Unexpected record ${env.recordId} in staged migration.`);
        }
        if (
          decrypted.accountNumber !== expected.accountNumber ||
          decrypted.bankName !== expected.bankName ||
          decrypted.loginPassword !== expected.loginPassword ||
          decrypted.transactionPassword !== expected.transactionPassword ||
          (decrypted.cardNumber ?? '') !== (expected.cardNumber ?? '') ||
          (decrypted.cardCvv ?? '') !== (expected.cardCvv ?? '') ||
          (decrypted.cardPin ?? '') !== (expected.cardPin ?? '')
        ) {
          throw new Error(`Integrity verification failed for record ${env.recordId}.`);
        }
      }
    } finally {
      verifyCache.clear();
    }
  }

  private async executeDriveRotationUploads(
    drive: DriveApiClient,
    folderId: string,
    state: PasswordRotationState,
    verificationPassword: string,
    onProgress?: (stage: string) => void
  ): Promise<{
    configFileId: string;
    driveMetaMap: Map<string, DriveFileMetadata>;
  }> {
    const newEnvelopeMap = new Map(state.newEnvelopes.map((e) => [e.recordId, e]));
    const driveMetaMap = new Map<string, DriveFileMetadata>();
    const remoteFiles = await drive.listFolderFiles(folderId);
    const remoteByName = new Map(remoteFiles.map((f) => [f.name, f]));

    const pendingCopy = [...state.pendingRecordIds];
    for (let i = 0; i < pendingCopy.length; i += 1) {
      const recordId = pendingCopy[i];
      const envelope = newEnvelopeMap.get(recordId);
      if (!envelope) {
        throw new Error(`Missing staged envelope for record ${recordId}.`);
      }
      if (!this.isOnline()) {
        throw new Error('Network disconnected during Google Drive update.');
      }

      onProgress?.(
        `Updating encrypted Drive file ${state.completedRecordIds.length + 1} of ${state.newEnvelopes.length}…`
      );

      const fileName = `bank_${recordId}.json`;
      const targetDriveId =
        state.driveFileIds[recordId] ?? remoteByName.get(fileName)?.id ?? null;
      const validatedEnvelope = assertEncryptedBankEnvelope(envelope, recordId);

      let uploaded: DriveFileMetadata;
      if (targetDriveId) {
        try {
          uploaded = await drive.updateJsonFile(targetDriveId, validatedEnvelope);
        } catch (err) {
          if (err instanceof DriveApiError && err.status === 404) {
            uploaded = await drive.createJsonFile(folderId, fileName, validatedEnvelope);
          } else {
            throw err;
          }
        }
      } else {
        uploaded = await drive.createJsonFile(folderId, fileName, validatedEnvelope);
      }

      state.driveFileIds[recordId] = uploaded.id;
      driveMetaMap.set(recordId, uploaded);
      state.completedRecordIds = [...state.completedRecordIds, recordId];
      state.pendingRecordIds = state.pendingRecordIds.filter((id) => id !== recordId);
      await this.store.savePasswordRotationState(state);
    }

    onProgress?.('Updating Bank/vault-config.json on Google Drive…');
    if (!this.isOnline()) {
      throw new Error('Network disconnected before updating Bank/vault-config.json.');
    }

    const remoteConfigMeta = await this.upsertVaultConfigObjectToDrive(
      drive,
      folderId,
      state.oldConfigFileId,
      state.newConfig
    );
    state.oldConfigFileId = remoteConfigMeta.id;
    state.configUpdatedRemote = true;
    state.phase = 'verifying';
    await this.store.savePasswordRotationState(state);

    // Re-download and verify every file on Drive decrypts cleanly with the new password
    onProgress?.('Verifying remote Google Drive vault integrity…');
    const downloadedConfigRaw = await drive.downloadJsonFile(remoteConfigMeta.id);
    const downloadedConfig = vaultConfigSchema.parse(downloadedConfigRaw);
    await this.session.verifyPassword(downloadedConfig, verificationPassword);

    const verifyCache = createKeyCache();
    try {
      for (const env of state.newEnvelopes) {
        const fileId = state.driveFileIds[env.recordId];
        if (!fileId) {
          throw new Error(`Missing Drive file ID after update for ${env.recordId}.`);
        }
        const rawRemote = await drive.downloadJsonFile(fileId);
        const parsedRemote = encryptedEnvelopeSchema.parse(rawRemote);
        const decryptedRemote = decryptedBankRecordSchema.parse(
          await decryptEnvelope<BankAccountRecord>(parsedRemote, verificationPassword, verifyCache)
        );
        if (decryptedRemote.recordId !== env.recordId) {
          throw new Error(`Remote verification mismatch for ${env.recordId}.`);
        }
        if (!driveMetaMap.has(env.recordId)) {
          driveMetaMap.set(env.recordId, {
            id: fileId,
            name: `bank_${env.recordId}.json`,
            modifiedTime: parsedRemote.updatedAt,
          });
        }
      }
    } finally {
      verifyCache.clear();
    }

    return { configFileId: remoteConfigMeta.id, driveMetaMap };
  }

  async changeMasterPassword(params: {
    currentPassword: string;
    newPassword: string;
    confirmNewPassword: string;
    onProgress?: (stage: string) => void;
  }): Promise<ChangeMasterPasswordResult> {
    const { currentPassword, newPassword, confirmNewPassword, onProgress } = params;

    const existingRotation = await this.store.getPasswordRotationState();
    if (existingRotation) {
      throw new Error(
        'An interrupted master password migration requires recovery. Resume or roll back that migration first.'
      );
    }

    if (!currentPassword) {
      throw new Error('Current master password is required.');
    }
    const parsedNewPassword = masterPasswordSchema.safeParse(newPassword);
    if (!parsedNewPassword.success) {
      throw new Error(
        parsedNewPassword.error.issues[0]?.message ?? 'New master password is invalid.'
      );
    }
    if (newPassword !== confirmNewPassword) {
      throw new Error('New master password confirmation does not match.');
    }
    if (newPassword === currentPassword) {
      throw new Error('New master password must be different from your current master password.');
    }

    onProgress?.('Checking Google Drive synchronization status…');
    let driveConn = await this.store.getDriveConnection();
    const initialDriveClient = this.getDriveClient();
    const hasLinkedDriveFolder = Boolean(driveConn.folderId);

    if (hasLinkedDriveFolder) {
      if (!initialDriveClient) {
        throw new Error(
          'Google Drive must be connected before changing your master password so Bank/ files remain synchronized.'
        );
      }
      if (!this.isOnline()) {
        throw new Error(
          'Cannot change master password while offline because Google Drive Bank/ files must also be updated.'
        );
      }
    }

    if (initialDriveClient && this.isOnline()) {
      const preSync = await this.syncWithDrive();
      if (preSync.errors.length > 0) {
        throw new Error(`Google Drive sync failed before password change: ${preSync.errors[0]}`);
      }
      if (preSync.conflicts.length > 0) {
        throw new Error(
          'Resolve pending Google Drive sync conflicts before changing your master password.'
        );
      }
      if (preSync.legacyPlaintextFiles.length > 0) {
        throw new Error(
          'Migrate legacy unencrypted files in Bank/ before changing your master password.'
        );
      }
      driveConn = await this.store.getDriveConnection();
    }

    const oldConfig = await this.store.getVaultConfig();
    if (!oldConfig) {
      throw new Error('Vault has not been initialized yet.');
    }

    onProgress?.('Verifying current master password…');
    const verifierPayload = await this.session.verifyPassword(oldConfig, currentPassword);

    const drive = this.getDriveClient();
    const hasDriveTarget = Boolean(drive && driveConn.folderId && this.isOnline());
    let resolvedFolderId: string | null = null;
    let remoteConfigFileId: string | null = driveConn.configFileId;
    const remoteFileIdByName = new Map<string, string>();

    if (hasDriveTarget && drive && driveConn.folderId) {
      resolvedFolderId = await this.resolveBankFolder(drive, driveConn.folderId);
      const folderFiles = await drive.listFolderFiles(resolvedFolderId);
      for (const file of folderFiles) {
        remoteFileIdByName.set(file.name, file.id);
      }
      const remoteConfigId =
        remoteFileIdByName.get('vault-config.json') ?? driveConn.configFileId;
      if (remoteConfigId) {
        const remoteConfigRaw = await drive.downloadJsonFile(remoteConfigId);
        const remoteConfig = vaultConfigSchema.parse(remoteConfigRaw);
        await this.session.verifyPassword(remoteConfig, currentPassword);
        remoteConfigFileId = remoteConfigId;
      }
    }

    // Decrypt every active local record with current password (do not silently skip any)
    onProgress?.('Decrypting and verifying all vault records…');
    const allEnvelopes = await this.store.getAllEnvelopes();
    const allMetas = await this.store.getAllSyncMeta();
    const metaMap = new Map(allMetas.map((m) => [m.recordId, m]));
    const deletedIds = new Set(allMetas.filter((m) => m.deleted).map((m) => m.recordId));
    const tombstoneIds = new Set(oldConfig.tombstones.map((t) => t.recordId));

    const activeEnvelopes = allEnvelopes.filter(
      (env) => !deletedIds.has(env.recordId) && !tombstoneIds.has(env.recordId)
    );

    const decryptedRecords: BankAccountRecord[] = [];
    const oldKeyCache = createKeyCache();
    try {
      for (const envelope of activeEnvelopes) {
        const rawDecrypted = await decryptEnvelope<BankAccountRecord>(
          envelope,
          currentPassword,
          oldKeyCache
        );
        const validatedRecord = decryptedBankRecordSchema.parse({
          ...rawDecrypted,
          cardNumber: rawDecrypted.cardNumber ?? '',
          cardCvv: rawDecrypted.cardCvv ?? '',
          cardPin: rawDecrypted.cardPin ?? '',
        });
        decryptedRecords.push(validatedRecord);
      }
    } catch {
      throw new Error(
        'Unable to decrypt all vault records with the current password. Password change aborted without modifying any data.'
      );
    } finally {
      oldKeyCache.clear();
    }

    const preMigrationCount = decryptedRecords.length;
    const rotationId = `rot_${generateOpaqueRecordId().slice(4)}`;
    const now = new Date().toISOString();
    const iterations = this.session.getIterations();

    onProgress?.('Re-encrypting records with fresh keys and nonces…');
    const newEnvelopes: EncryptedBankEnvelope[] = [];
    const updatedRecordsForVerify: BankAccountRecord[] = [];
    let newConfig: VaultConfigFile;
    const newKeyCache = createKeyCache();

    try {
      for (const record of decryptedRecords) {
        const rotatedRecord: BankAccountRecord = {
          ...record,
          updatedAt: now,
          version: record.version + 1,
        };
        updatedRecordsForVerify.push(rotatedRecord);
        const reEncrypted = await encryptJsonPayload(
          rotatedRecord,
          newPassword,
          rotatedRecord.recordId,
          {
            iterations,
            updatedAt: now,
            keyCache: newKeyCache,
          }
        );
        newEnvelopes.push(reEncrypted);
      }

      const newVerifierEnvelope = await encryptJsonPayload(
        {
          verifier: 'SECURE_BANKING_VAULT_V1' as const,
          vaultId: oldConfig.vaultId,
          createdAt: verifierPayload.createdAt,
        },
        newPassword,
        'vault_verifier',
        {
          iterations,
          updatedAt: now,
          keyCache: newKeyCache,
        }
      );

      newConfig = {
        formatVersion: 1,
        schemaVersion: 2,
        vaultId: oldConfig.vaultId,
        verifierEnvelope: newVerifierEnvelope,
        tombstones: oldConfig.tombstones,
        updatedAt: now,
        migration: {
          status: 'completed',
          rotationId,
          migratedAt: now,
          recordCount: preMigrationCount,
        },
      };
    } finally {
      newKeyCache.clear();
    }

    onProgress?.('Verifying newly encrypted records before saving…');
    await this.verifyPlaintextDecryptionUncached(
      newConfig,
      newEnvelopes,
      updatedRecordsForVerify,
      newPassword
    );

    // Save pre-rotation recoverable encrypted backups locally
    for (const oldEnv of activeEnvelopes) {
      await this.store.addBackup({
        id: `bkp_pwrot_${rotationId}_${oldEnv.recordId}`,
        recordId: oldEnv.recordId,
        source: 'local',
        envelope: oldEnv,
        capturedAt: now,
        reason: `Encrypted backup prior to master password rotation (${rotationId})`,
      });
    }

    const driveFileIds: Record<string, string | null> = {};
    for (const env of newEnvelopes) {
      const existingMeta = metaMap.get(env.recordId);
      const fileName = existingMeta?.fileName ?? `bank_${env.recordId}.json`;
      driveFileIds[env.recordId] =
        existingMeta?.driveFileId ?? remoteFileIdByName.get(fileName) ?? null;
    }

    const rotationState: PasswordRotationState = {
      rotationId,
      startedAt: now,
      phase: hasDriveTarget ? 'uploading_drive' : 'staged_local',
      oldConfig,
      oldEnvelopes: activeEnvelopes,
      newConfig,
      newEnvelopes,
      driveFileIds,
      oldConfigFileId: remoteConfigFileId,
      pendingRecordIds: newEnvelopes.map((e) => e.recordId),
      completedRecordIds: [],
      configUpdatedRemote: false,
      hasDriveTarget,
    };

    await this.store.savePasswordRotationState(rotationState);

    let driveMetaMap = new Map<string, DriveFileMetadata>();
    let finalConfigFileId = remoteConfigFileId;

    if (hasDriveTarget && drive && resolvedFolderId) {
      try {
        const uploadOutcome = await this.executeDriveRotationUploads(
          drive,
          resolvedFolderId,
          rotationState,
          newPassword,
          onProgress
        );
        finalConfigFileId = uploadOutcome.configFileId;
        driveMetaMap = uploadOutcome.driveMetaMap;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Google Drive synchronization failed';

        if (
          rotationState.completedRecordIds.length === 0 &&
          !rotationState.configUpdatedRemote
        ) {
          // Safe clean abort before any remote file changed
          await this.store.savePasswordRotationState(null);
          throw new Error(
            `Google Drive update failed before modifying any remote files; your current master password remains active (${message}).`
          );
        }

        rotationState.lastError = message;
        await this.store.savePasswordRotationState(rotationState);
        this.session.lock();
        throw new PasswordRotationInterruptedError(
          `Master password migration was interrupted on Google Drive (${rotationState.completedRecordIds.length} of ${rotationState.newEnvelopes.length} files updated). Use Migration Recovery to resume or roll back cleanly. Detail: ${message}`,
          rotationState
        );
      }
    }

    onProgress?.('Committing updated encrypted vault locally…');
    const committedSyncMetas: SyncMetadataRecord[] = [];
    for (const env of newEnvelopes) {
      const prevMeta = metaMap.get(env.recordId);
      const remoteMeta = driveMetaMap.get(env.recordId);
      const hash = await sha256Hex(JSON.stringify(env));
      committedSyncMetas.push({
        recordId: env.recordId,
        driveFileId:
          remoteMeta?.id ?? rotationState.driveFileIds[env.recordId] ?? prevMeta?.driveFileId ?? null,
        fileName: prevMeta?.fileName ?? `bank_${env.recordId}.json`,
        driveModifiedTime:
          remoteMeta?.modifiedTime ?? prevMeta?.driveModifiedTime ?? null,
        driveEtagOrMd5: remoteMeta?.md5Checksum ?? prevMeta?.driveEtagOrMd5 ?? null,
        lastSyncedHash: hasDriveTarget ? hash : prevMeta?.lastSyncedHash ?? null,
        baseEnvelopeJson: hasDriveTarget ? JSON.stringify(env) : prevMeta?.baseEnvelopeJson,
        syncStatus: hasDriveTarget ? 'synced' : (prevMeta?.syncStatus ?? 'pending_upload'),
        updatedAt: env.updatedAt,
        deleted: false,
      });
    }

    await this.store.commitPasswordRotation({
      config: newConfig,
      envelopes: newEnvelopes,
      syncMetas: committedSyncMetas,
      driveConnection: hasDriveTarget
        ? {
            ...driveConn,
            folderId: resolvedFolderId ?? driveConn.folderId,
            configFileId: finalConfigFileId,
            lastSyncedAt: new Date().toISOString(),
          }
        : undefined,
    });

    onProgress?.('Confirming unlock with new master password…');
    await this.session.rotateSessionPassword(this.store, newPassword);

    return {
      rotationId,
      migratedCount: newEnvelopes.length,
      verifiedCount: newEnvelopes.length,
      cloudUpdated: hasDriveTarget,
    };
  }

  async resumePasswordRotation(
    newPassword: string,
    onProgress?: (stage: string) => void
  ): Promise<ChangeMasterPasswordResult> {
    const state = await this.store.getPasswordRotationState();
    if (!state) {
      throw new Error('No pending master password migration found.');
    }

    onProgress?.('Verifying new master password against staged migration…');
    try {
      await this.session.verifyPassword(state.newConfig, newPassword);
    } catch {
      throw new Error('Entered password does not match the staged new master password.');
    }

    const verifyCache = createKeyCache();
    try {
      for (const env of state.newEnvelopes) {
        decryptedBankRecordSchema.parse(
          await decryptEnvelope<BankAccountRecord>(env, newPassword, verifyCache)
        );
      }
    } finally {
      verifyCache.clear();
    }

    let driveConn = await this.store.getDriveConnection();
    const drive = this.getDriveClient();
    let driveMetaMap = new Map<string, DriveFileMetadata>();
    let finalConfigFileId = state.oldConfigFileId;
    let resolvedFolderId = driveConn.folderId;

    if (state.hasDriveTarget) {
      if (!drive) {
        throw new Error('Connect Google Drive to resume the pending password migration.');
      }
      if (!this.isOnline()) {
        throw new Error('Cannot resume Google Drive migration while offline.');
      }
      resolvedFolderId = await this.resolveBankFolder(drive, driveConn.folderId);
      try {
        const uploadOutcome = await this.executeDriveRotationUploads(
          drive,
          resolvedFolderId,
          state,
          newPassword,
          onProgress
        );
        finalConfigFileId = uploadOutcome.configFileId;
        driveMetaMap = uploadOutcome.driveMetaMap;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Google Drive migration resume failed';
        state.lastError = message;
        await this.store.savePasswordRotationState(state);
        throw new PasswordRotationInterruptedError(
          `Migration resume paused: ${message}`,
          state
        );
      }
    }

    const allMetas = await this.store.getAllSyncMeta();
    const metaMap = new Map(allMetas.map((m) => [m.recordId, m]));
    const committedSyncMetas: SyncMetadataRecord[] = [];
    for (const env of state.newEnvelopes) {
      const prevMeta = metaMap.get(env.recordId);
      const remoteMeta = driveMetaMap.get(env.recordId);
      const hash = await sha256Hex(JSON.stringify(env));
      committedSyncMetas.push({
        recordId: env.recordId,
        driveFileId:
          remoteMeta?.id ?? state.driveFileIds[env.recordId] ?? prevMeta?.driveFileId ?? null,
        fileName: prevMeta?.fileName ?? `bank_${env.recordId}.json`,
        driveModifiedTime:
          remoteMeta?.modifiedTime ?? prevMeta?.driveModifiedTime ?? null,
        driveEtagOrMd5: remoteMeta?.md5Checksum ?? prevMeta?.driveEtagOrMd5 ?? null,
        lastSyncedHash: state.hasDriveTarget ? hash : prevMeta?.lastSyncedHash ?? null,
        baseEnvelopeJson: state.hasDriveTarget ? JSON.stringify(env) : prevMeta?.baseEnvelopeJson,
        syncStatus: state.hasDriveTarget ? 'synced' : (prevMeta?.syncStatus ?? 'pending_upload'),
        updatedAt: env.updatedAt,
        deleted: false,
      });
    }

    await this.store.commitPasswordRotation({
      config: state.newConfig,
      envelopes: state.newEnvelopes,
      syncMetas: committedSyncMetas,
      driveConnection: state.hasDriveTarget
        ? {
            ...driveConn,
            folderId: resolvedFolderId,
            configFileId: finalConfigFileId,
            lastSyncedAt: new Date().toISOString(),
          }
        : undefined,
    });

    await this.session.rotateSessionPassword(this.store, newPassword);
    return {
      rotationId: state.rotationId,
      migratedCount: state.newEnvelopes.length,
      verifiedCount: state.newEnvelopes.length,
      cloudUpdated: state.hasDriveTarget,
    };
  }

  async rollbackPasswordRotation(
    oldPassword: string,
    onProgress?: (stage: string) => void
  ): Promise<{ restoredCount: number }> {
    const state = await this.store.getPasswordRotationState();
    if (!state) {
      throw new Error('No pending master password migration found to roll back.');
    }

    onProgress?.('Verifying previous master password…');
    try {
      await this.session.verifyPassword(state.oldConfig, oldPassword);
    } catch {
      throw new Error('Entered password does not match your previous master password.');
    }

    const verifyCache = createKeyCache();
    try {
      for (const env of state.oldEnvelopes) {
        decryptedBankRecordSchema.parse(
          await decryptEnvelope<BankAccountRecord>(env, oldPassword, verifyCache)
        );
      }
    } finally {
      verifyCache.clear();
    }

    const oldEnvelopeMap = new Map(state.oldEnvelopes.map((e) => [e.recordId, e]));
    const driveConn = await this.store.getDriveConnection();
    const drive = this.getDriveClient();
    const driveMetaMap = new Map<string, DriveFileMetadata>();
    let finalConfigFileId = state.oldConfigFileId;
    let resolvedFolderId = driveConn.folderId;

    if (
      state.hasDriveTarget &&
      (state.completedRecordIds.length > 0 || state.configUpdatedRemote)
    ) {
      if (!drive) {
        throw new Error('Connect Google Drive to restore modified Drive files.');
      }
      if (!this.isOnline()) {
        throw new Error('Cannot roll back Google Drive files while offline.');
      }
      resolvedFolderId = await this.resolveBankFolder(drive, driveConn.folderId);

      for (const recordId of state.completedRecordIds) {
        const oldEnv = oldEnvelopeMap.get(recordId);
        const fileId = state.driveFileIds[recordId];
        if (!oldEnv || !fileId) continue;
        onProgress?.(`Restoring previous encrypted file bank_${recordId}.json…`);
        const restored = await drive.updateJsonFile(fileId, oldEnv);
        driveMetaMap.set(recordId, restored);
      }

      if (state.configUpdatedRemote) {
        onProgress?.('Restoring Bank/vault-config.json on Google Drive…');
        const restoredCfg = await this.upsertVaultConfigObjectToDrive(
          drive,
          resolvedFolderId,
          state.oldConfigFileId,
          state.oldConfig
        );
        finalConfigFileId = restoredCfg.id;
      }
    }

    const allMetas = await this.store.getAllSyncMeta();
    const metaMap = new Map(allMetas.map((m) => [m.recordId, m]));
    const restoredSyncMetas: SyncMetadataRecord[] = [];
    for (const env of state.oldEnvelopes) {
      const prevMeta = metaMap.get(env.recordId);
      const restoredMeta = driveMetaMap.get(env.recordId);
      const hash = await sha256Hex(JSON.stringify(env));
      restoredSyncMetas.push({
        recordId: env.recordId,
        driveFileId:
          restoredMeta?.id ?? state.driveFileIds[env.recordId] ?? prevMeta?.driveFileId ?? null,
        fileName: prevMeta?.fileName ?? `bank_${env.recordId}.json`,
        driveModifiedTime:
          restoredMeta?.modifiedTime ?? prevMeta?.driveModifiedTime ?? null,
        driveEtagOrMd5: restoredMeta?.md5Checksum ?? prevMeta?.driveEtagOrMd5 ?? null,
        lastSyncedHash: state.hasDriveTarget ? hash : prevMeta?.lastSyncedHash ?? null,
        baseEnvelopeJson: state.hasDriveTarget ? JSON.stringify(env) : prevMeta?.baseEnvelopeJson,
        syncStatus: state.hasDriveTarget ? 'synced' : (prevMeta?.syncStatus ?? 'pending_upload'),
        updatedAt: env.updatedAt,
        deleted: false,
      });
    }

    await this.store.commitPasswordRotation({
      config: state.oldConfig,
      envelopes: state.oldEnvelopes,
      syncMetas: restoredSyncMetas,
      driveConnection: state.hasDriveTarget
        ? {
            ...driveConn,
            folderId: resolvedFolderId,
            configFileId: finalConfigFileId,
            lastSyncedAt: new Date().toISOString(),
          }
        : undefined,
    });

    await this.session.rotateSessionPassword(this.store, oldPassword);
    return { restoredCount: state.oldEnvelopes.length };
  }

  async inspectAccountSwitch(params: {
    drive: DriveApiClient;
    signedInEmail: string | null;
    signedInUid?: string | null;
    previousConn: DriveConnectionMetadata;
    targetAccountEmail?: string;
  }): Promise<AccountSwitchSummary> {
    const targetAccountEmail =
      params.targetAccountEmail ??
      params.previousConn.targetAccountEmail ??
      TARGET_GOOGLE_ACCOUNT_EMAIL;
    const previousAccountEmail =
      params.previousConn.folderOwnerEmail ?? params.previousConn.connectedEmail ?? null;

    const normalizedPrev = previousAccountEmail?.trim().toLowerCase() ?? null;
    const normalizedSigned = params.signedInEmail?.trim().toLowerCase() ?? null;
    const prevUid = params.previousConn.folderOwnerUid?.trim() ?? null;
    const signedUid = params.signedInUid?.trim() ?? null;
    const uidMatches = !prevUid || !signedUid || prevUid === signedUid;
    const sameAccount = Boolean(
      normalizedPrev && normalizedSigned && normalizedPrev === normalizedSigned && uidMatches
    );

    const targetFolderId = await this.resolveBankFolder(
      params.drive,
      params.previousConn.folderId,
      {
        previousOwnerEmail: previousAccountEmail,
        signedInEmail: params.signedInEmail,
        previousOwnerUid: prevUid,
        signedInUid,
      }
    );
    const targetFolderCreated = !sameAccount || targetFolderId !== params.previousConn.folderId;

    const remoteFiles = await params.drive.listFolderFiles(targetFolderId);
    const remoteConfigFile = remoteFiles.find((f) => f.name === 'vault-config.json');
    const remoteBankIds = new Set<string>();
    for (const file of remoteFiles) {
      const match = /^bank_([A-Za-z0-9_-]+)\.json$/.exec(file.name);
      if (match) {
        remoteBankIds.add(match[1]);
      }
    }

    const envelopes = await this.store.getAllEnvelopes();
    const syncMetas = await this.store.getAllSyncMeta();
    const metaMap = new Map(syncMetas.map((m) => [m.recordId, m]));
    const deletedIds = new Set(syncMetas.filter((m) => m.deleted).map((m) => m.recordId));
    const activeEnvelopes = envelopes.filter((e) => !deletedIds.has(e.recordId));

    let localOnlyCount = 0;
    let previousDriveSyncedCount = 0;
    let overlappingCount = 0;
    let recordsToMigrateCount = 0;

    for (const env of activeEnvelopes) {
      const meta = metaMap.get(env.recordId);
      if (meta?.driveFileId && !sameAccount) {
        previousDriveSyncedCount += 1;
      } else if (!meta?.driveFileId) {
        localOnlyCount += 1;
      }
      if (remoteBankIds.has(env.recordId)) {
        overlappingCount += 1;
      } else {
        recordsToMigrateCount += 1;
      }
    }

    const requiresConfirmation = !sameAccount && activeEnvelopes.length > 0;

    return {
      signedInEmail: params.signedInEmail,
      previousAccountEmail,
      targetAccountEmail,
      isTargetAccountMatch:
        targetAccountEmail.toLowerCase() === TARGET_GOOGLE_ACCOUNT_EMAIL.toLowerCase()
          ? isTargetGoogleAccount(params.signedInEmail)
          : normalizedSigned === targetAccountEmail.trim().toLowerCase(),
      targetFolderId,
      targetFolderCreated,
      targetRemoteConfigExists: Boolean(remoteConfigFile),
      targetConfigFileId: remoteConfigFile?.id ?? null,
      targetAccountRecordCount: remoteBankIds.size,
      localOnlyCount,
      previousDriveSyncedCount,
      overlappingCount,
      recordsToMigrateCount,
      requiresConfirmation,
    };
  }

  async executeAccountSwitchMigration(params: {
    drive: DriveApiClient;
    summary: AccountSwitchSummary;
    signedInUid?: string | null;
    mode: 'migrate_to_target' | 'use_target_only';
    onProgress?: (stage: string) => void;
  }): Promise<AccountSwitchMigrationResult> {
    if (!this.isOnline()) {
      throw new Error('Cannot switch Google Drive accounts while offline.');
    }

    const { drive, summary, signedInUid, mode, onProgress } = params;
    const now = new Date().toISOString();

    const envelopes = await this.store.getAllEnvelopes();
    const syncMetas = await this.store.getAllSyncMeta();
    const metaMap = new Map(syncMetas.map((m) => [m.recordId, m]));
    const deletedIds = new Set(syncMetas.filter((m) => m.deleted).map((m) => m.recordId));
    const activeEnvelopes = envelopes.filter((e) => !deletedIds.has(e.recordId));

    onProgress?.('Saving pre-switch encrypted backups locally…');
    for (const env of activeEnvelopes) {
      await this.store.addBackup({
        id: `bkp_acct_${Date.now()}_${env.recordId}`,
        recordId: env.recordId,
        source: 'local',
        envelope: env,
        capturedAt: now,
        reason: `Encrypted backup prior to connecting Google account ${summary.signedInEmail ?? summary.targetAccountEmail}`,
      });
    }

    if (mode === 'migrate_to_target') {
      onProgress?.('Validating encrypted records before uploading…');
      for (const env of activeEnvelopes) {
        assertEncryptedBankEnvelope(env);
        if (this.session.isUnlocked) {
          await this.session.decryptRecord(env);
        }
      }

      if (summary.targetRemoteConfigExists && summary.targetConfigFileId) {
        const localConfig = await this.store.getVaultConfig();
        const remoteConfigRaw = await drive.downloadJsonFile(summary.targetConfigFileId);
        const remoteConfig = vaultConfigSchema.parse(remoteConfigRaw);
        if (localConfig && remoteConfig.vaultId !== localConfig.vaultId) {
          if (!this.session.isUnlocked) {
            throw new Error(
              'Unlock your vault before migrating records into a target Bank folder that already contains an initialized vault.'
            );
          }
          try {
            await this.session.verifyPassword(remoteConfig, this.session.requirePassword());
          } catch {
            throw new Error(
              'The target Google Drive Bank folder already contains a vault with a different master password. Export a Bank.zip backup first or choose "Use Target Account Cloud Vault Only".'
            );
          }
        }
      }

      const targetFiles = await drive.listFolderFiles(summary.targetFolderId);
      const targetByName = new Map(targetFiles.map((f) => [f.name, f]));

      // Remap sync metadata cleanly to the target account's Bank folder without touching the old account
      for (const env of activeEnvelopes) {
        const prevMeta = metaMap.get(env.recordId);
        const fileName = prevMeta?.fileName ?? `bank_${env.recordId}.json`;
        const targetRemote = targetByName.get(fileName);

        await this.store.putSyncMeta({
          recordId: env.recordId,
          driveFileId: targetRemote?.id ?? null,
          fileName,
          driveModifiedTime: null,
          driveEtagOrMd5: null,
          lastSyncedHash: null,
          syncStatus: targetRemote ? 'pending_update' : 'pending_upload',
          updatedAt: env.updatedAt,
          deleted: false,
        });
      }

      await this.store.saveDriveConnection({
        folderId: summary.targetFolderId,
        folderName: 'Bank',
        configFileId: summary.targetConfigFileId,
        connectedEmail: summary.signedInEmail,
        folderOwnerEmail: summary.signedInEmail,
        folderOwnerUid: signedInUid ?? null,
        targetAccountEmail: summary.targetAccountEmail,
        lastSyncedAt: null,
      });

      onProgress?.('Uploading encrypted records to target Bank folder…');
      const syncRes = await this.syncWithDrive();
      if (syncRes.errors.length > 0) {
        throw new Error(syncRes.errors[0]);
      }

      onProgress?.('Verifying uploaded encrypted records on Google Drive…');
      const finalRemoteFiles = await drive.listFolderFiles(summary.targetFolderId);
      const finalByName = new Map(finalRemoteFiles.map((f) => [f.name, f]));
      let verifiedCount = 0;

      for (const env of activeEnvelopes) {
        const fileName = `bank_${env.recordId}.json`;
        const remote = finalByName.get(fileName);
        if (!remote) {
          throw new Error(`Verification failed: ${fileName} missing in target Bank folder.`);
        }
        const downloaded = await drive.downloadJsonFile(remote.id);
        const parsed = assertEncryptedBankEnvelope(downloaded, env.recordId);
        if (this.session.isUnlocked) {
          await this.session.decryptRecord(parsed);
        }
        verifiedCount += 1;
      }

      return {
        mode,
        uploadedCount: syncRes.uploadedCount,
        downloadedCount: syncRes.downloadedCount,
        verifiedCount,
        targetFolderId: summary.targetFolderId,
      };
    }

    // mode === 'use_target_only'
    onProgress?.('Switching local cache to target Google Drive vault…');
    await this.store.clearWorkingVaultForAccountSwitch();
    this.session.lock();

    await this.store.saveDriveConnection({
      folderId: summary.targetFolderId,
      folderName: 'Bank',
      configFileId: summary.targetConfigFileId,
      connectedEmail: summary.signedInEmail,
      folderOwnerEmail: summary.signedInEmail,
      folderOwnerUid: signedInUid ?? null,
      targetAccountEmail: summary.targetAccountEmail,
      lastSyncedAt: null,
    });

    const syncRes = await this.syncWithDrive();
    if (syncRes.errors.length > 0) {
      throw new Error(syncRes.errors[0]);
    }

    return {
      mode,
      uploadedCount: syncRes.uploadedCount,
      downloadedCount: syncRes.downloadedCount,
      verifiedCount: syncRes.syncedCount,
      targetFolderId: summary.targetFolderId,
    };
  }
}
