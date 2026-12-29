// logo.dev's name search in the logo lookup, against a faked logo.dev and Gemini: no real calls.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
});
vi.stubGlobal('window', { dispatchEvent: () => true });

const gemini = { hasKey: false, resolve: vi.fn(async () => 'from-gemini.in') };
vi.mock('./GeminiConfig', () => ({ hasGeminiKey: async () => gemini.hasKey, getGeminiModel: () => 'm' }));
vi.mock('./GeminiService', () => ({ resolveBrandDomain: (q: string) => gemini.resolve(q) }));

const APOLLO = [
  { object: 'search_result', name: 'Apollo Pharmacy', domain: 'apollopharmacy.us' },
  { object: 'search_result', name: 'Site Maintenance', domain: 'apollopharmacy.org' },
  { object: 'search_result', name: 'Apollo Pharmacy', domain: 'apollopharmacy.in' },
];

const fakeSearch = (data: unknown[], status = 200) => {
  const f = vi.fn(async () => new Response(JSON.stringify({ data }), { status }));
  vi.stubGlobal('fetch', f);
  return f;
};

const load = async (secret: string | null = 'sk_test') => {
  vi.resetModules();
  store.clear();
  if (secret) store.set('logo_dev_secret_dev', secret);
  return { L: await import('./LogoService'), S: await import('./logoDevSearch') };
};

beforeEach(() => { gemini.hasKey = false; gemini.resolve.mockClear(); });

describe('pickSearchDomain', () => {
  it('takes only an exact brand name, preferring .in, then .com', async () => {
    const { S } = await load();
    expect(S.pickSearchDomain('Apollo Pharmacy', APOLLO)).toBe('apollopharmacy.in');
    expect(S.pickSearchDomain('apollo  pharmacy', [{ name: 'Apollo Pharmacy', domain: 'apollopharmacy.us' }, { name: 'Apollo Pharmacy', domain: 'apollo.com' }])).toBe('apollo.com');
    expect(S.pickSearchDomain('Apollo', APOLLO)).toBeNull();
    expect(S.pickSearchDomain('Apollo Pharmacy', [{ name: 'Apollo Pharmacy', domain: 'not a domain' }])).toBeNull();
  });
});

describe('company names', () => {
  it('ignores Ltd / Limited on either side for stocks, and only for stocks', async () => {
    const { S } = await load();
    const tata = [{ name: 'Tata Motors', domain: 'tatamotors.com' }];
    expect(S.pickSearchDomain('Tata Motors Limited', tata, S.COMPANY_FORM_WORDS)).toBe('tatamotors.com');
    expect(S.pickSearchDomain('Aksh Optifibre', [{ name: 'Aksh Optifibre Ltd.', domain: 'akshoptifibre.com' }], S.COMPANY_FORM_WORDS)).toBe('akshoptifibre.com');
    expect(S.pickSearchDomain('Tata Motors Limited', tata)).toBeNull();
    // Other words still have to match: "Tata Motors Finance" is another company.
    expect(S.pickSearchDomain('Tata Motors', [{ name: 'Tata Motors Finance', domain: 'tmf.co.in' }], S.COMPANY_FORM_WORDS)).toBeNull();
  });
});

