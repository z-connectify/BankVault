import { z } from 'zod';
import type { AccountType, EditableFieldKey } from '@/src/types/vault';

export const ACCOUNT_TYPES: readonly AccountType[] = [
  'Savings',
  'Current',
  'Salary',
  'Fixed Deposit',
  'Recurring Deposit',
  'Other',
] as const;

export const accountTypeSchema = z.enum([
  'Savings',
  'Current',
  'Salary',
  'Fixed Deposit',
  'Recurring Deposit',
  'Other',
]);

export function isSafeHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

export function isSafeImageDataUrl(value: string): boolean {
  // Explicitly disallow SVG or HTML data URLs to prevent active script payloads
  const safeRasterPrefix = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
  return safeRasterPrefix.test(value) && value.length <= 700_000;
}

export const bankNameSchema = z
  .string()
  .trim()
  .min(2, 'Bank name must be at least 2 characters')
  .max(120, 'Bank name must be 120 characters or fewer');

export const bankUrlSchema = z
  .string()
  .trim()
  .min(1, 'Bank URL is required')
  .refine((val) => isSafeHttpUrl(val), {
    message: 'Enter a valid URL starting with https:// or http://',
  });

export const bankLogoSchema = z
  .string()
  .trim()
  .refine(
    (val) => {
      if (val === '') return true;
      return isSafeHttpUrl(val) || isSafeImageDataUrl(val);
    },
    {
      message: 'Logo must be a valid https:// URL or a PNG/JPEG/WEBP/GIF image under 500 KB',
    }
  );

export const accountNumberSchema = z
  .string()
  .trim()
  .min(4, 'Account number must be at least 4 characters')
  .max(34, 'Account number must be 34 characters or fewer')
  .regex(/^[A-Za-z0-9-]+$/, 'Account number may only contain letters, numbers, and hyphens');

export const customerIdSchema = z
  .string()
  .trim()
  .min(2, 'Customer ID must be at least 2 characters')
  .max(64, 'Customer ID must be 64 characters or fewer');

export const ifscCodeSchema = z
  .string()
  .trim()
  .transform((val) => val.toUpperCase())
  .refine((val) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(val), {
    message: 'IFSC code must be 11 characters (e.g., SBIN0001234, 5th character must be 0)',
  });

export const userIdSchema = z
  .string()
  .trim()
  .min(2, 'User ID must be at least 2 characters')
  .max(100, 'User ID must be 100 characters or fewer');

export const loginPasswordSchema = z
  .string()
  .min(1, 'Login password is required')
  .max(256, 'Login password must be 256 characters or fewer');

export const transactionPasswordSchema = z
  .string()
  .min(1, 'Transaction password is required')
  .max(256, 'Transaction password must be 256 characters or fewer');

export const cardNumberSchema = z
  .string()
  .trim()
  .transform((val) => val.replace(/[\s-]+/g, ''))
  .refine((val) => val === '' || /^\d{12,19}$/.test(val), {
    message: 'Card number must be 12 to 19 digits (or leave blank)',
  });

export const cardCvvSchema = z
  .string()
  .trim()
  .refine((val) => val === '' || /^\d{3,4}$/.test(val), {
    message: 'Card CVV must be 3 or 4 digits (or leave blank)',
  });

export const cardPinSchema = z
  .string()
  .trim()
  .refine((val) => val === '' || /^\d{4,6}$/.test(val), {
    message: 'Card PIN must be 4 to 6 digits (or leave blank)',
  });

export const bankAccountFormSchema = z.object({
  bankName: bankNameSchema,
  bankUrl: bankUrlSchema,
  bankLogo: bankLogoSchema,
  accountNumber: accountNumberSchema,
  accountType: accountTypeSchema,
  customerId: customerIdSchema,
  ifscCode: ifscCodeSchema,
  userId: userIdSchema,
  loginPassword: loginPasswordSchema,
  transactionPassword: transactionPasswordSchema,
  cardNumber: cardNumberSchema,
  cardCvv: cardCvvSchema,
  cardPin: cardPinSchema,
});

export const fieldSchemas: Record<EditableFieldKey, z.ZodTypeAny> = {
  bankName: bankNameSchema,
  bankUrl: bankUrlSchema,
  bankLogo: bankLogoSchema,
  accountNumber: accountNumberSchema,
  accountType: accountTypeSchema,
  customerId: customerIdSchema,
  ifscCode: ifscCodeSchema,
  userId: userIdSchema,
  loginPassword: loginPasswordSchema,
  transactionPassword: transactionPasswordSchema,
  cardNumber: cardNumberSchema,
  cardCvv: cardCvvSchema,
  cardPin: cardPinSchema,
};

export const MIN_APPROVED_PBKDF2_ITERATIONS = 600_000;
export const MAX_PBKDF2_ITERATIONS = 5_000_000;
export const REQUIRED_SALT_MIN_BYTES = 16;
export const REQUIRED_SALT_MAX_BYTES = 64;
export const REQUIRED_NONCE_BYTES = 12;
export const MIN_CIPHERTEXT_TAG_BYTES = 16;
export const VERIFIER_RECORD_ID = 'vault_verifier';

