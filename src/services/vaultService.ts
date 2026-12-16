import JSZip from 'jszip';
import type { VaultStore } from '@/src/db/indexedDb';
import {
  decryptedBankRecordSchema,
  encryptedEnvelopeSchema,
  existingUnlockPasswordSchema,
  masterPasswordSchema,
  vaultConfigSchema,
  VERIFIER_RECORD_ID,
} from '@/src/schemas/bankSchema';
import {
  createKeyCache,
  decryptEnvelope,
  DEFAULT_PBKDF2_ITERATIONS,
  encryptJsonPayload,
  generateOpaqueRecordId,
  sha256Hex,
  validateApprovedKdfIterations,
  type KeyCache,
} from '@/src/services/cryptoService';
import type {
  BankAccountRecord,
  EditableFieldKey,
  EncryptedBankEnvelope,
  VaultConfigFile,
  VaultVerifierPayload,
} from '@/src/types/vault';
import { sanitizeZipEntryName } from '@/src/utils/masking';

const VERIFIER_CONSTANT = 'SECURE_BANKING_VAULT_V1' as const;

export class VaultSession {
  private unlockedPassword: string | null = null;
  private keyCache: KeyCache = createKeyCache();
  private iterations: number;

  constructor(iterations: number = DEFAULT_PBKDF2_ITERATIONS) {
    this.iterations = validateApprovedKdfIterations(iterations);
  }

  get isUnlocked(): boolean {
    return this.unlockedPassword !== null;
  }

  getIterations(): number {
    return this.iterations;
  }

  requirePassword(): string {
    if (!this.unlockedPassword) {
      throw new Error('Vault is locked. Unlock the vault to continue.');
    }
    return this.unlockedPassword;
  }

  getKeyCache(): KeyCache {
    return this.keyCache;
  }

  lock(): void {
    this.unlockedPassword = null;
    this.keyCache.clear();
  }

  async initializeVault(
    store: VaultStore,
    masterPassword: string
  ): Promise<VaultConfigFile> {
    const validPassword = masterPasswordSchema.parse(masterPassword);
    const vaultId = `vault_${generateOpaqueRecordId().slice(4)}`;
    const now = new Date().toISOString();

    const verifierPayload: VaultVerifierPayload = {
      verifier: VERIFIER_CONSTANT,
      vaultId,
      createdAt: now,
    };

    const verifierEnvelope = await encryptJsonPayload(
      verifierPayload,
      validPassword,
      VERIFIER_RECORD_ID,
      {
        iterations: this.iterations,
        updatedAt: now,
        keyCache: this.keyCache,
      }
    );

    const config: VaultConfigFile = {
      formatVersion: 1,
      vaultId,
      verifierEnvelope,
      tombstones: [],
      updatedAt: now,
    };

    await store.saveVaultConfig(config);
    this.unlockedPassword = validPassword;
    return config;
  }

  async unlockVault(
    store: VaultStore,
    masterPassword: string
  ): Promise<VaultConfigFile> {
    const candidate = existingUnlockPasswordSchema.parse(masterPassword);

    const rawConfig = await store.getVaultConfig();
    if (rawConfig) {
      const config = vaultConfigSchema.parse(rawConfig);
      if (config.verifierEnvelope.recordId !== VERIFIER_RECORD_ID) {
        throw new Error('Invalid vault verifier domain.');
      }
      try {
        const payload = await decryptEnvelope<VaultVerifierPayload>(
          config.verifierEnvelope,
          candidate,
          this.keyCache
        );
        if (
          payload.verifier !== VERIFIER_CONSTANT ||
          payload.vaultId !== config.vaultId
        ) {
          this.keyCache.clear();
          throw new Error('Vault verification failed.');
        }
        this.unlockedPassword = candidate;
        return config;
      } catch (err) {
        this.keyCache.clear();
        throw err;
      }
    }

    // If no config exists yet, try verifying against existing bank envelopes if any
    const envelopes = await store.getAllEnvelopes();
    const firstBankEnvelope = envelopes.find((e) => e.recordId !== VERIFIER_RECORD_ID);
    if (firstBankEnvelope) {
      try {
        const parsedEnv = encryptedEnvelopeSchema.parse(firstBankEnvelope);
        const decrypted = await decryptEnvelope<BankAccountRecord>(
          parsedEnv,
          candidate,
          this.keyCache
        );
        decryptedBankRecordSchema.parse({
          ...decrypted,
          cardNumber: decrypted.cardNumber ?? '',
          cardCvv: decrypted.cardCvv ?? '',
          cardPin: decrypted.cardPin ?? '',
        });
      } catch (err) {
        this.keyCache.clear();
        throw err;
      }
      const now = new Date().toISOString();
      const vaultId = `vault_${generateOpaqueRecordId().slice(4)}`;
      const verifierEnvelope = await encryptJsonPayload<VaultVerifierPayload>(
        { verifier: VERIFIER_CONSTANT, vaultId, createdAt: now },
        candidate,
        VERIFIER_RECORD_ID,
        { iterations: this.iterations, updatedAt: now, keyCache: this.keyCache }
      );
      const createdConfig: VaultConfigFile = {
        formatVersion: 1,
        vaultId,
        verifierEnvelope,
        tombstones: [],
        updatedAt: now,
      };
      await store.saveVaultConfig(createdConfig);
      this.unlockedPassword = candidate;
      return createdConfig;
    }

    throw new Error('Vault has not been initialized yet.');
  }