describe('ensureAssetLogo with logo.dev search', () => {
  it('finds an unlisted stock by company name before Gemini, keyed by its ticker', async () => {
    const { L } = await load();
    const f = fakeSearch([{ name: 'Vaishali Pharma Ltd', domain: 'vaishalipharma.com' }]);
    gemini.hasKey = true;
    const stock = { type: 'stocks', name: 'Vaishali Pharma', marketSymbol: 'VAISHALI.NS' };
    await L.ensureAssetLogo(stock);
    expect(L.getAssetLogoUrl(stock)).toContain('vaishalipharma.com');
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe('https://api.logo.dev/v2/search?q=Vaishali%20Pharma');
    expect(gemini.resolve).not.toHaveBeenCalled();
  });

  it('never searches for a stock the built-in list has, or for a mutual fund', async () => {
    const { L } = await load();
    const f = fakeSearch([{ name: 'Tata Motors', domain: 'tatamotors.com' }]);
    gemini.hasKey = true;
    await L.ensureAssetLogo({ type: 'stocks', name: 'Tata Motors', marketSymbol: 'TATAMOTORS.NS' });
    await L.ensureAssetLogo({ type: 'mutual_funds', name: 'Some New AMC Flexi Cap Fund Direct Growth' });
    expect(f).not.toHaveBeenCalled();
    expect(gemini.resolve).toHaveBeenCalledTimes(1); // the fund, as before
  });

  it('falls back to Gemini when logo.dev has no exact match, and remembers the miss', async () => {
    const { L } = await load();
    const f = fakeSearch([{ name: 'Brightcom Solutions', domain: 'brightcom.com' }]);
    gemini.hasKey = true;
    const stock = { type: 'stocks', name: 'Brightcom Group', marketSymbol: 'BCG.NS' };
    await L.ensureAssetLogo(stock);
    expect(gemini.resolve).toHaveBeenCalledTimes(1);
    expect(JSON.parse(store.get('logo_domain_cache')!)['ld:s:BCG.NS']).toBe('');
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('brandQueryOf', () => {
  it('drops the gift card and account words, keeping the brand as written', async () => {
    const { L } = await load();
    expect(L.brandQueryOf('Apollo Pharmacy Gift Card')).toBe('Apollo Pharmacy');
    expect(L.brandQueryOf('Apollo Pharmacy e-Gift Voucher')).toBe('Apollo Pharmacy');
    expect(L.brandQueryOf('Ajio Wallet')).toBe('Ajio');
  });
});

describe('ensureLiquidLogo with logo.dev search', () => {
  const apollo = { type: 'gift_card', name: 'Apollo Pharmacy Gift Card' };

  it('finds the website by name before asking Gemini', async () => {
    const { L } = await load();
    const f = fakeSearch(APOLLO);
    gemini.hasKey = true;
    await L.ensureLiquidLogo(apollo);
    expect(L.getLiquidLogoUrl(apollo)).toContain('apollopharmacy.in');
    expect(String((f.mock.calls[0] as unknown[])[0])).toBe('https://api.logo.dev/v2/search?q=Apollo%20Pharmacy');
    expect(gemini.resolve).not.toHaveBeenCalled();
  });

  it('falls back to Gemini when no result is the exact brand, and does not search that name again', async () => {
    const { L } = await load();
    const f = fakeSearch([{ name: 'Apollo Hospitals', domain: 'apollohospitals.com' }]);
    gemini.hasKey = true;
    await L.ensureLiquidLogo(apollo);
    expect(gemini.resolve).toHaveBeenCalledTimes(1);
    expect(L.getLiquidLogoUrl(apollo)).toContain('from-gemini.in');
    expect(JSON.parse(store.get('logo_domain_cache')!)['ld:apollo pharmacy gift card']).toBe('');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('remembers nothing when logo.dev could not be asked, so a later visit tries again', async () => {
    const { L } = await load();
    const f = fakeSearch([], 429);
    await L.ensureLiquidLogo(apollo); // no Gemini key either
    expect(L.getLiquidLogoUrl(apollo)).toBeNull();
    fakeSearch(APOLLO);
    await L.ensureLiquidLogo(apollo);
    expect(L.getLiquidLogoUrl(apollo)).toContain('apollopharmacy.in');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('skips the search without a secret key', async () => {
    const { L } = await load(null);
    const f = fakeSearch(APOLLO);
    gemini.hasKey = true;
    await L.ensureLiquidLogo(apollo);
    expect(f).not.toHaveBeenCalled();
    expect(gemini.resolve).toHaveBeenCalledTimes(1);
  });

  it('a new secret key searches the names the old one could not place', async () => {
    const { L } = await load();
    fakeSearch([]);
    await L.ensureLiquidLogo(apollo);
    L.forgetLogoDevSearchMisses();
    const f = fakeSearch(APOLLO);
    await L.ensureLiquidLogo(apollo);
    expect(f).toHaveBeenCalledTimes(1);
    expect(L.getLiquidLogoUrl(apollo)).toContain('apollopharmacy.in');
  });
});

describe('generic holding names', () => {
  const investment = { type: 'Investment Account', name: 'Investment' };

  it('looks nothing up for a name with no brand in it', async () => {
    const { L } = await load();
    const f = fakeSearch([{ name: 'Investment', domain: 'rjinvestmentmanagement.com' }]);
    gemini.hasKey = true;
    await L.ensureLiquidLogo(investment);
    await L.ensureLiquidLogo({ type: 'bank_account', name: 'Emergency Fund' });
    expect(f).not.toHaveBeenCalled();
    expect(gemini.resolve).not.toHaveBeenCalled();
    expect(L.getLiquidLogoUrl(investment)).toBeNull();
  });

  it('ignores an answer cached before the rule, and still looks up real brands', async () => {
    vi.resetModules();
    store.clear();
    store.set('logo_dev_secret_dev', 'sk_test');
    store.set('logo_domain_cache', JSON.stringify({ 'l:investment': 'rjinvestmentmanagement.com' }));
    const L = await import('./LogoService');
    expect(L.getLiquidLogoUrl(investment)).toBeNull();
    // A brand beside the generic word is still a brand, and "Metro" alone keeps its old path.
    const f = fakeSearch([{ name: 'Zenvest', domain: 'zenvest.in' }]);
    await L.ensureLiquidLogo({ type: 'Investment Account', name: 'Zenvest Investments' });
    expect(f).toHaveBeenCalledTimes(1);
    expect(L.getLiquidLogoUrl({ type: 'e_wallet', name: 'Metro Card' })).toBeNull(); // ambiguous: no guess, but not blocked
  });
});

describe('logoOff', () => {
  it('shows initials instead of a found logo, unless a custom one is set', async () => {
    const { L } = await load();
    expect(L.getLiquidLogoUrl({ type: 'bank_account', name: 'HDFC Bank', logoOff: true })).toBeNull();
    expect(L.getCardLogoUrl({ type: 'credit_card', name: 'Swiggy x HDFC', logoOff: true })).toBeNull();
    expect(L.getAssetLogoUrl({ type: 'stocks', name: 'Zomato', marketSymbol: 'ZOMATO.NS', logoOff: true })).toBeNull();
    expect(L.getLiquidLogoUrl({ type: 'bank_account', name: 'HDFC Bank', logoOff: true, customLogoUrl: 'sbi.co.in' })).toContain('sbi.co.in');
  });
});
