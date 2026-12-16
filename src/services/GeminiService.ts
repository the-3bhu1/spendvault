import { getGeminiKey, getCommodityVendor } from './GeminiConfig';
import type { RosterEntry, SmsReading } from './smsAiFill';
import { SUPPORT_EMAIL } from '../utils';
import { generateContent, type GeminiResponse } from './geminiRequest';
import { isSearchCapReached, recordGeminiRequest } from './GeminiUsage';

export { getGeminiUsageToday } from './GeminiUsage';

// Fetches the vendor's current per-gram BUY price (incl. GST) for gold & silver using
// Gemini + Google Search grounding. This is an APPROXIMATE source: grounding reads
// Google's index (a lagging snapshot), so values can be ~1-2% off and a bit stale — the
// UI labels them as estimates and offers a manual override. Returns nulls on any failure.

// INR-per-gram sanity rails — reject hallucinated / wrong-unit values (e.g. a per-10g
// figure) so a bad number never reaches Wealth. Wide, to allow for price rallies.
const BAND: Record<'gold' | 'silver', { min: number; max: number }> = {
  gold: { min: 3000, max: 60000 },
  silver: { min: 25, max: 800 },
};

function sane(v: unknown, metal: 'gold' | 'silver'): number | null {
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[,₹\s]/g, ''));
  if (!isFinite(n) || n <= 0) return null;
  return n >= BAND[metal].min && n <= BAND[metal].max ? n : null;
}

// Resolves the official primary website domain for a company / mutual-fund house, for logo
// lookup. Uses Google Search grounding. Returns a bare hostname (e.g. "olaelectric.com"), or null
// ONLY when the model genuinely finds nothing (a result worth caching). THROWS on any transient
// failure (no key / cap reached / transport error / no usable API response) so the caller can
// leave it uncached and retry on a later cold start. Only a successful call counts against the cap.
function sanitizeDomain(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  let d = v.trim().toLowerCase();
  if (!d) return null;
  d = d.replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].split('?')[0].trim();
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : null;
}

export async function resolveBrandDomain(query: string): Promise<string | null> {
  const key = await getGeminiKey();
  if (!key) throw new Error('gemini: no key'); // transient (caller already guards on hasGeminiKey) — never cache a no-key state
  if (isSearchCapReached()) {
    console.warn('Gemini: daily safety cap reached; skipping logo domain lookup until tomorrow.');
    throw new Error('gemini: daily cap reached'); // cap resets next day → retry then, don't cache as "not found"
  }

  const prompt =
`Using Google Search, find the official primary website domain of this Indian company, bank, consumer brand or mutual fund house: "${query}".
Respond with ONLY this strict minified JSON and NOTHING else — no prose, no markdown:
{"domain":"<bare hostname>"}
Rules: bare registrable hostname only (e.g. "olaelectric.com", "tcs.com") — no "https://", no "www.", no path. Use the brand's own main site, not a stock-exchange or aggregator page — for a consumer brand or app owned by a larger group, prefer the brand's OWN domain (e.g. "ajio.com", not "relianceretail.com"). If you cannot confidently identify it, use an empty string.`;

  const body = { contents: [{ parts: [{ text: prompt }] }], tools: [{ google_search: {} }] };
  let j: any = null;
  try {
    j = (await generateContent(key, body)).json;
  } catch {
    throw new Error('gemini: domain fetch failed'); // transport failure (incl. native HTTP) — don't cache, retry next session
  }

  // No usable response (transport hiccup, every model busy, or an API error like 400/403):
  // transient — throw so the caller leaves it uncached and the next cold start retries.
  if (!j || j.error) throw new Error('gemini: no usable domain response');

  // A real response came back → count it against the daily budget (failed attempts above cost nothing).
  recordGeminiRequest({ search: true });

  const txt: string = (j?.candidates?.[0]?.content?.parts || [])
    .map((p: any) => p?.text || '').join('');
  const match = txt.match(/\{[\s\S]*\}/);
  try {
    const parsed = JSON.parse(match ? match[0] : txt);
    return sanitizeDomain(parsed.domain); // hostname, or null when the model genuinely found nothing → cached so we don't re-ask
  } catch {
    return null; // got a response but no parseable domain → treat as a genuine "not found"
  }
}