  async encryptRecord(record: BankAccountRecord): Promise<EncryptedBankEnvelope> {
    const password = this.requirePassword();
    if (record.recordId === VERIFIER_RECORD_ID) {
      throw new Error('Reserved verifier domain cannot be used for banking records.');
    }
    return encryptJsonPayload(record, password, record.recordId, {
      iterations: this.iterations,
      updatedAt: record.updatedAt,
      keyCache: this.keyCache,
    });
  }

  async decryptRecord(envelope: EncryptedBankEnvelope): Promise<BankAccountRecord> {
    const password = this.requirePassword();
    if (envelope.recordId === VERIFIER_RECORD_ID) {
      throw new Error('Verifier envelope cannot be decrypted as a banking record.');
    }
    const record = await decryptEnvelope<BankAccountRecord>(
      envelope,
      password,
      this.keyCache
    );
    if (record.recordId !== envelope.recordId) {
      throw new Error('Decrypted record identifier mismatch.');
    }
    return {
      ...record,
      cardNumber: record.cardNumber ?? '',
      cardCvv: record.cardCvv ?? '',
      cardPin: record.cardPin ?? '',
    };
  }

  async tryDecryptWithSession(
    envelope: EncryptedBankEnvelope
  ): Promise<BankAccountRecord | null> {
    if (!this.unlockedPassword || envelope.recordId === VERIFIER_RECORD_ID) return null;
    try {
      const record = await decryptEnvelope<BankAccountRecord>(
        envelope,
        this.unlockedPassword,
        this.keyCache
      );
      if (record.recordId !== envelope.recordId) return null;
      return {
        ...record,
        cardNumber: record.cardNumber ?? '',
        cardCvv: record.cardCvv ?? '',
        cardPin: record.cardPin ?? '',
      };
    } catch {
      return null;
    }
  }

  async verifyPassword(
    config: VaultConfigFile,
    candidatePassword: string
  ): Promise<VaultVerifierPayload> {
    const parsedConfig = vaultConfigSchema.parse(config);
    if (!candidatePassword || candidatePassword.length > 256) {
      throw new Error('Current master password is required.');
    }
    if (parsedConfig.verifierEnvelope.recordId !== VERIFIER_RECORD_ID) {
      throw new Error('Invalid vault verifier configuration.');
    }
    const tempCache = createKeyCache();
    try {
      const payload = await decryptEnvelope<VaultVerifierPayload>(
        parsedConfig.verifierEnvelope,
        candidatePassword,
        tempCache
      );
      if (
        payload.verifier !== VERIFIER_CONSTANT ||
        payload.vaultId !== parsedConfig.vaultId
      ) {
        throw new Error('Vault verification failed.');
      }
      return payload;
    } catch {
      throw new Error('Current master password is incorrect.');
    } finally {
      tempCache.clear();
    }
  }

  async rotateSessionPassword(
    store: VaultStore,
    newPassword: string
  ): Promise<VaultConfigFile> {
    this.keyCache.clear();
    this.unlockedPassword = null;
    return this.unlockVault(store, newPassword);
  }
}

