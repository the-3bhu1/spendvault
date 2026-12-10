export const MAX_BACKUP_BYTES = 25 * 1024 * 1024;

const OPTIONAL_ARRAYS = [
  'categories', 'tags', 'eventTags', 'customAccountTypes', 'cashbackStatements',
  'splitEvents', 'recurringBills', 'debts',
] as const;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isId = (v: unknown) => (typeof v === 'string' && v !== '') || typeof v === 'number';

export function validateBackup(parsed: unknown): string | null {
  if (!isPlainObject(parsed)) return 'File is not a valid JSON object.';
  if (!Array.isArray(parsed.accounts)) return "Missing or invalid 'accounts' field.";
  if (!Array.isArray(parsed.transactions)) return "Missing or invalid 'transactions' field.";
  if (parsed.version !== undefined && typeof parsed.version !== 'number') return 'Invalid version field.';
  if (parsed.user !== undefined && parsed.user !== null) {
    if (!isPlainObject(parsed.user)) return "Invalid 'user' field.";
    if (parsed.user.name !== undefined && typeof parsed.user.name !== 'string') return "Invalid 'user.name' field.";
  }
  for (const key of OPTIONAL_ARRAYS) {
    if (parsed[key] !== undefined && !Array.isArray(parsed[key])) return `Invalid '${key}' field.`;
  }
  if (parsed.categoryBudgets !== undefined && !isPlainObject(parsed.categoryBudgets)) return "Invalid 'categoryBudgets' field.";
  for (const acc of parsed.accounts) {
    if (!isPlainObject(acc) || !isId(acc.id) || typeof acc.name !== 'string' || typeof acc.type !== 'string') {
      return 'One or more accounts are missing an id, name or type.';
    }
  }
  for (const tx of parsed.transactions) {
    if (!isPlainObject(tx) || !isId(tx.id) || typeof tx.amount !== 'number' || !Number.isFinite(tx.amount)
      || typeof tx.date !== 'string' || typeof tx.type !== 'string') {
      return 'One or more transactions have missing required fields (id, amount, date, type).';
    }
  }
  for (const key of ['debts', 'recurringBills', 'splitEvents'] as const) {
    const list = parsed[key];
    if (Array.isArray(list) && list.some(item => !isPlainObject(item))) return `Invalid entry in '${key}'.`;
  }
  return null;
}

export interface PreparedRestore {
  data: Record<string, unknown>;
  lockDropped: boolean;
}

export function prepareRestore(parsed: Record<string, unknown>, encrypted: boolean): PreparedRestore {
  if (encrypted || !isPlainObject(parsed.user)) return { data: parsed, lockDropped: false };
  const user: Record<string, unknown> = { ...parsed.user };
  const lockDropped = !!(user.pinHash || user.pin);
  delete user.pinHash;
  delete user.pin;
  delete user.recoveryKeyHash;
  user.biometricsEnabled = false;
  user.aiSmsFilter = false;
  user.aiAssistant = false;
  return { data: { ...parsed, user }, lockDropped };
}

export const LOCK_DROPPED_MESSAGE =
  'This backup isn’t encrypted, so your app lock (PIN and recovery key) doesn’t come with it. SpendVault will open without a lock after the restore: set a new PIN in Settings → User Details.';
