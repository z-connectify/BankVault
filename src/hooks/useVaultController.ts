import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getVaultStore, type VaultStore } from '@/src/db/indexedDb';
import { MIN_MASTER_PASSWORD_LENGTH } from '@/src/schemas/bankSchema';
import {
  BankService,
  PasswordRotationInterruptedError,
  type SaveOutcome,
} from '@/src/services/bankService';
import {
  disconnectGoogleDrive,
  getDriveAccessToken,
  initGoogleAuth,
  invalidateAccessToken,
  isTargetGoogleAccount,
  signInWithGoogleDrive,
  TARGET_GOOGLE_ACCOUNT_EMAIL,
  type DisconnectDriveResult,
} from '@/src/services/googleAuthService';
import {
  RealGoogleDriveClient,
  type DriveApiClient,
} from '@/src/services/googleDriveService';
import {
  applyImportZip,
  exportBankZip,
  parseAndValidateImportZip,
  VaultSession,
  type ParsedImportZip,
} from '@/src/services/vaultService';
import type {
  AccountSwitchMigrationResult,
  AccountSwitchSummary,
  BankAccountFormValues,
  ChangeMasterPasswordResult,
  ConflictItem,
  DecryptedBankView,
  DriveConnectionMetadata,
  EditableFieldKey,
  GlobalSyncStatus,
  LegacyMigrationResult,
  LegacyPlaintextFile,
  PasswordRotationState,
} from '@/src/types/vault';
import { matchesBankSearch, rankBankSuggestions } from '@/src/utils/masking';

export interface ToastNotice {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
}

export interface UseVaultControllerOptions {
  store?: VaultStore;
  iterations?: number;
  driveClientFactory?: (getToken: () => string | null) => DriveApiClient;
  authConnector?: (loginHint?: string) => Promise<{
    userEmail: string | null;
    userUid?: string | null;
    accessToken: string;
  }>;
  authDisconnector?: () => Promise<void | DisconnectDriveResult>;
}

