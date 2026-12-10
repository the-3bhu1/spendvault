const FILE_FORMAT = 'spendvault-encrypted-backup';
const FORMAT_VERSION = 1;
const CODE_PREFIX = 'SV_ENC_';
const CODE_SUFFIX = '_END';
const ITERATIONS = 600_000;
const MAX_ITERATIONS = 10_000_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const AAD = new TextEncoder().encode(`${FILE_FORMAT}/${FORMAT_VERSION}`);

export const MIN_PASSPHRASE_LENGTH = 8;

export class WrongPassphraseError extends Error {
  constructor() {
    super('wrong passphrase');
    this.name = 'WrongPassphraseError';
  }
}

export class BrokenBackupError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'BrokenBackupError';
  }
}

interface Sealed {
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

const base64ToBytes = (b64: string): Uint8Array<ArrayBuffer> => {
  let binary: string;
  try {
    binary = atob(b64);
  } catch {
    throw new BrokenBackupError('not valid base64');
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
};

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function seal(plaintext: string, passphrase: string): Promise<Sealed> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveKey(passphrase, salt, ITERATIONS);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, new TextEncoder().encode(plaintext));
  return { iterations: ITERATIONS, salt: bytesToBase64(salt), iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(cipher)) };
}

async function open(sealed: Sealed, passphrase: string): Promise<string> {
  if (!Number.isInteger(sealed.iterations) || sealed.iterations < 1 || sealed.iterations > MAX_ITERATIONS) {
    throw new BrokenBackupError('bad iteration count');
  }
  const salt = base64ToBytes(sealed.salt);
  const iv = base64ToBytes(sealed.iv);
  const data = base64ToBytes(sealed.data);
  if (iv.length !== IV_BYTES || salt.length === 0) throw new BrokenBackupError('bad salt or iv');
  const key = await deriveKey(passphrase, salt, sealed.iterations);
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, data);
  } catch {
    throw new WrongPassphraseError();
  }
  return new TextDecoder().decode(plain);
}

export const isEncryptedBackupFile = (parsed: unknown): boolean =>
  typeof parsed === 'object' && parsed !== null && (parsed as { format?: unknown }).format === FILE_FORMAT;

export async function encryptBackupFile(json: string, passphrase: string): Promise<string> {
  const sealed = await seal(json, passphrase);
  return JSON.stringify({
    format: FILE_FORMAT,
    version: FORMAT_VERSION,
    kdf: 'PBKDF2-SHA256',
    cipher: 'AES-256-GCM',
    ...sealed,
  }, null, 2);
}

export async function decryptBackupFile(parsed: unknown, passphrase: string): Promise<string> {
  const p = parsed as Partial<Sealed> & { version?: unknown };
  if (p.version !== FORMAT_VERSION) throw new BrokenBackupError('made by a newer SpendVault');
  if (typeof p.iterations !== 'number' || typeof p.salt !== 'string' || typeof p.iv !== 'string' || typeof p.data !== 'string') {
    throw new BrokenBackupError('missing fields');
  }
  return open({ iterations: p.iterations, salt: p.salt, iv: p.iv, data: p.data }, passphrase);
}

export const isEncryptedBackupCode = (text: string): boolean => text.trim().startsWith(CODE_PREFIX);

export async function encryptBackupCode(text: string, passphrase: string): Promise<string> {
  const s = await seal(text, passphrase);
  return `${CODE_PREFIX}${FORMAT_VERSION}.${s.iterations}.${s.salt}.${s.iv}.${s.data}${CODE_SUFFIX}`;
}

export async function decryptBackupCode(text: string, passphrase: string): Promise<string> {
  const code = text.trim();
  if (!code.endsWith(CODE_SUFFIX)) throw new BrokenBackupError('the _END marker is missing');
  const [version, iterations, salt, iv, data, ...rest] = code.slice(CODE_PREFIX.length, -CODE_SUFFIX.length).split('.');
  if (rest.length || Number(version) !== FORMAT_VERSION || !salt || !iv || !data) throw new BrokenBackupError('incomplete code');
  return open({ iterations: Number(iterations), salt, iv, data }, passphrase);
}

export function describeDecryptError(e: unknown): string {
  if (e instanceof WrongPassphraseError) return 'That passphrase doesn’t open this backup.';
  if (e instanceof BrokenBackupError) return `This backup is damaged or incomplete (${e.message}).`;
  return 'Couldn’t open this backup. Try again.';
}