export function attemptThreeWayFieldMerge(
  base: BankAccountRecord | null,
  local: BankAccountRecord,
  remote: BankAccountRecord
): { canAutoMerge: boolean; merged: BankAccountRecord | null } {
  const fields: EditableFieldKey[] = [
    'bankName',
    'bankUrl',
    'bankLogo',
    'accountNumber',
    'accountType',
    'customerId',
    'ifscCode',
    'userId',
    'loginPassword',
    'transactionPassword',
    'cardNumber',
    'cardCvv',
    'cardPin',
  ];

  const now = new Date().toISOString();
  const merged: BankAccountRecord = {
    ...remote,
    cardNumber: remote.cardNumber ?? '',
    cardCvv: remote.cardCvv ?? '',
    cardPin: remote.cardPin ?? '',
    updatedAt: now,
    version: Math.max(local.version, remote.version) + 1,
    fieldTimestamps: {
      ...(remote.fieldTimestamps ?? {}),
      ...(local.fieldTimestamps ?? {}),
    },
  };

  for (const field of fields) {
    const localVal = local[field] ?? '';
    const remoteVal = remote[field] ?? '';

    if (localVal === remoteVal) {
      continue;
    }

    if (base) {
      const baseVal = base[field] ?? '';
      if (localVal !== baseVal && remoteVal === baseVal) {
        (merged as unknown as Record<string, unknown>)[field] = localVal;
        if (merged.fieldTimestamps) {
          merged.fieldTimestamps[field] =
            local.fieldTimestamps?.[field] ?? local.updatedAt;
        }
        continue;
      }
      if (remoteVal !== baseVal && localVal === baseVal) {
        (merged as unknown as Record<string, unknown>)[field] = remoteVal;
        continue;
      }
      // Both sides changed the same field differently -> cannot safely auto-merge
      return { canAutoMerge: false, merged: null };
    } else {
      // No common base available -> require explicit user choice
      return { canAutoMerge: false, merged: null };
    }
  }

  return { canAutoMerge: true, merged };
}

export async function exportBankZip(store: VaultStore): Promise<Blob> {
  const zip = new JSZip();
  const bankFolder = zip.folder('Bank');
  if (!bankFolder) {
    throw new Error('Failed to initialize Bank archive folder');
  }

  const config = await store.getVaultConfig();
  if (config) {
    bankFolder.file('vault-config.json', JSON.stringify(config, null, 2));
  }

  const envelopes = await store.getAllEnvelopes();
  const syncMetas = await store.getAllSyncMeta();
  const deletedIds = new Set(
    syncMetas.filter((m) => m.deleted).map((m) => m.recordId)
  );

  for (const envelope of envelopes) {
    if (envelope.recordId === VERIFIER_RECORD_ID || deletedIds.has(envelope.recordId)) continue;
    bankFolder.file(
      `bank_${envelope.recordId}.json`,
      JSON.stringify(envelope, null, 2)
    );
  }

  return zip.generateAsync({ type: 'blob' });
}

export interface ParsedImportZip {
  config: VaultConfigFile | null;
  envelopes: EncryptedBankEnvelope[];
  conflicts: Array<{
    recordId: string;
    existing: EncryptedBankEnvelope;
    incoming: EncryptedBankEnvelope;
  }>;
  newEnvelopes: EncryptedBankEnvelope[];
  identicalCount: number;
}

