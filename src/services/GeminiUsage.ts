// Today's Gemini usage, kept on the device and reset at local midnight.
//
// Two numbers:
// - all:    every Gemini request that came back with a usable answer, from any feature (SMS
//           reading, Ask Vault, gift card scan, key test, commodity prices, logo lookups).
//           Shown to the user; never blocks anything.
// - search: the subset that used Google Search grounding (commodity prices, logo lookups). These
//           are capped at SEARCH_DAILY_CAP a day.
//
// The cap is SpendVault's own safety threshold, NOT Google's quota: it stops a bug or a refresh loop
// from quietly spending the user's free Search allowance. Google's real limits depend on the model
// and the account and are usually higher. The 1h price cache is the normal throttle; this is the
// backstop. Failed requests (transport errors, every model busy, API errors) count toward
// neither number, so a flaky connection can't drain the budget.

const SEARCH_DAILY_CAP = 50;
const USAGE_KEY = 'gemini_usage'; // { day: 'YYYY-MM-DD', count: number (search), all?: number }

interface StoredUsage { day: string; count: number; all: number }

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function readUsage(): StoredUsage {
  const day = todayKey();
  try {
    const p = JSON.parse(localStorage.getItem(USAGE_KEY) || 'null');
    if (p && p.day === day) {
      const count = Number(p.count) || 0;
      // Days stored before `all` existed only counted Search requests.
      return { day, count, all: Math.max(Number(p.all) || 0, count) };
    }
  } catch { /* ignore */ }
  return { day, count: 0, all: 0 }; // new day resets both
}

/** Record one successful Gemini request. Pass `search: true` when it used Google Search grounding. */
export function recordGeminiRequest(opts: { search?: boolean } = {}): void {
  const u = readUsage();
  const next: StoredUsage = { day: u.day, count: u.count + (opts.search ? 1 : 0), all: u.all + 1 };
  try { localStorage.setItem(USAGE_KEY, JSON.stringify(next)); } catch { /* storage full: skip */ }
}

/** True once today's Search-grounded requests have reached the safety cap. */
export function isSearchCapReached(): boolean {
  return readUsage().count >= SEARCH_DAILY_CAP;
}

export interface GeminiUsageToday { all: number; search: number; searchCap: number }

export function getGeminiUsageToday(): GeminiUsageToday {
  const u = readUsage();
  return { all: u.all, search: u.count, searchCap: SEARCH_DAILY_CAP };
}
