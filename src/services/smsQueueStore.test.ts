import { beforeEach, describe, expect, it, vi } from 'vitest';

const cipher = vi.hoisted(() => ({
  encrypt: async (plain: string) => `sealed:${plain}`,
  decrypt: async (sealed: string): Promise<string | null> => (sealed.startsWith('sealed:') ? sealed.slice(7) : null),
}));

vi.mock('./cardSecrets', () => ({
  encryptSecret: (plain: string) => cipher.encrypt(plain),
  decryptSecret: (sealed: string) => cipher.decrypt(sealed),
}));

import { SMS_QUEUE_KEY, clearSmsQueue, createSmsQueueSaver, loadSmsQueue } from './smsQueueStore';

const LEGACY = 'minimalist_finance_sms_queue_v1';

const memoryStorage = () => {
  const store = new Map<string, string>();
  return {
    store,
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
};

type Sms = { raw: string; amount: number };
const sms = (raw: string, amount = 100): Sms => ({ raw, amount });

describe('pending SMS queue store', () => {
  let storage: ReturnType<typeof memoryStorage>;
  beforeEach(() => { storage = memoryStorage(); });

  it('never writes the SMS text in the clear and reads it back', async () => {
    const save = createSmsQueueSaver<Sms>(storage);
    await save([sms('Rs 100 debited from a/c XX1234')]);
    const stored = storage.getItem(SMS_QUEUE_KEY)!;
    expect(stored.startsWith('sealed:')).toBe(true);
    expect(await loadSmsQueue<Sms>(storage)).toEqual([sms('Rs 100 debited from a/c XX1234')]);
  });

  it('moves a plain queue from older versions into the encrypted one on the next save', async () => {
    storage.setItem(LEGACY, JSON.stringify([sms('old one')]));
    const loaded = await loadSmsQueue<Sms>(storage);
    expect(loaded).toEqual([sms('old one')]);

    await createSmsQueueSaver<Sms>(storage)(loaded);
    expect(storage.getItem(LEGACY)).toBeNull();
    expect(await loadSmsQueue<Sms>(storage)).toEqual([sms('old one')]);
  });

  it('comes back empty when the queue was sealed on another phone', async () => {
    storage.setItem(SMS_QUEUE_KEY, 'other-device-ciphertext');
    expect(await loadSmsQueue<Sms>(storage)).toEqual([]);
  });

  it('keeps only the newest queue when saves finish out of order', async () => {
    let releaseFirst!: () => void;
    const firstDone = new Promise<void>(r => { releaseFirst = r; });
    const encrypt = cipher.encrypt;
    let calls = 0;
    cipher.encrypt = async (plain: string) => {
      if (++calls === 1) await firstDone;
      return encrypt(plain);
    };
    try {
      const save = createSmsQueueSaver<Sms>(storage);
      const first = save([sms('a')]);
      await save([sms('a'), sms('b')]);
      releaseFirst();
      await first;
      expect(await loadSmsQueue<Sms>(storage)).toEqual([sms('a'), sms('b')]);
    } finally {
      cipher.encrypt = encrypt;
    }
  });

  it('removes the stored queue once nothing is pending, and on a wipe', async () => {
    const save = createSmsQueueSaver<Sms>(storage);
    await save([sms('a')]);
    await save([]);
    expect(storage.store.size).toBe(0);

    await save([sms('b')]);
    storage.setItem(LEGACY, '[]');
    clearSmsQueue(storage);
    expect(storage.store.size).toBe(0);
  });

  it('drops the stored queue rather than leave a stale one when encryption fails', async () => {
    const save = createSmsQueueSaver<Sms>(storage);
    await save([sms('a')]);
    const encrypt = cipher.encrypt;
    cipher.encrypt = async () => { throw new Error('keystore unavailable'); };
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await save([sms('a'), sms('b')]);
      expect(storage.store.size).toBe(0);
    } finally {
      cipher.encrypt = encrypt;
      quiet.mockRestore();
    }
  });
});
