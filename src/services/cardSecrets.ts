import { Capacitor, registerPlugin } from '@capacitor/core';
import type { Account } from '../types';

// Card and bank details never reach storage in the clear, and CVVs and MPINs never reach a backup at all.
//
// In memory an account carries `cardDetails` in plaintext as before, so every screen reads it
// unchanged. At the storage boundary (FinanceContext's persist effect) the CVV is swapped for
// `cvvEnc` and the name, number and expiry for `detailsEnc`; on launch they are swapped back.
// Exports are built from memory: they keep the name, number and expiry in plaintext but drop the
// CVV and both ciphertexts (stripCardSecrets) — restoring one means typing CVVs in again.
//
// Android: AES-GCM under an Android Keystore key (CardSecretPlugin.kt) that can't leave the device
// and isn't in Auto Backup. Browser (development): WebCrypto AES-GCM with a non-extractable key kept
// in IndexedDB. The prefix says which made a ciphertext.

interface CardSecretPlugin {
  encrypt(o: { plaintext: string }): Promise<{ ciphertext: string }>;
  decrypt(o: { ciphertext: string }): Promise<{ plaintext: string }>;
  setSecureScreen(o: { secure: boolean }): Promise<void>;
}

const CardSecret = registerPlugin<CardSecretPlugin>('CardSecret');

const NATIVE = 'a1:';
const WEB = 'w1:';

const onAndroid = () => Capacitor.getPlatform() === 'android';

let secureScreenHolds = 0;

export const holdSecureScreen = (): (() => void) => {
  if (!onAndroid()) return () => {};
  if (secureScreenHolds++ === 0) CardSecret.setSecureScreen({ secure: true }).catch(() => {});
  let released = false;
  return () => {
    if (released) return;
    released = true;
    if (--secureScreenHolds === 0) CardSecret.setSecureScreen({ secure: false }).catch(() => {});
  };
};

// ---- browser fallback --------------------------------------------------------------------------

let webKey: Promise<CryptoKey> | null = null;

const idb = <T>(run: (store: IDBObjectStore) => IDBRequest<T>, mode: IDBTransactionMode): Promise<T> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open('spendvault-secrets', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const req = run(open.result.transaction('keys', mode).objectStore('keys'));
      req.onsuccess = () => { resolve(req.result); open.result.close(); };
      req.onerror = () => { reject(req.error); open.result.close(); };
    };
  });

const getWebKey = () => {
  webKey ??= (async () => {
    const saved = await idb<CryptoKey | undefined>(s => s.get('card'), 'readonly');
    if (saved) return saved;
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    await idb(s => s.put(key, 'card'), 'readwrite');
    return key;
  })();
  webKey.catch(() => { webKey = null; });
  return webKey;
};

const toB64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const fromB64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// ---- cipher ------------------------------------------------------------------------------------

export const encryptSecret = async (plaintext: string): Promise<string> => {
  if (onAndroid()) return NATIVE + (await CardSecret.encrypt({ plaintext })).ciphertext;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await getWebKey(), new TextEncoder().encode(plaintext)));
  const sealed = new Uint8Array(iv.length + ct.length);
  sealed.set(iv);
  sealed.set(ct, iv.length);
  return WEB + toB64(sealed);
};

/** null when the ciphertext can't be opened here — another device's key, a reset Keystore, or the
 *  other platform's prefix. Callers keep the ciphertext untouched rather than dropping it. */
export const decryptSecret = async (ciphertext: string): Promise<string | null> => {
  try {
    if (ciphertext.startsWith(NATIVE) && onAndroid()) {
      return (await CardSecret.decrypt({ ciphertext: ciphertext.slice(NATIVE.length) })).plaintext;
    }
    if (ciphertext.startsWith(WEB) && !onAndroid()) {
      const sealed = fromB64(ciphertext.slice(WEB.length));
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12) }, await getWebKey(), sealed.slice(12));
      return new TextDecoder().decode(plain);
    }
  } catch { /* unreadable — fall through */ }
  return null;
};

// ---- the storage and export boundaries (pure) --------------------------------------------------

/*
 * Two kinds of saved details go through the same boundary, each a pair of one SECRET and a set of
 * DETAILS:
 *   - a card's `cardDetails`: the CVV, and the cardholder name, number and expiry (plus a gift
 *     card's PIN, which rides with its number: kept in backups, because a restored gift card
 *     without its PIN can't be spent);
 *   - a bank account's `bankDetails`: the MPIN, and the holder name, account number, IFSC,
 *     customer ID and notes.
 * The secret is sealed alone and never reaches a backup; the details are sealed together as
 * `detailsEnc` on the device and exported in plaintext, so a restore brings them back.
 */
interface SecretShape {
  key: 'cardDetails' | 'bankDetails';
  secret: string;
  secretEnc: string;
  fields: readonly string[];
}
const SHAPES: readonly SecretShape[] = [
  { key: 'cardDetails', secret: 'cvv', secretEnc: 'cvvEnc', fields: ['cardholderName', 'cardNumber', 'expiryMonth', 'expiryYear', 'pin'] },
  { key: 'bankDetails', secret: 'mpin', secretEnc: 'mpinEnc', fields: ['holderName', 'accountNumber', 'ifsc', 'customerId', 'notes'] },
];