export async function parseAndValidateImportZip(
  fileOrData: Blob | ArrayBuffer | Uint8Array,
  store: VaultStore
): Promise<ParsedImportZip> {
  const zip = await JSZip.loadAsync(fileOrData);
  const entryNames = Object.keys(zip.files);

  let parsedConfig: VaultConfigFile | null = null;
  const parsedEnvelopes: EncryptedBankEnvelope[] = [];
  const seenIds = new Set<string>();

  for (const rawName of entryNames) {
    const entry = zip.files[rawName];
    if (!sanitizeZipEntryName(rawName)) {
      throw new Error(`Rejected unsafe archive entry path: ${rawName}`);
    }
    if (entry.dir) continue;

    const normalized = rawName.replace(/^Bank\//, '');
    if (!normalized.endsWith('.json')) {
      throw new Error(`Rejected unsupported file in archive: ${rawName}`);
    }

    const content = await entry.async('string');
    if (content.length > 2_000_000) {
      throw new Error(`Archive file exceeds maximum allowed size: ${rawName}`);
    }

    let json: unknown;
    try {
      json = JSON.parse(content);
    } catch {
      throw new Error(`Invalid JSON in archive file: ${rawName}`);
    }

    if (normalized === 'vault-config.json') {
      const result = vaultConfigSchema.safeParse(json);
      if (!result.success) {
        throw new Error(`Invalid vault-config.json schema: ${result.error.issues[0]?.message}`);
      }
      parsedConfig = result.data;
    } else if (/^bank_[A-Za-z0-9_-]+\.json$/.test(normalized)) {
      const result = encryptedEnvelopeSchema.safeParse(json);
      if (!result.success) {
        throw new Error(
          `Invalid encrypted bank file (${normalized}): ${result.error.issues[0]?.message}`
        );
      }
      if (result.data.recordId === VERIFIER_RECORD_ID) {
        throw new Error(`Rejected reserved verifier recordId inside bank archive: ${rawName}`);
      }
      if (normalized !== `bank_${result.data.recordId}.json`) {
        throw new Error(
          `Archive filename mismatch (${normalized}) for recordId ${result.data.recordId}`
        );
      }
      if (seenIds.has(result.data.recordId)) {
        throw new Error(`Duplicate recordId detected in archive: ${result.data.recordId}`);
      }
      seenIds.add(result.data.recordId);
      parsedEnvelopes.push(result.data);
    } else {
      throw new Error(`Unrecognized file inside Bank archive: ${rawName}`);
    }
  }

  if (!parsedConfig && parsedEnvelopes.length === 0) {
    throw new Error('Archive does not contain any valid encrypted vault files');
  }

  const conflicts: ParsedImportZip['conflicts'] = [];
  const newEnvelopes: EncryptedBankEnvelope[] = [];
  let identicalCount = 0;

  for (const incoming of parsedEnvelopes) {
    const existing = await store.getEnvelope(incoming.recordId);
    if (!existing) {
      newEnvelopes.push(incoming);
    } else {
      const existingHash = await sha256Hex(JSON.stringify(existing));
      const incomingHash = await sha256Hex(JSON.stringify(incoming));
      if (existingHash === incomingHash) {
        identicalCount += 1;
      } else {
        conflicts.push({
          recordId: incoming.recordId,
          existing,
          incoming,
        });
      }
    }
  }

  return {
    config: parsedConfig,
    envelopes: parsedEnvelopes,
    conflicts,
    newEnvelopes,
    identicalCount,
  };
}

export async function applyImportZip(
  parsed: ParsedImportZip,
  store: VaultStore,
  resolutions: Record<string, 'keep_existing' | 'use_imported'>
): Promise<{ imported: number; skipped: number }> {
  let imported = 0;
  let skipped = 0;

  if (parsed.config) {
    const existingConfig = await store.getVaultConfig();
    if (!existingConfig) {
      await store.saveVaultConfig(parsed.config);
    }
  }

  for (const envelope of parsed.newEnvelopes) {
    await store.putEnvelope(envelope);
    const existingMeta = await store.getSyncMeta(envelope.recordId);
    await store.putSyncMeta({
      recordId: envelope.recordId,
      driveFileId: existingMeta?.driveFileId ?? null,
      fileName: `bank_${envelope.recordId}.json`,
      driveModifiedTime: existingMeta?.driveModifiedTime ?? null,
      driveEtagOrMd5: existingMeta?.driveEtagOrMd5 ?? null,
      lastSyncedHash: existingMeta?.lastSyncedHash ?? null,
      syncStatus: existingMeta?.driveFileId ? 'pending_update' : 'pending_upload',
      baseEnvelopeJson: existingMeta?.baseEnvelopeJson,
      updatedAt: envelope.updatedAt,
      deleted: false,
    });
    imported += 1;
  }

  for (const conflict of parsed.conflicts) {
    const decision = resolutions[conflict.recordId] ?? 'keep_existing';
    if (decision === 'use_imported') {
      // Preserve recoverable backup before replacing
      await store.addBackup({
        id: `bkp_${Date.now()}_${conflict.recordId}`,
        recordId: conflict.recordId,
        source: 'local',
        envelope: conflict.existing,
        capturedAt: new Date().toISOString(),
        reason: 'Pre-import backup before replacing with imported archive record',
      });
      await store.putEnvelope(conflict.incoming);
      const existingMeta = await store.getSyncMeta(conflict.recordId);
      await store.putSyncMeta({
        recordId: conflict.recordId,
        driveFileId: existingMeta?.driveFileId ?? null,
        fileName: `bank_${conflict.recordId}.json`,
        driveModifiedTime: existingMeta?.driveModifiedTime ?? null,
        driveEtagOrMd5: existingMeta?.driveEtagOrMd5 ?? null,
        lastSyncedHash: existingMeta?.lastSyncedHash ?? null,
        syncStatus: existingMeta?.driveFileId ? 'pending_update' : 'pending_upload',
        baseEnvelopeJson: existingMeta?.baseEnvelopeJson,
        updatedAt: conflict.incoming.updatedAt,
        deleted: false,
      });
      imported += 1;
    } else {
      skipped += 1;
    }
  }

  return { imported, skipped };
}