// vendorFound: whether the model found the NAMED vendor's own published prices (true) or fell back
// to a generic market estimate because it couldn't identify the vendor (false). Lets the UI warn
// when a typo/fake vendor silently degrades to a generic price. It's false on every no-result path
// (no key / cap / transport failure) too, but those don't overwrite a cached price so it's moot.
export interface VendorPrices { gold: number | null; silver: number | null; vendorFound: boolean }

export async function fetchVendorCommodityPrices(): Promise<VendorPrices> {
  const key = await getGeminiKey();
  if (!key) return { gold: null, silver: null, vendorFound: false };

  // Safety net: never exceed the daily cap, even in a failure/retry loop. Caller falls
  // back to the last cached value or the manual override.
  if (isSearchCapReached()) {
    console.warn('Gemini: daily safety cap reached; using cached/manual price until tomorrow.');
    return { gold: null, silver: null, vendorFound: false };
  }

  const vendor = getCommodityVendor();

  let vendorHint = '';
  const vUpper = vendor.toUpperCase();
  if (vUpper.includes('SAFEGOLD') || vUpper.includes('SAFE GOLD')) {
    vendorHint = ' (such as SafeGold published rates or SafeGold live rates on Paytm, PhonePe, Cred, Moneycontrol, safegold.com)';
  } else if (vUpper.includes('AUGMONT')) {
    vendorHint = ' (such as Augmont / Augmont Goldtech live rates on augmont.com)';
  } else if (vUpper.includes('MMTC')) {
    vendorHint = ' (such as MMTC-PAMP live rates on mmtcpamp.com/digital-gold)';
  }

  const prompt =
`Using Google Search, get ${vendor}'s CURRENT live BUY prices per GRAM in INR (INCLUDING ~3% GST) for Digital Gold and Digital Silver${vendorHint}.
Prefer ${vendor}'s own published or official partner platform "Live Buy Price" figures in India. If a metal's exact GST-inclusive figure isn't found, return your best grounded estimate of that metal's current Indian digital-metal per-gram price including ~3% GST.
Respond with ONLY this strict minified JSON and NOTHING else — no prose, no markdown:
{"gold_inr_per_gram":<number>,"silver_inr_per_gram":<number>,"vendor_found":<true|false>}
Numbers only (no commas or symbols), per GRAM (if a source quotes per 10g, divide by 10). Both values MUST be > 0.
Set "vendor_found" to true if you identified live or published digital gold & silver buy prices for vendor ${vendor} (such as SafeGold, Augmont, MMTC-PAMP, or other digital gold brokers in India); set it to false only if ${vendor} is completely unrecognized or fake and you fell back to a generic market estimate instead.`;

  const body = { contents: [{ parts: [{ text: prompt }] }], tools: [{ google_search: {} }] };
  let j: any = null;
  try {
    j = (await generateContent(key, body)).json;
  } catch {
    return { gold: null, silver: null, vendorFound: false };
  }

  // No usable response (transport hiccup, every model busy, or an API error): fall back to the
  // cached/manual price without counting it — only a real response costs a daily-cap slot.
  if (!j || j.error) return { gold: null, silver: null, vendorFound: false };
  recordGeminiRequest({ search: true });

  const txt: string = (j?.candidates?.[0]?.content?.parts || [])
    .map((p: any) => p?.text || '').join('');
  const match = txt.match(/\{[\s\S]*\}/);
  let parsed: any = {};
  try { parsed = JSON.parse(match ? match[0] : txt); } catch { /* leave empty */ }

  return {
    gold: sane(parsed.gold_inr_per_gram, 'gold'),
    silver: sane(parsed.silver_inr_per_gram, 'silver'),
    vendorFound: parsed.vendor_found === true,
  };
}

