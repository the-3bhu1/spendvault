import { beforeEach, describe, expect, it, vi } from 'vitest';
import { hashPin, isLegacyPinHash, sha256Hex, verifyPin } from './pinHash';
import { clearPinFailures, formatLockWait, pinLockRemainingMs, recordPinFailure } from './pinLockout';
import {
  BrokenBackupError, WrongPassphraseError, decryptBackupCode, decryptBackupFile, encryptBackupCode,
  encryptBackupFile, isEncryptedBackupCode, isEncryptedBackupFile,
} from './backupCrypto';
import { prepareRestore, validateBackup } from './backupRestore';
import { expandPayload, minifyPayload } from './backupCodec';

const memoryStorage = () => {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
};

describe('PIN hashing', () => {
  it('salts every hash and verifies the PIN it was made from', async () => {
    const a = await hashPin('1234');
    const b = await hashPin('1234');
    expect(a).not.toBe(b);
    expect(a.startsWith('pbkdf2-sha256$')).toBe(true);
    expect(await verifyPin('1234', a)).toBe(true);
    expect(await verifyPin('4321', a)).toBe(false);
  });

  it('still opens a PIN saved as plain SHA-256 by older builds, and flags it for upgrade', async () => {
    const legacy = await sha256Hex('0000');
    expect(isLegacyPinHash(legacy)).toBe(true);
    expect(await verifyPin('0000', legacy)).toBe(true);
    expect(await verifyPin('0001', legacy)).toBe(false);
    expect(isLegacyPinHash(await hashPin('0000'))).toBe(false);
  });

  it('rejects a missing or mangled hash', async () => {
    expect(await verifyPin('1234', undefined)).toBe(false);
    expect(await verifyPin('1234', 'pbkdf2-sha256$abc$$')).toBe(false);
  });
});

describe('PIN lockout', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
  });

  it('allows five wrong PINs, then locks for 30s and doubles from there', () => {
    const now = 1_000_000;
    for (let i = 0; i < 4; i++) expect(recordPinFailure(now)).toBe(0);
    expect(recordPinFailure(now)).toBe(30_000);
    expect(pinLockRemainingMs(now + 10_000)).toBe(20_000);
    expect(recordPinFailure(now)).toBe(60_000);
    expect(recordPinFailure(now)).toBe(120_000);
  });

  it('never locks for more than 15 minutes', () => {
    let last = 0;
    for (let i = 0; i < 20; i++) last = recordPinFailure(0);
    expect(last).toBe(15 * 60_000);
  });

  it('a correct PIN clears the count', () => {
    for (let i = 0; i < 6; i++) recordPinFailure(0);
    clearPinFailures();
    expect(pinLockRemainingMs(0)).toBe(0);
    expect(recordPinFailure(0)).toBe(0);
  });

  it('formats the wait', () => {
    expect(formatLockWait(29_100)).toBe('30s');
    expect(formatLockWait(60_000)).toBe('1m');
    expect(formatLockWait(90_000)).toBe('1m 30s');
  });
});

describe('encrypted backup files', () => {
  const payload = JSON.stringify({ accounts: [{ id: 'a', name: 'HDFC', type: 'credit_card', cardDetails: { cardNumber: '4111111111111111' } }], transactions: [] });

  it('round-trips with the right passphrase and hides the contents', async () => {
    const file = await encryptBackupFile(payload, 'correct horse');
    expect(file).not.toContain('4111111111111111');
    expect(file).not.toContain('HDFC');
    const parsed = JSON.parse(file);
    expect(isEncryptedBackupFile(parsed)).toBe(true);
    expect(await decryptBackupFile(parsed, 'correct horse')).toBe(payload);
  }, 20_000);

  it('refuses the wrong passphrase', async () => {
    const parsed = JSON.parse(await encryptBackupFile(payload, 'correct horse'));
    await expect(decryptBackupFile(parsed, 'wrong horse')).rejects.toBeInstanceOf(WrongPassphraseError);
  }, 20_000);

  it('refuses a file whose ciphertext was altered', async () => {
    const parsed = JSON.parse(await encryptBackupFile(payload, 'correct horse'));
    const bytes = atob(parsed.data);
    parsed.data = btoa(String.fromCharCode(bytes.charCodeAt(0) ^ 1) + bytes.slice(1));
    await expect(decryptBackupFile(parsed, 'correct horse')).rejects.toBeInstanceOf(WrongPassphraseError);
  }, 20_000);

  it('reports a file from a newer format as broken, not as a wrong passphrase', async () => {
    const parsed = JSON.parse(await encryptBackupFile(payload, 'correct horse'));
    await expect(decryptBackupFile({ ...parsed, version: 2 }, 'correct horse')).rejects.toBeInstanceOf(BrokenBackupError);
  }, 20_000);

  it('leaves a plain backup recognisably plain', () => {
    expect(isEncryptedBackupFile(JSON.parse(payload))).toBe(false);
  });
});