export function useVaultController(options?: UseVaultControllerOptions) {
  const store = useMemo(() => options?.store ?? getVaultStore(), [options?.store]);
  const sessionRef = useRef<VaultSession | null>(null);
  if (!sessionRef.current) {
    sessionRef.current = new VaultSession(options?.iterations);
  }
  const session = sessionRef.current;
  const injectedTokenRef = useRef<string | null>(null);
  const signedInUidRef = useRef<string | null>(null);
  const lockEpochRef = useRef<number>(0);
  const authWasAuthenticatedRef = useRef<boolean>(false);

  const [isInitialized, setIsInitialized] = useState<boolean>(false);
  const [isUnlocked, setIsUnlocked] = useState<boolean>(false);
  const [recommendPasswordUpgrade, setRecommendPasswordUpgrade] = useState<boolean>(false);
  const [accounts, setAccounts] = useState<DecryptedBankView[]>([]);
  const [totalAccountCount, setTotalAccountCount] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [appliedSearchQuery, setAppliedSearchQuery] = useState<string>('');
  const [showAllAccounts, setShowAllAccounts] = useState<boolean>(true);
  const [selectedRecordId, setSelectedRecordId] = useState<string | null>(null);

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isDriveAuthenticated, setIsDriveAuthenticated] = useState<boolean>(false);
  const [isConnectingDrive, setIsConnectingDrive] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [driveConn, setDriveConn] = useState<DriveConnectionMetadata>({
    folderId: null,
    folderName: 'Bank',
    configFileId: null,
    connectedEmail: null,
    folderOwnerEmail: null,
    folderOwnerUid: null,
    targetAccountEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
    lastSyncedAt: null,
  });
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [legacyPlaintextFiles, setLegacyPlaintextFiles] = useState<LegacyPlaintextFile[]>([]);
  const [isMigratingLegacy, setIsMigratingLegacy] = useState<boolean>(false);
  const [pendingAccountSwitch, setPendingAccountSwitch] =
    useState<AccountSwitchSummary | null>(null);
  const [isMigratingAccountSwitch, setIsMigratingAccountSwitch] =
    useState<boolean>(false);
  const [accountSwitchProgress, setAccountSwitchProgress] = useState<string | null>(null);
  const [passwordRotationState, setPasswordRotationState] =
    useState<PasswordRotationState | null>(null);
  const [isChangingPassword, setIsChangingPassword] = useState<boolean>(false);
  const [passwordRotationProgress, setPasswordRotationProgress] = useState<string | null>(
    null
  );
  const [inactivityTimeoutMinutes, setInactivityTimeoutMinutes] = useState<number>(15);
  const [lockOnTabHide, setLockOnTabHide] = useState<boolean>(false);
  const [hasPendingUploads, setHasPendingUploads] = useState<boolean>(false);
  const [notices, setNotices] = useState<ToastNotice[]>([]);

  const pushNotice = useCallback(
    (type: ToastNotice['type'], message: string) => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setNotices((prev) => [...prev.slice(-1), { id, type, message }]);
      setTimeout(() => {
        setNotices((prev) => prev.filter((n) => n.id !== id));
      }, 4500);
    },
    []
  );

  const dismissNotice = useCallback((id: string) => {
    setNotices((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const getEffectiveAccessToken = useCallback((): string | null => {
    return injectedTokenRef.current ?? getDriveAccessToken();
  }, []);

  const getDriveClient = useCallback((): DriveApiClient | null => {
    const token = getEffectiveAccessToken();
    if (!token) return null;
    if (options?.driveClientFactory) {
      return options.driveClientFactory(() => getEffectiveAccessToken());
    }
    return new RealGoogleDriveClient(
      () => getEffectiveAccessToken(),
      () => {
        injectedTokenRef.current = null;
        invalidateAccessToken();
        setIsDriveAuthenticated(false);
        setSyncError('Google Drive session expired. Please reconnect.');
      }
    );
  }, [options, getEffectiveAccessToken]);

  const bankService = useMemo(
    () =>
      new BankService({
        store,
        session,
        getDriveClient,
        isOnline: () => (typeof navigator !== 'undefined' ? navigator.onLine : true),
      }),
    [store, session, getDriveClient]
  );

  const lockVault = useCallback(() => {
    lockEpochRef.current += 1;
    session.lock();
    setIsUnlocked(false);
    setRecommendPasswordUpgrade(false);
    setAccounts([]);
    setSelectedRecordId(null);
    setSearchQuery('');
    setAppliedSearchQuery('');
    setConflicts([]);
    setLegacyPlaintextFiles([]);
    setPendingAccountSwitch(null);
  }, [session]);

  const refreshMetadata = useCallback(async () => {
    const epochAtStart = lockEpochRef.current;
    const [config, envelopes, conn, settings, metas, rotationState] = await Promise.all([
      store.getVaultConfig(),
      store.getAllEnvelopes(),
      store.getDriveConnection(),
      store.getSettings(),
      store.getAllSyncMeta(),
      store.getPasswordRotationState(),
    ]);

    const deletedSet = new Set(metas.filter((m) => m.deleted).map((m) => m.recordId));
    const activeEnvelopes = envelopes.filter((e) => !deletedSet.has(e.recordId));
    const shouldDecrypt = session.isUnlocked && epochAtStart === lockEpochRef.current;
    const decrypted = shouldDecrypt ? await bankService.listDecryptedAccounts() : [];

    setIsInitialized(Boolean(config) || activeEnvelopes.length > 0);
    setTotalAccountCount(activeEnvelopes.length);
    setDriveConn({
      ...conn,
      targetAccountEmail: conn.targetAccountEmail ?? TARGET_GOOGLE_ACCOUNT_EMAIL,
    });
    setInactivityTimeoutMinutes(settings.inactivityTimeoutMinutes);
    setLockOnTabHide(Boolean(settings.lockOnTabHide));
    setPasswordRotationState(rotationState);
    setHasPendingUploads(
      metas.some(
        (m) =>
          m.syncStatus === 'pending_upload' ||
          m.syncStatus === 'pending_update' ||
          m.syncStatus === 'pending_delete'
      )
    );

    if (session.isUnlocked && epochAtStart === lockEpochRef.current) {
      setAccounts(decrypted);
    } else {
      setAccounts([]);
    }
  }, [store, session, bankService]);

  useEffect(() => {
    void refreshMetadata();
  }, [refreshMetadata]);

  useEffect(() => {
    if (options?.authConnector) return;
    const unsubscribe = initGoogleAuth((authState) => {
      const wasAuthed = authWasAuthenticatedRef.current;
      authWasAuthenticatedRef.current = authState.isAuthenticated;
      signedInUidRef.current = authState.userUid ?? null;
      setIsDriveAuthenticated(authState.isAuthenticated);
      if (wasAuthed && !authState.isAuthenticated) {
        lockVault();
      }
    });
    return unsubscribe;
  }, [options?.authConnector, lockVault]);

  // Inactivity lock timer
  const lastActivityRef = useRef<number>(Date.now());

  useEffect(() => {
    if (!isUnlocked) return;

    const resetTimer = () => {
      lastActivityRef.current = Date.now();
    };
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    for (const ev of events) {
      window.addEventListener(ev, resetTimer, { passive: true });
    }

    const interval = window.setInterval(() => {
      const elapsedMinutes = (Date.now() - lastActivityRef.current) / 60_000;
      if (inactivityTimeoutMinutes > 0 && elapsedMinutes >= inactivityTimeoutMinutes) {
        lockVault();
        pushNotice('info', 'Vault automatically locked due to inactivity.');
      }
    }, 15_000);

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, resetTimer);
      }
      window.clearInterval(interval);
    };
  }, [isUnlocked, inactivityTimeoutMinutes, lockVault, pushNotice]);

  // Optional auto-lock when tab/window loses visibility
  useEffect(() => {
    if (!isUnlocked || !lockOnTabHide || typeof document === 'undefined') return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lockVault();
        pushNotice('info', 'Vault locked automatically because the tab was hidden.');
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isUnlocked, lockOnTabHide, lockVault, pushNotice]);

  // Online / Offline listeners + auto-retry sync when returning online
  const syncNow = useCallback(async () => {
    if (!getEffectiveAccessToken()) {
      setSyncError('Connect Google Drive before synchronizing.');
      return null;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setSyncError('Device is offline. Changes remain queued locally.');
      return null;
    }
    const epochAtStart = lockEpochRef.current;
    setIsSyncing(true);
    setSyncError(null);
    try {
      const res = await bankService.syncWithDrive();
      const lockedMidSync = epochAtStart !== lockEpochRef.current && !session.isUnlocked;
      if (!lockedMidSync) {
        setLegacyPlaintextFiles(res.legacyPlaintextFiles);
      }
      if (res.adoptedRemoteConfig && session.isUnlocked) {
        lockVault();
        pushNotice(
          'info',
          'Loaded existing Google Drive vault configuration. Unlock with your existing master password.'
        );
      } else if (res.legacyPlaintextFiles.length > 0 && !lockedMidSync) {
        pushNotice(
          'warning',
          `Detected ${res.legacyPlaintextFiles.length} unencrypted legacy file(s) in Bank/. Review migration to encrypt safely.`
        );
      } else if (res.conflicts.length > 0) {
        if (session.isUnlocked && epochAtStart === lockEpochRef.current) {
          setConflicts(res.conflicts);
        }
        pushNotice(
          'warning',
          `${res.conflicts.length} sync conflict(s) require your review.`
        );
      } else if (res.errors.length > 0) {
        setSyncError(res.errors[0]);
        pushNotice('error', res.errors[0]);
      } else {
        pushNotice(
          'success',
          `Synchronized with Google Drive (${res.syncedCount} account${res.syncedCount === 1 ? '' : 's'}).`
        );
      }
      await refreshMetadata();
      return res;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Google Drive sync failed';
      setSyncError(message);
      pushNotice('error', message);
      return null;
    } finally {
      setIsSyncing(false);
    }
  }, [bankService, getEffectiveAccessToken, session, lockVault, pushNotice, refreshMetadata]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (getEffectiveAccessToken()) {
        void syncNow();
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [syncNow, getEffectiveAccessToken]);

  const setupVault = useCallback(
    async (masterPassword: string) => {
      const epochAtStart = lockEpochRef.current;
      await session.initializeVault(store, masterPassword);
      if (epochAtStart !== lockEpochRef.current) {
        session.lock();
        return;
      }
      setIsInitialized(true);
      setIsUnlocked(true);
      setRecommendPasswordUpgrade(false);
      lastActivityRef.current = Date.now();
      await refreshMetadata();
      pushNotice('success', 'Master password configured and vault unlocked.');
    },
    [session, store, refreshMetadata, pushNotice]
  );

  const unlockVault = useCallback(
    async (masterPassword: string) => {
      const epochAtStart = lockEpochRef.current;
      await session.unlockVault(store, masterPassword);
      if (epochAtStart !== lockEpochRef.current) {
        session.lock();
        return;
      }
      const needsUpgrade = masterPassword.length < MIN_MASTER_PASSWORD_LENGTH;
      setIsUnlocked(true);
      setRecommendPasswordUpgrade(needsUpgrade);
      lastActivityRef.current = Date.now();
      await refreshMetadata();
      if (needsUpgrade) {
        pushNotice(
          'warning',
          `Vault unlocked. Your current master password is under ${MIN_MASTER_PASSWORD_LENGTH} characters; consider updating it in Settings.`
        );
      } else {
        pushNotice('success', 'Vault unlocked.');
      }
    },
    [session, store, refreshMetadata, pushNotice]
  );

  const connectGoogleDrive = useCallback(
    async (loginHint: string = TARGET_GOOGLE_ACCOUNT_EMAIL) => {
      setIsConnectingDrive(true);
      setSyncError(null);
      try {
        const connector = options?.authConnector ?? signInWithGoogleDrive;
        const authRes = await connector(loginHint);
        injectedTokenRef.current = authRes.accessToken;
        signedInUidRef.current = authRes.userUid ?? null;
        authWasAuthenticatedRef.current = true;
        setIsDriveAuthenticated(true);

        const client = getDriveClient();
        if (!client) {
          throw new Error('Drive client initialization failed after sign-in');
        }

        const prevConn = await store.getDriveConnection();
        const summary = await bankService.inspectAccountSwitch({
          drive: client,
          signedInEmail: authRes.userEmail,
          signedInUid: authRes.userUid ?? null,
          previousConn: prevConn,
          targetAccountEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
        });

        if (summary.requiresConfirmation) {
          setPendingAccountSwitch(summary);
          pushNotice(
            'info',
            `Signed into ${authRes.userEmail ?? 'Google Drive'}. Confirm how to handle existing banking records before syncing.`
          );
          return;
        }

        const prevOwner =
          prevConn.folderOwnerEmail?.trim().toLowerCase() ??
          prevConn.connectedEmail?.trim().toLowerCase() ??
          null;
        const nextOwner = authRes.userEmail?.trim().toLowerCase() ?? null;
        const sameOwner = Boolean(prevOwner && nextOwner && prevOwner === nextOwner);

        await store.saveDriveConnection({
          ...prevConn,
          folderId: summary.targetFolderId,
          folderName: 'Bank',
          configFileId: summary.targetConfigFileId ?? null,
          connectedEmail: authRes.userEmail,
          folderOwnerEmail: authRes.userEmail,
          folderOwnerUid: authRes.userUid ?? prevConn.folderOwnerUid ?? null,
          targetAccountEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
          lastSyncedAt: sameOwner ? prevConn.lastSyncedAt : null,
        });
        await refreshMetadata();

        if (!isTargetGoogleAccount(authRes.userEmail)) {
          pushNotice(
            'warning',
            `Connected to ${authRes.userEmail ?? 'another account'} instead of target ${TARGET_GOOGLE_ACCOUNT_EMAIL}. Using this account's Bank folder.`
          );
        } else {
          pushNotice(
            'success',
            `Connected to ${authRes.userEmail} and verified Bank/ folder (${summary.targetFolderId}).`
          );
        }
        await syncNow();
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to connect Google Drive';
        setSyncError(message);
        pushNotice('error', message);
        throw err;
      } finally {
        setIsConnectingDrive(false);
      }
    },
    [options?.authConnector, getDriveClient, bankService, store, refreshMetadata, pushNotice, syncNow]
  );

  const confirmAccountSwitchMigration = useCallback(
    async (
      mode: 'migrate_to_target' | 'use_target_only'
    ): Promise<AccountSwitchMigrationResult> => {
      if (!pendingAccountSwitch) {
        throw new Error('No pending Google Drive account switch found.');
      }
      const client = getDriveClient();
      if (!client) {
        throw new Error('Google Drive session is not active. Please sign in again.');
      }

      setIsMigratingAccountSwitch(true);
      setAccountSwitchProgress('Saving encrypted backup before switching accounts…');
      setSyncError(null);
      try {
        const result = await bankService.executeAccountSwitchMigration({
          drive: client,
          summary: pendingAccountSwitch,
          signedInUid: signedInUidRef.current,
          mode,
          onProgress: (stage) => setAccountSwitchProgress(stage),
        });
        const signedInEmail = pendingAccountSwitch.signedInEmail;
        const matchedTarget = pendingAccountSwitch.isTargetAccountMatch;
        setPendingAccountSwitch(null);
        if (!session.isUnlocked) {
          lockVault();
        }
        await refreshMetadata();
        if (mode === 'migrate_to_target') {
          pushNotice(
            matchedTarget ? 'success' : 'warning',
            `Migrated & verified ${result.verifiedCount} encrypted record(s) in ${signedInEmail ?? 'selected account'} Bank/. Previous Drive data was left untouched.`
          );
        } else {
          pushNotice(
            'info',
            `Switched to ${signedInEmail ?? 'target account'} Bank/ vault. Encrypted local backups were preserved.`
          );
        }
        return result;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Account switch migration failed';
        setSyncError(message);
        pushNotice('error', message);
        throw err;
      } finally {
        setIsMigratingAccountSwitch(false);
        setAccountSwitchProgress(null);
      }
    },
    [pendingAccountSwitch, getDriveClient, bankService, session, lockVault, refreshMetadata, pushNotice]
  );

  const cancelAccountSwitch = useCallback(async () => {
    setPendingAccountSwitch(null);
    setAccountSwitchProgress(null);
    injectedTokenRef.current = null;
    signedInUidRef.current = null;
    authWasAuthenticatedRef.current = false;
    if (options?.authDisconnector) {
      await options.authDisconnector();
    } else {
      await disconnectGoogleDrive();
    }
    setIsDriveAuthenticated(false);
    await refreshMetadata();
    pushNotice(
      'info',
      'Google account switch cancelled. Your previous vault records and connection were left intact.'
    );
  }, [options, refreshMetadata, pushNotice]);

  const disconnectDrive = useCallback(async () => {
    injectedTokenRef.current = null;
    signedInUidRef.current = null;
    authWasAuthenticatedRef.current = false;

    let revokeResult: DisconnectDriveResult | void;
    if (options?.authDisconnector) {
      revokeResult = await options.authDisconnector();
    } else {
      revokeResult = await disconnectGoogleDrive();
    }

    lockVault();
    setIsDriveAuthenticated(false);
    setSyncError(null);
    const prevConn = await store.getDriveConnection();
    await store.saveDriveConnection({
      ...prevConn,
      connectedEmail: null,
    });
    await refreshMetadata();

    if (revokeResult && typeof revokeResult === 'object' && !revokeResult.revoked && revokeResult.revocationError) {
      pushNotice(
        'warning',
        `Disconnected locally and locked vault. Remote token revocation was not confirmed (${revokeResult.revocationError})`
      );
    } else {
      pushNotice(
        'info',
        'Disconnected from Google Drive and locked vault. Local encrypted cache retained.'
      );
    }
  }, [options, lockVault, store, refreshMetadata, pushNotice]);

  const createAccount = useCallback(
    async (values: BankAccountFormValues): Promise<SaveOutcome> => {
      const epochAtStart = lockEpochRef.current;
      const outcome = await bankService.createBankAccount(values);
      if (epochAtStart !== lockEpochRef.current || !session.isUnlocked) {
        return outcome;
      }
      if (outcome.conflict) {
        setConflicts((prev) => [...prev, outcome.conflict!]);
      }
      await refreshMetadata();
      if (epochAtStart === lockEpochRef.current && session.isUnlocked) {
        setSelectedRecordId(outcome.record.recordId);
      }
      if (outcome.cloudSynced) {
        pushNotice('success', 'Account encrypted and saved to Google Drive Bank folder.');
      } else if (outcome.cloudError) {
        pushNotice(
          'warning',
          `Saved locally in encrypted cache. Cloud upload pending: ${outcome.cloudError}`
        );
      } else {
        pushNotice(
          'info',
          'Account encrypted and saved locally. Pending Google Drive upload.'
        );
      }
      return outcome;
    },
    [bankService, session, refreshMetadata, pushNotice]
  );

  const updateField = useCallback(
    async <K extends EditableFieldKey>(
      recordId: string,
      field: K,
      value: BankAccountFormValues[K]
    ): Promise<SaveOutcome> => {
      const epochAtStart = lockEpochRef.current;
      const outcome = await bankService.updateBankField(recordId, field, value);
      if (epochAtStart !== lockEpochRef.current || !session.isUnlocked) {
        return outcome;
      }
      if (outcome.conflict) {
        setConflicts((prev) => [...prev, outcome.conflict!]);
        pushNotice('warning', 'Conflict detected on Google Drive. Please review versions.');
      } else if (outcome.cloudSynced) {
        pushNotice('success', 'Field updated and encrypted JSON refreshed on Google Drive.');
      } else {
        pushNotice(
          'info',
          'Field updated locally in encrypted cache. Cloud sync pending.'
        );
      }
      await refreshMetadata();
      return outcome;
    },
    [bankService, session, refreshMetadata, pushNotice]
  );

  const updateAccount = useCallback(
    async (recordId: string, values: BankAccountFormValues): Promise<SaveOutcome> => {
      const epochAtStart = lockEpochRef.current;
      const outcome = await bankService.updateBankAccount(recordId, values);
      if (epochAtStart !== lockEpochRef.current || !session.isUnlocked) {
        return outcome;
      }
      if (outcome.conflict) {
        setConflicts((prev) => [...prev, outcome.conflict!]);
        pushNotice('warning', 'Conflict detected on Google Drive. Please review versions.');
      } else if (outcome.cloudSynced) {
        pushNotice('success', 'Account updated and synced to Google Drive.');
      } else {
        pushNotice('info', 'Account updated locally. Cloud sync pending.');
      }
      await refreshMetadata();
      return outcome;
    },
    [bankService, session, refreshMetadata, pushNotice]
  );

  const deleteAccount = useCallback(
    async (recordId: string) => {
      const res = await bankService.deleteBankAccount(recordId);
      if (selectedRecordId === recordId) {
        setSelectedRecordId(null);
      }
      await refreshMetadata();
      if (res.cloudDeleted) {
        pushNotice('success', 'Bank account deleted locally and from Google Drive.');
      } else if (res.error) {
        pushNotice('warning', `Deleted locally. Drive deletion queued: ${res.error}`);
      } else {
        pushNotice('info', 'Bank account deleted from local encrypted vault.');
      }
    },
    [bankService, selectedRecordId, refreshMetadata, pushNotice]
  );

  const resolveConflictItem = useCallback(
    async (
      conflict: ConflictItem,
      choice: 'keep_local' | 'keep_remote' | 'use_merged'
    ) => {
      await bankService.resolveConflict(conflict, choice);
      setConflicts((prev) => prev.filter((c) => c.recordId !== conflict.recordId));
      await refreshMetadata();
      pushNotice('success', 'Sync conflict resolved.');
    },
    [bankService, refreshMetadata, pushNotice]
  );

  const migrateLegacyFiles = useCallback(
    async (migrationOptions?: { deleteOriginals?: boolean }): Promise<LegacyMigrationResult> => {
      setIsMigratingLegacy(true);
      try {
        const outcome = await bankService.migrateLegacyPlaintextFiles(
          legacyPlaintextFiles,
          migrationOptions
        );
        const failedNames = new Set(outcome.failed.map((f) => f.fileName));
        if (migrationOptions?.deleteOriginals === false) {
          setLegacyPlaintextFiles((prev) => prev.filter((f) => failedNames.has(f.fileName)));
        } else {
          setLegacyPlaintextFiles((prev) => prev.filter((f) => failedNames.has(f.fileName)));
        }
        await refreshMetadata();
        if (outcome.failed.length === 0) {
          pushNotice(
            'success',
            `Encrypted and verified ${outcome.migratedCount} legacy record(s) in Google Drive.`
          );
        } else {
          pushNotice(
            'warning',
            `Encrypted ${outcome.migratedCount} record(s); ${outcome.failed.length} failed and backups preserved.`
          );
        }
        return outcome;
      } finally {
        setIsMigratingLegacy(false);
      }
    },
    [bankService, legacyPlaintextFiles, refreshMetadata, pushNotice]
  );

  const exportEncryptedLegacyZip = useCallback(async (): Promise<Blob> => {
    const blob = await bankService.exportEncryptedLegacyRecordsZip(legacyPlaintextFiles);
    pushNotice('success', 'Encrypted legacy backup ZIP generated.');
    return blob;
  }, [bankService, legacyPlaintextFiles, pushNotice]);

  const exportZip = useCallback(async (): Promise<Blob> => {
    const blob = await exportBankZip(store);
    pushNotice('success', 'Encrypted Bank.zip archive generated.');
    return blob;
  }, [store, pushNotice]);

  const inspectImportZip = useCallback(
    async (file: File): Promise<ParsedImportZip> => {
      return parseAndValidateImportZip(file, store);
    },
    [store]
  );

  const commitImportZip = useCallback(
    async (
      parsed: ParsedImportZip,
      resolutions: Record<string, 'keep_existing' | 'use_imported'>
    ) => {
      const summary = await applyImportZip(parsed, store, resolutions);
      await refreshMetadata();
      pushNotice(
        'success',
        `Imported ${summary.imported} encrypted record(s)${summary.skipped > 0 ? `, kept ${summary.skipped} existing` : ''}.`
      );
      return summary;
    },
    [store, refreshMetadata, pushNotice]
  );

  const updateInactivityTimeout = useCallback(
    async (minutes: number) => {
      await store.saveSettings({ inactivityTimeoutMinutes: minutes, lockOnTabHide });
      setInactivityTimeoutMinutes(minutes);
      pushNotice('success', `Auto-lock timeout set to ${minutes} minutes.`);
    },
    [store, lockOnTabHide, pushNotice]
  );

  const updateLockOnTabHide = useCallback(
    async (enabled: boolean) => {
      await store.saveSettings({ inactivityTimeoutMinutes, lockOnTabHide: enabled });
      setLockOnTabHide(enabled);
      pushNotice(
        'success',
        enabled
          ? 'Vault will now auto-lock when this tab is hidden.'
          : 'Auto-lock on tab hide disabled.'
      );
    },
    [store, inactivityTimeoutMinutes, pushNotice]
  );

  const updateSearchQuery = useCallback((query: string) => {
    setSearchQuery(query);
    setAppliedSearchQuery(query);
    setShowAllAccounts(!query.trim());
  }, []);

  const runSearch = useCallback((query: string) => {
    setSearchQuery(query);
    setAppliedSearchQuery(query);
    setShowAllAccounts(!query.trim());
  }, []);

  const viewAllBanks = useCallback(() => {
    setSearchQuery('');
    setAppliedSearchQuery('');
    setShowAllAccounts(true);
  }, []);

  const filteredAccounts = useMemo(() => {
    const activeQuery = (appliedSearchQuery || searchQuery).trim();
    if (showAllAccounts && !activeQuery) {
      return accounts;
    }
    return accounts.filter((item) =>
      matchesBankSearch(item.record, activeQuery)
    );
  }, [accounts, appliedSearchQuery, searchQuery, showAllAccounts]);

  const searchSuggestions = useMemo(
    () => (isUnlocked ? rankBankSuggestions(accounts, searchQuery) : []),
    [accounts, isUnlocked, searchQuery]
  );

  const selectedAccount = useMemo(
    () => accounts.find((a) => a.record.recordId === selectedRecordId) ?? null,
    [accounts, selectedRecordId]
  );

  const globalSyncStatus: GlobalSyncStatus = useMemo(() => {
    if (!isOnline) return 'offline';
    if (isConnectingDrive) return 'connecting';
    if (conflicts.length > 0) return 'conflict_detected';
    if (isSyncing) return 'syncing';
    if (!isDriveAuthenticated || !driveConn.folderId) return 'drive_not_connected';
    if (syncError) return 'sync_failed';
    if (hasPendingUploads) return 'pending_upload';
    if (driveConn.lastSyncedAt) return 'synced';
    return 'connected';
  }, [
    isOnline,
    isConnectingDrive,
    conflicts.length,
    isSyncing,
    isDriveAuthenticated,
    driveConn.folderId,
    driveConn.lastSyncedAt,
    syncError,
    hasPendingUploads,
  ]);

  const changeMasterPassword = useCallback(
    async (params: {
      currentPassword: string;
      newPassword: string;
      confirmNewPassword: string;
    }): Promise<ChangeMasterPasswordResult> => {
      setIsChangingPassword(true);
      setPasswordRotationProgress('Validating current master password…');
      try {
        const res = await bankService.changeMasterPassword({
          ...params,
          onProgress: (stage) => setPasswordRotationProgress(stage),
        });
        setIsUnlocked(true);
        setRecommendPasswordUpgrade(false);
        lastActivityRef.current = Date.now();
        await refreshMetadata();
        pushNotice(
          'success',
          `Master password updated and verified across ${res.verifiedCount} encrypted record(s)${res.cloudUpdated ? ' and Google Drive' : ''}.`
        );
        return res;
      } catch (err) {
        if (err instanceof PasswordRotationInterruptedError) {
          lockVault();
        }
        await refreshMetadata();
        const message =
          err instanceof Error ? err.message : 'Unable to change master password';
        pushNotice('error', message);
        throw err;
      } finally {
        setIsChangingPassword(false);
        setPasswordRotationProgress(null);
      }
    },
    [bankService, lockVault, refreshMetadata, pushNotice]
  );

  const resumePasswordRotation = useCallback(
    async (newPassword: string): Promise<ChangeMasterPasswordResult> => {
      setIsChangingPassword(true);
      setPasswordRotationProgress('Resuming master password migration…');
      try {
        const res = await bankService.resumePasswordRotation(newPassword, (stage) =>
          setPasswordRotationProgress(stage)
        );
        setIsUnlocked(true);
        setRecommendPasswordUpgrade(newPassword.length < MIN_MASTER_PASSWORD_LENGTH);
        lastActivityRef.current = Date.now();
        await refreshMetadata();
        pushNotice(
          'success',
          `Migration completed and verified across ${res.verifiedCount} record(s).`
        );
        return res;
      } catch (err) {
        await refreshMetadata();
        const message =
          err instanceof Error ? err.message : 'Unable to resume password migration';
        pushNotice('error', message);
        throw err;
      } finally {
        setIsChangingPassword(false);
        setPasswordRotationProgress(null);
      }
    },
    [bankService, refreshMetadata, pushNotice]
  );

  const rollbackPasswordRotation = useCallback(
    async (oldPassword: string): Promise<{ restoredCount: number }> => {
      setIsChangingPassword(true);
      setPasswordRotationProgress('Rolling back to previous master password…');
      try {
        const res = await bankService.rollbackPasswordRotation(oldPassword, (stage) =>
          setPasswordRotationProgress(stage)
        );
        setIsUnlocked(true);
        setRecommendPasswordUpgrade(oldPassword.length < MIN_MASTER_PASSWORD_LENGTH);
        lastActivityRef.current = Date.now();
        await refreshMetadata();
        pushNotice(
          'info',
          `Rolled back cleanly and restored ${res.restoredCount} encrypted record(s).`
        );
        return res;
      } catch (err) {
        await refreshMetadata();
        const message =
          err instanceof Error ? err.message : 'Unable to roll back password migration';
        pushNotice('error', message);
        throw err;
      } finally {
        setIsChangingPassword(false);
        setPasswordRotationProgress(null);
      }
    },
    [bankService, refreshMetadata, pushNotice]
  );

  const isTargetAccountMismatch = Boolean(
    isDriveAuthenticated &&
      driveConn.connectedEmail &&
      !isTargetGoogleAccount(driveConn.connectedEmail)
  );

  return {
    isInitialized,
    isUnlocked,
    recommendPasswordUpgrade,
    accounts,
    filteredAccounts,
    selectedAccount,
    selectedRecordId,
    setSelectedRecordId,
    totalAccountCount,
    searchQuery,
    setSearchQuery: updateSearchQuery,
    appliedSearchQuery,
    searchSuggestions,
    showAllAccounts,
    runSearch,
    viewAllBanks,
    isOnline,
    isDriveAuthenticated,
    isConnectingDrive,
    isSyncing,
    syncError,
    driveConn,
    targetAccountEmail: TARGET_GOOGLE_ACCOUNT_EMAIL,
    isTargetAccountMismatch,
    pendingAccountSwitch,
    isMigratingAccountSwitch,
    accountSwitchProgress,
    confirmAccountSwitchMigration,
    cancelAccountSwitch,
    globalSyncStatus,
    conflicts,
    legacyPlaintextFiles,
    isMigratingLegacy,
    migrateLegacyFiles,
    exportEncryptedLegacyZip,
    passwordRotationState,
    isChangingPassword,
    passwordRotationProgress,
    changeMasterPassword,
    resumePasswordRotation,
    rollbackPasswordRotation,
    inactivityTimeoutMinutes,
    updateInactivityTimeout,
    lockOnTabHide,
    updateLockOnTabHide,
    notices,
    dismissNotice,
    pushNotice,
    setupVault,
    unlockVault,
    lockVault,
    connectGoogleDrive,
    disconnectDrive,
    syncNow,
    createAccount,
    updateField,
    updateAccount,
    deleteAccount,
    resolveConflictItem,
    exportZip,
    inspectImportZip,
    commitImportZip,
  };
}