export const MIN_MASTER_PASSWORD_LENGTH = 14;
export const RECOMMENDED_MASTER_PASSWORD_LENGTH = 16;
export const MAX_MASTER_PASSWORD_LENGTH = 256;

const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

export function getDecodedBase64ByteLength(value: string): number | null {
  if (!value || value.length % 4 !== 0 || !STRICT_BASE64_RE.test(value)) {
    return null;
  }
  try {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(value, 'base64').byteLength;
    }
    return atob(value).length;
  } catch {
    return null;
  }
}

export const decryptedBankRecordSchema = bankAccountFormSchema.extend({
  cardNumber: cardNumberSchema.optional().default(''),
  cardCvv: cardCvvSchema.optional().default(''),
  cardPin: cardPinSchema.optional().default(''),
  recordId: z
    .string()
    .min(4)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid recordId format')
    .refine((id) => id !== VERIFIER_RECORD_ID, 'Reserved recordId is invalid for bank accounts'),
  createdAt: z.string().min(10).refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid createdAt timestamp'),
  updatedAt: z.string().min(10).refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid updatedAt timestamp'),
  version: z.number().int().min(1),
  fieldTimestamps: z.record(z.string(), z.string()).optional(),
});

export const encryptedEnvelopeSchema = z.object({
  formatVersion: z.literal(1),
  recordId: z
    .string()
    .min(4)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/, 'Invalid recordId format'),
  encryption: z.object({
    algorithm: z.literal('AES-256-GCM'),
    kdf: z.literal('PBKDF2'),
    salt: z
      .string()
      .min(24)
      .refine((val) => {
        const len = getDecodedBase64ByteLength(val);
        return len !== null && len >= REQUIRED_SALT_MIN_BYTES && len <= REQUIRED_SALT_MAX_BYTES;
      }, `Salt must be valid base64 encoding ${REQUIRED_SALT_MIN_BYTES}-${REQUIRED_SALT_MAX_BYTES} bytes`),
    nonce: z
      .string()
      .min(16)
      .refine((val) => {
        const len = getDecodedBase64ByteLength(val);
        return len === REQUIRED_NONCE_BYTES;
      }, `AES-GCM nonce must be exactly ${REQUIRED_NONCE_BYTES} bytes`),
    iterations: z
      .number()
      .int()
      .min(
        MIN_APPROVED_PBKDF2_ITERATIONS,
        `KDF iterations must be at least ${MIN_APPROVED_PBKDF2_ITERATIONS}`
      )
      .max(MAX_PBKDF2_ITERATIONS, `KDF iterations must not exceed ${MAX_PBKDF2_ITERATIONS}`),
  }),
  ciphertext: z
    .string()
    .min(24)
    .refine((val) => {
      const len = getDecodedBase64ByteLength(val);
      return len !== null && len > MIN_CIPHERTEXT_TAG_BYTES;
    }, 'Ciphertext must include encrypted payload and 128-bit GCM tag'),
  updatedAt: z.string().min(10).refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid updatedAt timestamp'),
});

export const vaultConfigSchema = z.object({
  formatVersion: z.literal(1),
  schemaVersion: z.number().int().min(1).optional(),
  vaultId: z.string().min(4).max(128).regex(/^[A-Za-z0-9_-]+$/, 'Invalid vaultId format'),
  verifierEnvelope: encryptedEnvelopeSchema.refine(
    (env) => env.recordId === VERIFIER_RECORD_ID,
    'Verifier envelope must use reserved vault_verifier domain'
  ),
  tombstones: z.array(
    z.object({
      recordId: z.string().min(4).max(128).regex(/^[A-Za-z0-9_-]+$/),
      deletedAt: z.string().min(10).refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid tombstone timestamp'),
    })
  ),
  updatedAt: z.string().min(10).refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid updatedAt timestamp'),
  migration: z
    .object({
      status: z.literal('completed'),
      rotationId: z.string().min(4).max(128),
      migratedAt: z.string().min(10),
      recordCount: z.number().int().min(0),
    })
    .optional(),
});

export const masterPasswordSchema = z
  .string()
  .min(
    MIN_MASTER_PASSWORD_LENGTH,
    `Master password must be at least ${MIN_MASTER_PASSWORD_LENGTH} characters (16+ character passphrase recommended)`
  )
  .max(
    MAX_MASTER_PASSWORD_LENGTH,
    `Master password must be ${MAX_MASTER_PASSWORD_LENGTH} characters or fewer`
  )
  .refine((val) => val.trim().length > 0, {
    message: 'Master password cannot consist only of whitespace',
  });

export const existingUnlockPasswordSchema = z
  .string()
  .min(1, 'Enter your master password')
  .max(
    MAX_MASTER_PASSWORD_LENGTH,
    `Master password must be ${MAX_MASTER_PASSWORD_LENGTH} characters or fewer`
  );
