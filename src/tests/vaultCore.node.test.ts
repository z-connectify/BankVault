import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createKeyCache,
  decryptEnvelope,
  encryptJsonPayload,
  generateOpaqueRecordId,
} from '../services/cryptoService';
import { bankAccountFormSchema } from '../schemas/bankSchema';
import {
  maskAccountNumber,
  maskCustomerId,
  matchesBankSearch,
  sanitizeZipEntryName,
} from '../utils/masking';
import { attemptThreeWayFieldMerge } from '../services/vaultService';
import type { BankAccountRecord } from '../types/vault';

const SAMPLE_RECORD: BankAccountRecord = {
  recordId: 'rec_00112233445566778899aabb',
  bankName: 'State Bank of India',
  bankUrl: 'https://retail.onlinesbi.sbi',
  bankLogo: '',
  accountNumber: '00001234567890',
  accountType: 'Savings',
  customerId: '00998877',
  ifscCode: 'SBIN0001234',
  userId: 'sbi_prime_user',
  loginPassword: 'Login#Pass123!',
  transactionPassword: 'Txn#Pass456!',
  cardNumber: '4532012345678901',
  cardCvv: '742',
  cardPin: '9510',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  version: 1,
};

test('AES-256-GCM encryption and decryption preserves leading zeros and rejects tampering', async () => {
  const envelope = await encryptJsonPayload(
    SAMPLE_RECORD,
    'MasterVault#2026!',
    SAMPLE_RECORD.recordId
  );

  assert.equal(envelope.formatVersion, 1);
  assert.equal(envelope.encryption.algorithm, 'AES-256-GCM');
  assert.equal(envelope.encryption.kdf, 'PBKDF2');
  assert.ok(!JSON.stringify(envelope).includes('00001234567890'));
  assert.ok(!JSON.stringify(envelope).includes('Login#Pass123!'));

  const decrypted = await decryptEnvelope<BankAccountRecord>(
    envelope,
    'MasterVault#2026!'
  );
  assert.equal(decrypted.accountNumber, '00001234567890');
  assert.equal(decrypted.customerId, '00998877');

  // Wrong password rejected
  await assert.rejects(
    decryptEnvelope(envelope, 'WrongPassword!'),
    /Decryption failed/
  );

  // Wrong password with shared KeyCache must NOT break subsequent decryption with correct password
  const sharedCache = createKeyCache();
  await assert.rejects(
    decryptEnvelope(envelope, 'WrongPassword!', sharedCache),
    /Decryption failed/
  );
  const decryptedAfterWrong = await decryptEnvelope<BankAccountRecord>(
    envelope,
    'MasterVault#2026!',
    sharedCache
  );
  assert.equal(decryptedAfterWrong.accountNumber, '00001234567890');

  // Tampered ciphertext rejected
  const tamperedCipher = {
    ...envelope,
    ciphertext:
      envelope.ciphertext.slice(0, -4) +
      (envelope.ciphertext.endsWith('AAAA') ? 'BBBB' : 'AAAA'),
  };
  await assert.rejects(
    decryptEnvelope(tamperedCipher, 'MasterVault#2026!'),
    /Decryption failed/
  );

  // Tampered recordId (AAD mismatch) rejected
  const tamperedId = {
    ...envelope,
    recordId: 'rec_ffffffffffffffffffffffff',
  };
  await assert.rejects(
    decryptEnvelope(tamperedId, 'MasterVault#2026!'),
    /Decryption failed/
  );
});

test('Opaque record IDs are unique and avoid leaking bank names', () => {
  const id1 = generateOpaqueRecordId();
  const id2 = generateOpaqueRecordId();
  assert.notEqual(id1, id2);
  assert.match(id1, /^rec_[0-9a-f]{24}$/);
});