// ---- SMS second filter ----
// Optional second pass over an SMS that already cleared the on-device keyword parser
// (SmsParser.kt). Asks Gemini whether the message is a genuine completed money movement,
// to drop misleading non-transactions (EMI offers, promos, reward-point "credits", etc.).
// Unlike the commodity fetch this is a cheap, NON-grounded classification, so it does not
// count toward the Search safety cap (it is still counted in today's total). THROWS on any failure so the caller can fail open
// (treat the SMS as a transaction rather than silently lose a real one). OTPs/sensitive
// SMS are excluded on-device and never reach this function.
const SMS_CLASSIFY_TIMEOUT_MS = 6000;

// With the filter on, the same call also READS the SMS (amount, debit/credit, vendor, and which of
// the user's accounts it is about). The answer is raw: smsAiFill.ts decides which parts to trust.
export async function readSmsWithGemini(rawSms: string, accounts: RosterEntry[]): Promise<SmsReading> {
  const key = await getGeminiKey();
  if (!key) throw new Error('gemini: no key');

  const accountList = accounts.length
    ? accounts.map(a => `${a.ref}: ${a.name} (${a.type.replace('_', ' ')}${a.linkedBank ? `, linked to ${a.linkedBank}` : ''})`).join('\n')
    : '(none)';
  const prompt =
`You read bank/payment SMS messages for a personal expense tracker.

1. isTransaction: decide whether the message reports an ACTUAL, COMPLETED movement of real money in or out of the user's own bank account, card, or UPI/wallet balance.
true ONLY for genuine completed debits or credits (money debited/credited/spent/paid/received/withdrawn from the user's account or card).
false for everything else: EMI/loan/"convert to EMI" offers; promotional, marketing, cashback or discount messages; loyalty/reward points or store "wallet credits" that are not real money; bill reminders, due notices, statement-generated notices; failed/declined/pending/requested transactions; and anything ambiguous.

2. When isTransaction is true, also read:
- amount: the transaction amount as a number, exactly as written in the SMS. NOT an available balance, available limit or outstanding.
- type: "debit" if money left the user's account or card (spent, paid, debited, sent, withdrawn), "credit" if it came in.
- merchant: who the money went to or came from, copied exactly as written in the SMS (keep its spelling and capitals), without leading words like "at", "to", "from", "towards" and without trailing punctuation. null if the SMS names nobody.
- account: which of the user's accounts below the SMS is about, by its ref (e.g. "a2"), using the bank or card named and any card/account digits; a credit card spend belongs to the credit card, a debit card spend to the debit card. null if none clearly matches.

The user's accounts:
${accountList}

Respond with ONLY strict minified JSON and NOTHING else, e.g.
{"isTransaction":true,"amount":120,"type":"debit","merchant":"MURALI","account":"a3"} or {"isTransaction":false}

SMS:
"""
${rawSms}
"""`;

  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json' },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SMS_CLASSIFY_TIMEOUT_MS);
  let j: any = null;
  try {
    // No retry on the user's model, and 4 s per model: the 6 s budget leaves room for one fallback.
    j = (await generateContent(key, body, { signal: controller.signal, primaryTries: 1, modelTimeoutMs: 4000 })).json;
  } catch {
    throw new Error('gemini: sms classify request failed');
  } finally {
    clearTimeout(timer);
  }

  if (!j || j.error) throw new Error('gemini: no usable sms classify response');
  recordGeminiRequest();

  const txt: string = (j?.candidates?.[0]?.content?.parts || [])
    .map((p: any) => p?.text || '').join('');
  const match = txt.match(/\{[\s\S]*\}/);
  let parsed: Partial<SmsReading> | null;
  try {
    parsed = JSON.parse(match ? match[0] : txt) as Partial<SmsReading> | null;
  } catch {
    throw new Error('gemini: unparseable sms classify response');
  }
  return {
    isTransaction: parsed?.isTransaction === true,
    amount: parsed?.amount,
    type: parsed?.type,
    merchant: parsed?.merchant,
    account: parsed?.account,
  };
}

