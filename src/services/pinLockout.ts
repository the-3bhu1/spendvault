const STORAGE_KEY = 'spendvault_pin_attempts_v1';
const FREE_ATTEMPTS = 5;
const FIRST_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;

interface AttemptState {
  failures: number;
  lockedUntil: number;
}

const read = (): AttemptState => {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (parsed && typeof parsed.failures === 'number' && typeof parsed.lockedUntil === 'number') return parsed;
  } catch { /* corrupt entry: start over */ }
  return { failures: 0, lockedUntil: 0 };
};

const write = (state: AttemptState) => {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage full: nothing to keep */ }
};

export const pinLockRemainingMs = (now = Date.now()): number => Math.max(0, read().lockedUntil - now);

export function recordPinFailure(now = Date.now()): number {
  const failures = read().failures + 1;
  const extra = failures - FREE_ATTEMPTS;
  const lockMs = extra < 0 ? 0 : Math.min(MAX_LOCK_MS, FIRST_LOCK_MS * 2 ** extra);
  write({ failures, lockedUntil: lockMs ? now + lockMs : 0 });
  return lockMs;
}

export function clearPinFailures() {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* nothing to clear */ }
}

export function formatLockWait(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
}