describe('encrypted clipboard codes', () => {
  it('round-trips and is told apart from the older codes', async () => {
    const code = await encryptBackupCode('{"A":[],"T":[]}', 'correct horse');
    expect(isEncryptedBackupCode(code)).toBe(true);
    expect(isEncryptedBackupCode('SV_ULTRA_e30=_END')).toBe(false);
    expect(await decryptBackupCode(code, 'correct horse')).toBe('{"A":[],"T":[]}');
  }, 20_000);

  it('says a code cut short is broken', async () => {
    const code = await encryptBackupCode('{}', 'correct horse');
    await expect(decryptBackupCode(code.slice(0, -4), 'correct horse')).rejects.toBeInstanceOf(BrokenBackupError);
  }, 20_000);
});

describe('restoring a backup', () => {
  const user = { id: 'default', name: 'Me', pinHash: 'x', recoveryKeyHash: 'y', biometricsEnabled: true, aiSmsFilter: true, aiAssistant: true };
  const backup = { user, accounts: [], transactions: [] };

  it('keeps the lock and choices from an encrypted backup', () => {
    const { data, lockDropped } = prepareRestore(backup, true);
    expect(lockDropped).toBe(false);
    expect(data.user).toEqual(user);
  });

  it('drops the lock and AI consents from a plain backup', () => {
    const { data, lockDropped } = prepareRestore(backup, false);
    expect(lockDropped).toBe(true);
    expect(data.user).toEqual({ id: 'default', name: 'Me', biometricsEnabled: false, aiSmsFilter: false, aiAssistant: false });
  });

  it('accepts a well-formed backup and rejects wrong types', () => {
    const tx = { id: 't1', amount: 10, date: '2026-12-01', type: 'expense' };
    const acc = { id: 'a1', name: 'Cash', type: 'cash' };
    expect(validateBackup({ accounts: [acc], transactions: [tx] })).toBeNull();
    expect(validateBackup({ accounts: [{ ...acc, name: 42 }], transactions: [tx] })).not.toBeNull();
    expect(validateBackup({ accounts: [acc], transactions: [{ ...tx, amount: '10' }] })).not.toBeNull();
    expect(validateBackup({ accounts: [acc], transactions: [tx], debts: {} })).not.toBeNull();
    expect(validateBackup({ accounts: [acc], transactions: [tx], user: 'me' })).not.toBeNull();
    expect(validateBackup([])).not.toBeNull();
  });
});

describe('backup codec', () => {
  it('does not let a __proto__ key change an object prototype', () => {
    const hostile = JSON.parse('{"A":[],"__proto__":{"polluted":true},"n":"x"}');
    const out = expandPayload(hostile);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect((out as { polluted?: boolean }).polluted).toBeUndefined();
    expect(out.name).toBe('x');
  });

  it('keeps keys that only look like built-in properties', () => {
    expect(minifyPayload({ toString: 'a', constructor: 'b' })).toEqual({ toString: 'a', constructor: 'b' });
    expect(expandPayload({ toString: 'a', constructor: 'b' })).toEqual({ toString: 'a', constructor: 'b' });
  });
});