// Settings' Test button: one small, un-grounded request (the configured model, or a fallback if it's busy), with a
// generous timeout (a cold model can take 10+ s on its first call). Never throws.
// The reason shown to the user is plain language and says whose problem it is: a retired or
// unknown model is OUR bug (the key is fine), not theirs, so it asks them to report it to us.
// Google's raw error goes to the console.
const KEY_TEST_TIMEOUT_MS = 20000;

// keyRejected: Google refused the key itself (invalid, revoked, no access). Every other failure
// (offline, busy, quota, retired model) says nothing about the key, so Save still keeps it.
export type GeminiKeyTest = { ok: true } | { ok: false; reason: string; keyRejected: boolean };

/** Tests `candidate` when given (a key about to be saved), otherwise the saved key. */
export async function testGeminiKey(candidate?: string): Promise<GeminiKeyTest> {
  const key = candidate?.trim() || await getGeminiKey();
  if (!key) return { ok: false, reason: 'No key saved.', keyRejected: false };
  let res: GeminiResponse;
  try {
    // A busy model moves to a fallback here too: if any model answers, the key works.
    res = await generateContent(
      key,
      { contents: [{ parts: [{ text: 'Reply with just: ok' }] }], generationConfig: { temperature: 0 } },
      // A cold model can take 10+ s; past 10 s a fallback answering proves the key just as well.
      { signal: AbortSignal.timeout(KEY_TEST_TIMEOUT_MS), modelTimeoutMs: 10000 },
    );
  } catch (e) {
    console.error('Gemini key test failed:', e);
    const kind = (e as Error)?.name === 'TimeoutError' ? 'timeout' : 'network';
    return { ok: false, reason: KEY_TEST_REASONS[kind], keyRejected: false };
  }
  const j = res.json;
  if (res.status < 400 && j?.candidates?.length) {
    recordGeminiRequest();
    return { ok: true };
  }

  console.error(`Gemini key test failed (${res.model}):`, res.status, j?.error);
  const kind = classifyGeminiFailure(res.status, j?.error);
  return { ok: false, reason: KEY_TEST_REASONS[kind], keyRejected: kind === 'key' };
}

/** Why a Gemini request failed, in terms a user's message can be picked from. Never shown raw. */
export type GeminiFailure = 'timeout' | 'network' | 'key' | 'model' | 'quota' | 'busy' | 'other';

/** Classifies a Gemini HTTP error response (`error` is the body's `error` object, if any). */
export function classifyGeminiFailure(status: number, error?: any): GeminiFailure {
  const invalidKey = error?.details?.some?.((d: any) => d?.reason === 'API_KEY_INVALID');
  if (invalidKey || status === 401 || status === 403) return 'key';
  if (status === 404) return 'model';
  if (status === 429) return 'quota';
  if (status >= 500) return 'busy';
  return 'other';
}

// Plain wording that says whose problem it is: a model Google retired is ours, not the user's key.
const KEY_TEST_REASONS: Record<GeminiFailure, string> = {
  timeout: 'Gemini took too long to answer. Check your connection and try again.',
  network: "Couldn't reach Gemini. Check your connection and try again.",
  key: "Google didn't accept this key. Copy it again from aistudio.google.com and save it.",
  model: `Your key is fine. This is a SpendVault problem: the AI model it uses is no longer offered by Google. Please report it to the developer at ${SUPPORT_EMAIL}.`,
  quota: 'Your key works, but its free Gemini quota is used up for now. Try again later.',
  busy: 'Gemini is busy right now. Try again in a minute.',
  other: `Key test failed. Try again later, and if it keeps failing, please report it to the developer at ${SUPPORT_EMAIL}.`,
};
