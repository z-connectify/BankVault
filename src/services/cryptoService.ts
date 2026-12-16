import {
  encryptedEnvelopeSchema,
  MAX_MASTER_PASSWORD_LENGTH,
  MAX_PBKDF2_ITERATIONS,
  MIN_APPROVED_PBKDF2_ITERATIONS,
  MIN_CIPHERTEXT_TAG_BYTES,
  REQUIRED_NONCE_BYTES,
  REQUIRED_SALT_MAX_BYTES,
  REQUIRED_SALT_MIN_BYTES,
} from '@/src/schemas/bankSchema';
import type { EncryptedBankEnvelope } from '@/src/types/vault';

export const DEFAULT_PBKDF2_ITERATIONS = MIN_APPROVED_PBKDF2_ITERATIONS;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getCrypto(): Crypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    return globalThis.crypto;
  }
  throw new Error('Web Crypto API is unavailable in this environment');
}

export function validateApprovedKdfIterations(iterations: number): number {
  if (
    !Number.isInteger(iterations) ||
    iterations < MIN_APPROVED_PBKDF2_ITERATIONS ||
    iterations > MAX_PBKDF2_ITERATIONS
  ) {
    throw new Error(
      `Unsupported PBKDF2 iteration count: must be an integer between ${MIN_APPROVED_PBKDF2_ITERATIONS} and ${MAX_PBKDF2_ITERATIONS}.`
    );
  }
  return iterations;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateOpaqueRecordId(): string {
  const cryptoApi = getCrypto();
  const bytes = new Uint8Array(12);
  cryptoApi.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `rec_${hex}`;
}

export async function sha256Hex(input: string): Promise<string> {
  const cryptoApi = getCrypto();
  const data = textEncoder.encode(input);
  const digest = await cryptoApi.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function deriveAesKey(
  masterPassword: string,
  salt: Uint8Array,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  if (
    !masterPassword ||
    masterPassword.length < 1 ||
    masterPassword.length > MAX_MASTER_PASSWORD_LENGTH
  ) {
    throw new Error('Master password length is invalid for key derivation');
  }
  validateApprovedKdfIterations(iterations);
  if (
    salt.byteLength < REQUIRED_SALT_MIN_BYTES ||
    salt.byteLength > REQUIRED_SALT_MAX_BYTES
  ) {
    throw new Error(
      `Invalid PBKDF2 salt length (${salt.byteLength} bytes); expected ${REQUIRED_SALT_MIN_BYTES}-${REQUIRED_SALT_MAX_BYTES} bytes.`
    );
  }

  const cryptoApi = getCrypto();
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    textEncoder.encode(masterPassword),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  const saltBuffer = new Uint8Array(salt.byteLength);
  saltBuffer.set(salt);

  return cryptoApi.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function buildAdditionalData(formatVersion: number, recordId: string): Uint8Array {
  return textEncoder.encode(`vault-v${formatVersion}|${recordId}`);
}

export interface KeyCache {
  getOrDerive(
    masterPassword: string,
    saltBase64: string,
    iterations: number
  ): Promise<CryptoKey>;
  clear(): void;
}

export function createKeyCache(): KeyCache {
  const cache = new Map<string, CryptoKey>();
  const pepperBytes = new Uint8Array(16);
  getCrypto().getRandomValues(pepperBytes);
  let sessionPepper = bytesToBase64(pepperBytes);

  return {
    async getOrDerive(masterPassword: string, saltBase64: string, iterations: number) {
      validateApprovedKdfIterations(iterations);
      const cacheDigest = await sha256Hex(`${sessionPepper}:${masterPassword}`);
      const cacheKey = `${cacheDigest}:${iterations}:${saltBase64}`;
      const existing = cache.get(cacheKey);
      if (existing) {
        return existing;
      }
      const key = await deriveAesKey(masterPassword, base64ToBytes(saltBase64), iterations);
      cache.set(cacheKey, key);
      return key;
    },
    clear() {
      cache.clear();
      const nextPepper = new Uint8Array(16);
      getCrypto().getRandomValues(nextPepper);
      sessionPepper = bytesToBase64(nextPepper);
    },
  };
}

export async function encryptJsonPayload<T>(
  payload: T,
  masterPassword: string,
  recordId: string,
  options?: {
    iterations?: number;
    updatedAt?: string;
    keyCache?: KeyCache;
  }
): Promise<EncryptedBankEnvelope> {
  if (!/^[A-Za-z0-9_-]{4,128}$/.test(recordId)) {
    throw new Error('Invalid recordId for authenticated encryption');
  }
  const cryptoApi = getCrypto();
  const iterations = validateApprovedKdfIterations(
    options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS
  );
  const updatedAt = options?.updatedAt ?? new Date().toISOString();

  const salt = new Uint8Array(REQUIRED_SALT_MIN_BYTES);
  const nonce = new Uint8Array(REQUIRED_NONCE_BYTES);
  cryptoApi.getRandomValues(salt);
  cryptoApi.getRandomValues(nonce);

  const saltBase64 = bytesToBase64(salt);
  const key = options?.keyCache
    ? await options.keyCache.getOrDerive(masterPassword, saltBase64, iterations)
    : await deriveAesKey(masterPassword, salt, iterations);

  const plaintext = textEncoder.encode(JSON.stringify(payload));
  const aad = buildAdditionalData(1, recordId);

  const encryptedBuffer = await cryptoApi.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: nonce,
      additionalData: new Uint8Array(aad),
      tagLength: 128,
    },
    key,
    plaintext
  );

  return {
    formatVersion: 1,
    recordId,
    encryption: {
      algorithm: 'AES-256-GCM',
      kdf: 'PBKDF2',
      salt: saltBase64,
      nonce: bytesToBase64(nonce),
      iterations,
    },
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
    updatedAt,
  };
}

export async function decryptEnvelope<T>(
  rawEnvelope: unknown,
  masterPassword: string,
  keyCache?: KeyCache
): Promise<T> {
  const parsed = encryptedEnvelopeSchema.safeParse(rawEnvelope);
  if (!parsed.success) {
    throw new Error(
      `Invalid encrypted envelope format: ${parsed.error.issues[0]?.message ?? 'unknown schema error'}`
    );
  }
  if (
    !masterPassword ||
    masterPassword.length < 1 ||
    masterPassword.length > MAX_MASTER_PASSWORD_LENGTH
  ) {
    throw new Error('Master password is invalid');
  }

  const envelope = parsed.data;
  validateApprovedKdfIterations(envelope.encryption.iterations);

  const salt = base64ToBytes(envelope.encryption.salt);
  const nonce = base64ToBytes(envelope.encryption.nonce);
  const ciphertext = base64ToBytes(envelope.ciphertext);

  if (
    salt.byteLength < REQUIRED_SALT_MIN_BYTES ||
    salt.byteLength > REQUIRED_SALT_MAX_BYTES
  ) {
    throw new Error('Invalid encrypted envelope salt length');
  }
  if (nonce.byteLength !== REQUIRED_NONCE_BYTES) {
    throw new Error('Invalid AES-GCM nonce length');
  }
  if (ciphertext.byteLength <= MIN_CIPHERTEXT_TAG_BYTES) {
    throw new Error('Invalid or truncated AES-GCM ciphertext');
  }

  const cryptoApi = getCrypto();
  const key = keyCache
    ? await keyCache.getOrDerive(
        masterPassword,
        envelope.encryption.salt,
        envelope.encryption.iterations
      )
    : await deriveAesKey(
        masterPassword,
        salt,
        envelope.encryption.iterations
      );

  const aad = buildAdditionalData(envelope.formatVersion, envelope.recordId);

  try {
    const decryptedBuffer = await cryptoApi.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: new Uint8Array(nonce),
        additionalData: new Uint8Array(aad),
        tagLength: 128,
      },
      key,
      new Uint8Array(ciphertext)
    );

    const jsonText = textDecoder.decode(decryptedBuffer);
    return JSON.parse(jsonText) as T;
  } catch {
    throw new Error('Decryption failed: incorrect master password or tampered encrypted record');
  }
}
