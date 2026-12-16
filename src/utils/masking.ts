import type { BankAccountRecord } from '@/src/types/vault';

export function maskAccountNumber(accountNumber: string): string {
  const clean = accountNumber.trim();
  if (clean.length <= 4) {
    return '••••';
  }
  const last4 = clean.slice(-4);
  const maskedCount = Math.max(4, clean.length - 4);
  const groups = '•'.repeat(maskedCount).match(/.{1,4}/g)?.join(' ') ?? '••••';
  return `${groups} ${last4}`;
}

export function maskCustomerId(customerId: string): string {
  const clean = customerId.trim();
  if (clean.length <= 3) {
    return '•••••';
  }
  const visible = clean.slice(-3);
  return `${'•'.repeat(Math.max(4, clean.length - 3))}${visible}`;
}

export function maskSecret(value: string, fixedDots = 10): string {
  if (!value) return '—';
  return '•'.repeat(Math.min(14, Math.max(8, fixedDots)));
}

export function maskCardNumber(cardNumber: string): string {
  const clean = cardNumber.replace(/[\s-]+/g, '').trim();
  if (!clean) return '—';
  if (clean.length <= 4) {
    return '••••';
  }
  const last4 = clean.slice(-4);
  const maskedCount = Math.max(4, clean.length - 4);
  const groups = '•'.repeat(maskedCount).match(/.{1,4}/g)?.join(' ') ?? '••••';
  return `${groups} ${last4}`;
}

export function matchesBankSearch(record: BankAccountRecord, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;

  const fields = [
    record.bankName,
    record.accountNumber,
    record.accountType,
    record.customerId,
    record.ifscCode,
    record.userId,
    record.cardNumber ?? '',
  ];

  return fields.some((field) => field.toLowerCase().includes(query));
}

export function rankBankSuggestions<T extends { record: BankAccountRecord }>(
  items: T[],
  rawQuery: string,
  limit = 8
): T[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return [];

  const matched = items.filter((item) => matchesBankSearch(item.record, query));

  const scoreItem = (record: BankAccountRecord): number => {
    const bank = record.bankName.toLowerCase();
    const ifsc = record.ifscCode.toLowerCase();
    const acc = record.accountNumber.toLowerCase();
    const type = record.accountType.toLowerCase();
    if (bank.startsWith(query)) return 0;
    if (ifsc.startsWith(query) || acc.startsWith(query) || type.startsWith(query)) return 1;
    if (bank.split(/\s+/).some((w) => w.startsWith(query))) return 2;
    return 3;
  };

  return matched
    .sort((a, b) => {
      const diff = scoreItem(a.record) - scoreItem(b.record);
      if (diff !== 0) return diff;
      return a.record.bankName.localeCompare(b.record.bankName);
    })
    .slice(0, limit);
}

export function formatSyncTimestamp(iso: string | null): string {
  if (!iso) return 'Never';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Never';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function isHttpsPreferredWarning(url: string): boolean {
  try {
    return new URL(url).protocol === 'http:';
  } catch {
    return false;
  }
}

export function sanitizeZipEntryName(name: string): boolean {
  if (!name || name.includes('..') || name.startsWith('/') || name.startsWith('\\')) {
    return false;
  }
  if (name.includes('\0')) {
    return false;
  }
  return true;
}