type Bag = Record<string, unknown>;

const packDetails = (d: Bag, shape: SecretShape): string | null => {
  const picked: Bag = {};
  for (const f of shape.fields) if (d[f] !== undefined && d[f] !== '') picked[f] = d[f];
  return Object.keys(picked).length ? JSON.stringify(picked) : null;
};

const withoutDetails = (d: Bag, shape: SecretShape): Bag => {
  const rest = { ...d };
  for (const f of shape.fields) delete rest[f];
  return rest;
};

const sealBag = (d: Bag, shape: SecretShape, sealed: Map<string, string>, missing: Set<string>): Bag => {
  const secret = d[shape.secret] as string | undefined;
  const packed = packDetails(d, shape);
  if (!secret && !packed) return d;
  let out = d;
  if (secret) {
    // A stale ciphertext beside a plaintext secret is an older value: the plaintext wins.
    const { [shape.secret]: _plain, [shape.secretEnc]: _stale, ...rest } = out;
    const enc = sealed.get(secret);
    if (!enc) missing.add(secret);
    out = { ...rest, ...(enc ? { [shape.secretEnc]: enc } : {}) };
  }
  if (packed) {
    const enc = sealed.get(packed);
    if (enc) {
      const { detailsEnc: _stale, ...rest } = withoutDetails(out, shape);
      out = { ...rest, detailsEnc: enc };
    } else {
      missing.add(packed);
      const { detailsEnc: _stale, ...rest } = out;
      out = rest;
    }
  }
  return out;
};

const openBag = (d: Bag, shape: SecretShape, opened: Map<string, string | null>): Bag => {
  let out = d;
  const secretEnc = out[shape.secretEnc] as string | undefined;
  const secret = secretEnc ? opened.get(secretEnc) : null;
  if (secret) {
    const { [shape.secretEnc]: _enc, ...rest } = out;
    out = { ...rest, [shape.secret]: secret };
  }
  const detailsEnc = out.detailsEnc as string | undefined;
  const details = detailsEnc ? opened.get(detailsEnc) : null;
  if (details) {
    const { detailsEnc: _enc, ...rest } = out;
    out = { ...JSON.parse(details), ...rest };
  }
  return out;
};

/** Every ciphertext in these accounts, to decrypt once on launch. */
export const ciphertextsOf = (accounts: Account[]): string[] =>
  [...new Set(accounts.flatMap(a => SHAPES.flatMap(shape => {
    const d = a[shape.key] as Bag | undefined;
    return [d?.[shape.secretEnc], d?.detailsEnc];
  })).filter((e): e is string => typeof e === 'string' && !!e))];

/**
 * Accounts as they go to storage. Each plaintext secret (CVV, MPIN) is replaced by its ciphertext
 * from `sealed` (plaintext → ciphertext), and each set of details by theirs as `detailsEnc`.
 * `missing` lists plaintexts with no ciphertext yet — encrypt those, add them to `sealed`, and seal
 * again. Meanwhile an unsealed secret is left out, while unsealed details stay in the clear rather
 * than be lost. Ciphertexts not yet opened this launch are kept as they are.
 */
export const sealAccounts = (accounts: Account[], sealed: Map<string, string>): { accounts: Account[]; missing: string[] } => {
  const missing = new Set<string>();
  const out = accounts.map(acc => {
    let next = acc;
    for (const shape of SHAPES) {
      const d = acc[shape.key] as Bag | undefined;
      if (!d) continue;
      const bag = sealBag(d, shape, sealed, missing);
      if (bag !== d) next = { ...next, [shape.key]: bag };
    }
    return next;
  });
  return { accounts: out, missing: [...missing] };
};

/**
 * Accounts as they come out of storage: each ciphertext swapped for what `opened` holds for it
 * (ciphertext → plaintext, or null when unreadable — then the ciphertext is kept as it is, so the
 * device that sealed it can still open it if the data goes back there). Plaintext from before
 * encryption, or from an old backup, is left for the next save to seal.
 */
export const openAccounts = (accounts: Account[], opened: Map<string, string | null>): Account[] =>
  accounts.map(acc => {
    let next = acc;
    for (const shape of SHAPES) {
      const d = acc[shape.key] as Bag | undefined;
      if (!d) continue;
      const bag = openBag(d, shape, opened);
      if (bag !== d) next = { ...next, [shape.key]: bag };
    }
    return next;
  });

/** Accounts as they go into a backup: no CVV or MPIN in any form, and no ciphertext only this device can open. */
export const stripCardSecrets = (accounts: Account[]): Account[] =>
  accounts.map(acc => {
    let next = acc;
    for (const shape of SHAPES) {
      const d = acc[shape.key] as Bag | undefined;
      if (!d || (!(shape.secret in d) && !(shape.secretEnc in d) && !('detailsEnc' in d))) continue;
      const { [shape.secret]: _plain, [shape.secretEnc]: _enc, detailsEnc: _details, ...rest } = d;
      next = { ...next, [shape.key]: rest };
    }
    return next;
  });
