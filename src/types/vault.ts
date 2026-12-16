export type AccountType =
  | 'Savings'
  | 'Current'
  | 'Salary'
  | 'Fixed Deposit'
  | 'Recurring Deposit'
  | 'Other';

export type EditableFieldKey =
  | 'bankName'
  | 'bankUrl'
  | 'bankLogo'
  | 'accountNumber'
  | 'accountType'
  | 'customerId'
  | 'ifscCode'
  | 'userId'
  | 'loginPassword'
  | 'transactionPassword'
  | 'cardNumber'
  | 'cardCvv'
  | 'cardPin';

export interface BankAccountFormValues {
  bankName: string;
  bankUrl: string;
  bankLogo: string;
  accountNumber: string;
  accountType: AccountType;
  customerId: string;
  ifscCode: string;
  userId: string;
  loginPassword: string;
  transactionPassword: string;
  cardNumber: string;
  cardCvv: string;
  cardPin: string;
}

export interface BankAccountRecord extends BankAccountFormValues {
  recordId: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  fieldTimestamps?: Partial<Record<EditableFieldKey, string>>;
}

export interface EncryptionMetadata {
  algorithm: 'AES-256-GCM';
  kdf: 'PBKDF2';
  salt: string;
  nonce: string;
  iterations: number;
}

export interface EncryptedBankEnvelope {
  formatVersion: 1;
  recordId: string;
  encryption: EncryptionMetadata;
  ciphertext: string;
  updatedAt: string;
}

export interface VaultVerifierPayload {
  verifier: 'SECURE_BANKING_VAULT_V1';
  vaultId: string;
  createdAt: string;
}

export interface TombstoneEntry {
  recordId: string;
  deletedAt: string;
}

export interface VaultMigrationMetadata {
  status: 'completed';
  rotationId: string;
  migratedAt: string;
  recordCount: number;
}

export interface VaultConfigFile {
  formatVersion: 1;
  schemaVersion?: number;
  vaultId: string;
  verifierEnvelope: EncryptedBankEnvelope;
  tombstones: TombstoneEntry[];
  updatedAt: string;
  migration?: VaultMigrationMetadata;
}

export type RecordSyncStatus =
  | 'synced'
  | 'pending_upload'
  | 'pending_update'
  | 'pending_delete'
  | 'conflict'
  | 'error';

export interface SyncMetadataRecord {
  recordId: string;
  driveFileId: string | null;
  fileName: string;
  driveModifiedTime: string | null;
  driveEtagOrMd5: string | null;
  lastSyncedHash: string | null;
  syncStatus: RecordSyncStatus;
  baseEnvelopeJson?: string;
  lastError?: string;
  updatedAt: string;
  deleted: boolean;
}

export interface DriveConnectionMetadata {
  folderId: string | null;
  folderName: string;
  configFileId: string | null;
  connectedEmail: string | null;
  folderOwnerEmail?: string | null;
  folderOwnerUid?: string | null;
  targetAccountEmail?: string;
  lastSyncedAt: string | null;
}

export interface VaultSettings {
  inactivityTimeoutMinutes: number;
  lockOnTabHide?: boolean;
}

export interface LegacyMigrationJournalEntry {
  legacyDriveFileId: string;
  legacyFileName: string;
  targetRecordId: string;
  targetFileName: string;
  targetDriveFileId: string | null;
  status: 'migrated' | 'pending_cleanup' | 'failed';
  error?: string;
  updatedAt: string;
}

export interface LegacyMigrationJournal {
  updatedAt: string;
  entries: LegacyMigrationJournalEntry[];
}

export type GlobalSyncStatus =
  | 'drive_not_connected'
  | 'connecting'
  | 'connected'
  | 'syncing'
  | 'synced'
  | 'pending_upload'
  | 'offline'
  | 'sync_failed'
  | 'conflict_detected';

export interface ConflictItem {
  recordId: string;
  fileName: string;
  driveFileId: string;
  localEnvelope: EncryptedBankEnvelope;
  remoteEnvelope: EncryptedBankEnvelope;
  localRecord?: BankAccountRecord;
  remoteRecord?: BankAccountRecord;
  mergedRecord?: BankAccountRecord;
  canAutoMerge: boolean;
  detectedAt: string;
}

export interface BackupEntry {
  id: string;
  recordId: string;
  source: 'local' | 'remote' | 'import';
  envelope: EncryptedBankEnvelope;
  capturedAt: string;
  reason: string;
}

export interface DecryptedBankView {
  record: BankAccountRecord;
  sync: SyncMetadataRecord;
}

export interface LegacyPlaintextFile {
  driveFileId: string;
  fileName: string;
  modifiedTime?: string;
  rawRecord: Record<string, unknown>;
}

export interface LegacyMigrationResult {
  migratedCount: number;
  failed: Array<{ fileName: string; error: string }>;
}

export type PasswordRotationPhase =
  | 'staged_local'
  | 'uploading_drive'
  | 'verifying';

export interface PasswordRotationState {
  rotationId: string;
  startedAt: string;
  phase: PasswordRotationPhase;
  oldConfig: VaultConfigFile;
  oldEnvelopes: EncryptedBankEnvelope[];
  newConfig: VaultConfigFile;
  newEnvelopes: EncryptedBankEnvelope[];
  driveFileIds: Record<string, string | null>;
  oldConfigFileId: string | null;
  pendingRecordIds: string[];
  completedRecordIds: string[];
  configUpdatedRemote: boolean;
  hasDriveTarget: boolean;
  lastError?: string;
}

export interface ChangeMasterPasswordResult {
  rotationId: string;
  migratedCount: number;
  verifiedCount: number;
  cloudUpdated: boolean;
}

export interface AccountSwitchSummary {
  signedInEmail: string | null;
  previousAccountEmail: string | null;
  targetAccountEmail: string;
  isTargetAccountMatch: boolean;
  targetFolderId: string;
  targetFolderCreated: boolean;
  targetRemoteConfigExists: boolean;
  targetConfigFileId: string | null;
  targetAccountRecordCount: number;
  localOnlyCount: number;
  previousDriveSyncedCount: number;
  overlappingCount: number;
  recordsToMigrateCount: number;
  requiresConfirmation: boolean;
}

export interface AccountSwitchMigrationResult {
  mode: 'migrate_to_target' | 'use_target_only';
  uploadedCount: number;
  downloadedCount: number;
  verifiedCount: number;
  targetFolderId: string;
}