test('Bank schema validates IFSC, debit card fields, safe URLs, and rejects SVG data URLs', () => {
  const valid = bankAccountFormSchema.safeParse({
    bankName: 'HDFC Bank',
    bankUrl: 'https://netbanking.hdfcbank.com',
    bankLogo: '',
    accountNumber: '00420012345',
    accountType: 'Current',
    customerId: '001122',
    ifscCode: 'hdfc0000123',
    userId: 'hdfc_user',
    loginPassword: 'Secret1!',
    transactionPassword: 'Secret2!',
    cardNumber: '4532 0123 4567 8901',
    cardCvv: '842',
    cardPin: '1357',
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.ifscCode, 'HDFC0000123');
    assert.equal(valid.data.accountNumber, '00420012345');
    assert.equal(valid.data.cardNumber, '4532012345678901');
  }

  const invalidCard = bankAccountFormSchema.safeParse({
    bankName: 'HDFC Bank',
    bankUrl: 'https://netbanking.hdfcbank.com',
    bankLogo: '',
    accountNumber: '00420012345',
    accountType: 'Current',
    customerId: '001122',
    ifscCode: 'HDFC0000123',
    userId: 'hdfc_user',
    loginPassword: 'Secret1!',
    transactionPassword: 'Secret2!',
    cardNumber: '123',
    cardCvv: '99',
    cardPin: '12',
  });
  assert.equal(invalidCard.success, false);

  const invalidSvg = bankAccountFormSchema.safeParse({
    bankName: 'HDFC Bank',
    bankUrl: 'https://netbanking.hdfcbank.com',
    bankLogo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    accountNumber: '00420012345',
    accountType: 'Current',
    customerId: '001122',
    ifscCode: 'HDFC0000123',
    userId: 'hdfc_user',
    loginPassword: 'Secret1!',
    transactionPassword: 'Secret2!',
    cardNumber: '',
    cardCvv: '',
    cardPin: '',
  });
  assert.equal(invalidSvg.success, false);
});

test('Search matches supported fields case-insensitively and masking hides secrets', () => {
  assert.equal(matchesBankSearch(SAMPLE_RECORD, 'state bank'), true);
  assert.equal(matchesBankSearch(SAMPLE_RECORD, '00001234567890'), true);
  assert.equal(matchesBankSearch(SAMPLE_RECORD, 'savings'), true);
  assert.equal(matchesBankSearch(SAMPLE_RECORD, '00998877'), true);
  assert.equal(matchesBankSearch(SAMPLE_RECORD, 'sbin0001234'), true);
  assert.equal(matchesBankSearch(SAMPLE_RECORD, 'SBI_PRIME_USER'), true);
  assert.equal(matchesBankSearch(SAMPLE_RECORD, '4532012345678901'), true);
  assert.equal(matchesBankSearch(SAMPLE_RECORD, '742'), false);
  assert.equal(matchesBankSearch(SAMPLE_RECORD, 'nonexistent'), false);

  assert.equal(maskAccountNumber('00001234567890').endsWith('7890'), true);
  assert.equal(maskAccountNumber('00001234567890').includes('0000123456'), false);
  assert.equal(maskCustomerId('00998877').endsWith('877'), true);
});

test('Three-way field merge combines non-overlapping edits and flags overlapping conflicts', () => {
  const localEdit: BankAccountRecord = {
    ...SAMPLE_RECORD,
    userId: 'new_local_user',
    updatedAt: '2026-01-02T00:00:00.000Z',
    version: 2,
  };
  const remoteEdit: BankAccountRecord = {
    ...SAMPLE_RECORD,
    ifscCode: 'SBIN0009999',
    updatedAt: '2026-01-02T00:01:00.000Z',
    version: 2,
  };

  const nonOverlapping = attemptThreeWayFieldMerge(
    SAMPLE_RECORD,
    localEdit,
    remoteEdit
  );
  assert.equal(nonOverlapping.canAutoMerge, true);
  assert.equal(nonOverlapping.merged?.userId, 'new_local_user');
  assert.equal(nonOverlapping.merged?.ifscCode, 'SBIN0009999');

  const conflictingRemote: BankAccountRecord = {
    ...SAMPLE_RECORD,
    userId: 'remote_different_user',
    updatedAt: '2026-01-02T00:02:00.000Z',
    version: 2,
  };
  const overlapping = attemptThreeWayFieldMerge(
    SAMPLE_RECORD,
    localEdit,
    conflictingRemote
  );
  assert.equal(overlapping.canAutoMerge, false);
  assert.equal(overlapping.merged, null);
});

test('ZIP path sanitizer rejects path traversal entries', () => {
  assert.equal(sanitizeZipEntryName('Bank/bank_rec_123.json'), true);
  assert.equal(sanitizeZipEntryName('../evil.json'), false);
  assert.equal(sanitizeZipEntryName('/etc/passwd'), false);
});
