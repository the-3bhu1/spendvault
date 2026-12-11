import { decryptSecret, encryptSecret } from './cardSecrets';

type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const SMS_QUEUE_KEY = 'minimalist_finance_sms_queue_v2';
const LEGACY_SMS_QUEUE_KEY = 'minimalist_finance_sms_queue_v1';

const parseList = <T>(text: string | null): T[] => {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const loadSmsQueue = async <T>(storage: KeyValueStore = localStorage): Promise<T[]> => {
  const sealed = storage.getItem(SMS_QUEUE_KEY);
  const opened = sealed ? parseList<T>(await decryptSecret(sealed)) : [];
  return [...opened, ...parseList<T>(storage.getItem(LEGACY_SMS_QUEUE_KEY))];
};

export const createSmsQueueSaver = <T>(storage: KeyValueStore = localStorage) => {
  let latest = 0;
  return async (items: T[]): Promise<void> => {
    const ticket = ++latest;
    if (items.length === 0) {
      storage.removeItem(SMS_QUEUE_KEY);
      storage.removeItem(LEGACY_SMS_QUEUE_KEY);
      return;
    }
    let sealed: string;
    try {
      sealed = await encryptSecret(JSON.stringify(items));
    } catch (err) {
      console.error('[smsQueue] could not encrypt the pending SMS; they will not survive a restart', err);
      if (ticket === latest) clearSmsQueue(storage);
      return;
    }
    if (ticket !== latest) return;
    storage.setItem(SMS_QUEUE_KEY, sealed);
    storage.removeItem(LEGACY_SMS_QUEUE_KEY);
  };
};

export const clearSmsQueue = (storage: KeyValueStore = localStorage) => {
  storage.removeItem(SMS_QUEUE_KEY);
  storage.removeItem(LEGACY_SMS_QUEUE_KEY);
};
