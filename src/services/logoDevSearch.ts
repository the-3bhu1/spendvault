// logo.dev's name search: turns a brand NAME into its website, for the accounts whose name SpendVault
// can't place by itself: banks, wallets and gift cards not in the built-in list (and too many words
// to guess), and stocks outside the built-in ticker list (searched by company name). logo.dev otherwise
// only ever gets a website to draw (img.logo.dev/<domain>), so without this a name like "Apollo
// Pharmacy" depended on Gemini finding the website first. Needs the logo.dev SECRET key.
//
// The search knows nothing about India and returns look-alikes (apollopharmacy.us, a parked
// apollopharmacy.org), so a result is taken only when its brand name is EXACTLY the name searched,
// preferring an Indian .in site, then .com. Anything less certain is left to Gemini, whose question
// says the brand is Indian.

import { getLogoDevSecret } from './logoDevKey';

const SEARCH_URL = 'https://api.logo.dev/v2/search'; // 1 credit per 1,000 searches
const TIMEOUT_MS = 8000;
const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

export interface LogoDevSearchResult { name?: unknown; domain?: unknown }

/** Company-form words a listed company's name may or may not carry: "Tata Motors Limited" and
 *  logo.dev's "Tata Motors" are the same brand. Ignored on both sides when comparing stock names. */
export const COMPANY_FORM_WORDS: ReadonlySet<string> = new Set(['ltd', 'limited', 'pvt', 'private', 'plc', 'inc']);

const norm = (s: string, ignore?: ReadonlySet<string>) =>
  s.toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(w => w && !ignore?.has(w))
    .join('');

/** The website for `query` among logo.dev's results, or null when no result is that exact brand.
 *  `ignore` lists words left out of the comparison on both sides (see COMPANY_FORM_WORDS). */
export function pickSearchDomain(query: string, results: LogoDevSearchResult[], ignore?: ReadonlySet<string>): string | null {
  const q = norm(query, ignore);
  if (!q) return null;
  const exact = results
    .filter(r => typeof r?.name === 'string' && norm(r.name, ignore) === q && typeof r.domain === 'string')
    .map(r => (r.domain as string).trim().toLowerCase())
    .filter(d => DOMAIN_RE.test(d));
  return exact.find(d => d.endsWith('.in')) ?? exact.find(d => d.endsWith('.com')) ?? exact[0] ?? null;
}

/**
 * Asks logo.dev for `query`'s website. A string is the answer; null means logo.dev answered but
 * none of its results is this brand (worth remembering, so the name isn't searched again);
 * undefined means it couldn't be asked (no secret key, offline, rate-limited, bad key), so a later
 * visit should try again.
 */
export async function searchLogoDevDomain(query: string, ignore?: ReadonlySet<string>): Promise<string | null | undefined> {
  const secret = await getLogoDevSecret();
  if (!secret) return undefined;
  try {
    const res = await fetch(`${SEARCH_URL}?q=${encodeURIComponent(query)}`, {
      headers: { Authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return undefined; // 401 bad key, 402 out of credits, 429 too many: try another time
    const json = await res.json().catch(() => null);
    const results = Array.isArray(json?.data) ? json.data : Array.isArray(json) ? json : null; // v2 wraps them in `data`
    return results ? pickSearchDomain(query, results, ignore) : undefined;
  } catch {
    return undefined;
  }
}
