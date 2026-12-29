// Resolves real brand logos for investment holdings (mutual funds → AMC/fund-house logo, stocks →
// company logo) and for liquid accounts (banks, e-wallets, debit cards) from a built-in domain
// registry. Reading a logo URL is always pure and synchronous — a name/ticker maps to a brand
// domain, and the domain maps to a logo URL — so a render never awaits the network.
//
// Coverage the registry misses is filled in the BACKGROUND by a one-shot lookup (ensureAssetLogo /
// ensureLiquidLogo): for a liquid account, logo.dev's name search first when its secret key is saved
// (logoDevSearch.ts), then Gemini. The answer is cached in localStorage forever and announced via
// LOGOS_UPDATED_EVENT. Every tier is optional: with no API keys at all, resolution
// degrades cleanly to registry → Google favicon → initials.
//
// Image source is layered:
//   - If a logo.dev publishable token is configured → high-quality logos (img.logo.dev).
//   - Otherwise → Google's no-key favicon service (lower-res, but real brand marks).
// Either way, callers render the URL in an <img> that falls back to a colored-initials avatar
// on error (see LogoAvatar), so a wrong/missing domain degrades gracefully.

import { resolveBrandDomain } from './GeminiService';
import { searchLogoDevDomain, COMPANY_FORM_WORDS } from './logoDevSearch';
import { hasGeminiKey } from './GeminiConfig';
import { resolveCardIssuer } from '../utils';
import { NSE_STOCK_DOMAINS } from './nseStockDomains';
import type { BrandKey } from '../types';
import { getCachedBrandLogo } from './brandAssetCache';
import { opaqueBounds } from '../utils/opaqueBounds';

const LOGO_DEV_TOKEN_KEY = 'logo_dev_token';

export function getLogoDevToken(): string {
  try { return localStorage.getItem(LOGO_DEV_TOKEN_KEY)?.trim() || ''; } catch { return ''; }
}

export function setLogoDevToken(token: string): void {
  try {
    const t = token.trim();
    if (t) localStorage.setItem(LOGO_DEV_TOKEN_KEY, t);
    else localStorage.removeItem(LOGO_DEV_TOKEN_KEY);
  } catch { /* ignore */ }
}

export function hasLogoDevToken(): boolean {
  return getLogoDevToken().length > 0;
}

// --- AMC (mutual fund house) registry -------------------------------------------------
// `match` is checked against the lowercased holding name; the entry with the LONGEST matched
// keyword wins, so "quantum" beats "quant" and "aditya birla" isn't shadowed by a shorter token.
type BrandEntry = { match: string[]; domain: string };

const AMC_REGISTRY: BrandEntry[] = [
  { match: ['sbi'], domain: 'sbimf.com' },
  { match: ['hdfc'], domain: 'hdfcfund.com' },
  { match: ['icici prudential', 'icici pru', 'icici'], domain: 'icicipruamc.com' },
  { match: ['nippon india', 'nippon'], domain: 'nipponindiamf.com' },
  { match: ['axis'], domain: 'axismf.com' },
  { match: ['kotak'], domain: 'kotakmf.com' },
  { match: ['aditya birla', 'birla sun life', 'absl'], domain: 'adityabirlacapital.com' },
  { match: ['uti'], domain: 'utimf.com' },
  { match: ['mirae asset', 'mirae'], domain: 'miraeassetmf.co.in' },
  { match: ['dsp'], domain: 'dspim.com' },
  { match: ['tata'], domain: 'tatamutualfund.com' },
  { match: ['franklin templeton', 'franklin'], domain: 'franklintempletonindia.com' },
  { match: ['edelweiss'], domain: 'edelweissmf.com' },
  { match: ['motilal oswal', 'motilal'], domain: 'motilaloswalmf.com' },
  { match: ['quantum'], domain: 'quantumamc.com' },
  { match: ['quant'], domain: 'quantmutual.com' },
  { match: ['parag parikh', 'ppfas'], domain: 'ppfas.com' },
  { match: ['canara robeco', 'canara'], domain: 'canararobeco.com' },
  { match: ['invesco'], domain: 'invescomutualfund.com' },
  { match: ['bandhan', 'idfc'], domain: 'bandhanmutual.com' },
  { match: ['sundaram'], domain: 'sundarammutual.com' },
  { match: ['lic'], domain: 'licmf.com' },
  { match: ['baroda bnp paribas', 'baroda', 'bnp paribas'], domain: 'barodabnpparibasmf.in' },
  { match: ['hsbc'], domain: 'assetmanagement.hsbc.co.in' },
  { match: ['navi'], domain: 'navimutualfund.com' },
  { match: ['mahindra manulife', 'mahindra'], domain: 'mahindramanulife.com' },
  { match: ['iti'], domain: 'itimf.com' },
  { match: ['jm financial', 'jm '], domain: 'jmfinancialmf.com' },
  { match: ['pgim india', 'pgim'], domain: 'pgimindiamf.com' },
  { match: ['union'], domain: 'unionmf.com' },
  { match: ['trustmf', 'trust mutual', 'trust '], domain: 'trustmf.com' },
  { match: ['whiteoak', 'white oak'], domain: 'whiteoakamc.com' },
  { match: ['samco'], domain: 'samcomf.com' },
  { match: ['nj '], domain: 'njmutualfund.com' },
  { match: ['bajaj finserv', 'bajaj'], domain: 'bajajfinservmf.in' },
  { match: ['helios'], domain: 'helioscapital.in' },
  { match: ['groww'], domain: 'growwmf.in' },
  { match: ['jioblackrock', 'jio blackrock'], domain: 'jioblackrock.com' },
  { match: ['old bridge', 'oldbridge'], domain: 'oldbridgemf.com' },
  { match: ['zerodha'], domain: 'zerodhafundhouse.com' },
];

// --- Stock registry (base ticker → company domain) ------------------------------------
// Keyed by the ticker WITHOUT its exchange suffix (RELIANCE.NS → RELIANCE). Covers the common
// State Bank of India: official vector keyhole mark on circular blue badge so it renders razor-sharp
// instead of upscaling the tiny 16x16 / 32x32 favicon from sbi.co.in.
const SBI_LOGO_DATA_URL =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA1MDAgNTAwIj48Y2lyY2xlIGN4PSIyNTAiIGN5PSIyNTAiIHI9IjI1MCIgZmlsbD0iI2ZmZmZmZiIvPjxwYXRoIGZpbGw9IiMwMDgyYzkiIGQ9Im0yMzQsNDk5YTI0OSwyNDkgMCAxLDEgMzIsMFYyOTVhNDUsNDUgMCAxLDAtMzIsMCIvPjwvc3ZnPg==';

// CheQ (cheq.one): official green emblem vector mark for the Indian rewards wallet app (CheQ Chips),
// avoiding misattribution to cheq.com (pink cybersecurity brand).
const CHEQ_LOGO_DATA_URL =
  'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMDEgMzAxIj48cmVjdCB3aWR0aD0iMzAxIiBoZWlnaHQ9IjMwMSIgZmlsbD0iIzM4RDY3QiIgcng9IjgwIi8+PHBhdGggZmlsbD0iI2ZmZiIgZD0iTTExMy4zMzggMTIwLjk2OWMtNS4yNjMgOC4xODYtNy42MDUgMTcuODM1LTcuMDI3IDI3Ljc3OSAxLjQ2OCAyNS4xNDkgMjMuMTExIDQ0LjQ2MyA0OC4yODUgNDUuMDM4aDcyLjg2NmMyMS4zNjMgMCAzOC45MTYgMTcuMjU5IDM4LjkxNiAzOC45MDZIMTUzLjcyMmMtNDcuNjkyIDAtODYuNjA4LTM4LjkwNi04Ni42MDgtODYuNTc0IDAtOC43NzcgMS40NjgtMTYuOTY0IDMuODEtMjUuMTQ5em0zNy40NDctNTIuNjVjNDcuNjkyIDAgODYuNjA3IDM4LjkwNiA4Ni42MDggODYuNTc0IDAgOC43NzctMS40NjgtMTYuOTYzLTMuODExIDI1LjE0OWgtNDIuNDEzYzUuMjYyLTguMTg2IDcuNjA1LTE3LjgzNSA3LjAyNy0yNy43NzktMS40NjgtMjUuMTQ5LTIzLjExMi00NC40NjMtNDguMjg2LTQ1LjAzOEg3Ny4wNDVjLTIxLjM2MyAwLTM4LjkxNi0xNy4yNTktMzguOTE2LTM4LjkwN2gxMTIuNjU2WiIvPjwvc3ZnPg==';

// Indian large-caps, where logo.dev's ticker endpoint is weakest. US/global tickers fall through
// to logo.dev's ticker endpoint (token only).
const STOCK_REGISTRY: Record<string, string> = {
  ...NSE_STOCK_DOMAINS,
  ZOMATO: 'zomato.com',
  TATAMOTORS: 'tatamotors.com',
  SBIN: SBI_LOGO_DATA_URL,
  // NMDC Steel: logo.dev has no logo for its own nmdcsteel.com (nor does Google's favicon), so pin
  // it to the parent NMDC group domain, which logo.dev does cover, instead of falling to initials.
  NSLNISP: 'nmdc.co.in',
  // OLA Electric Mobility: official vector SVG mark on circular black badge so it renders razor-sharp
  // instead of upscaling the tiny 16x16 / 32x32 favicon from olaelectric.com / olacabs.com.
  OLAELEC: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxMDAgMTAwIj48Y2lyY2xlIGN4PSI1MCIgY3k9IjUwIiByPSI1MCIgZmlsbD0iIzAwMDAwMCIvPjxnIHRyYW5zZm9ybT0idHJhbnNsYXRlKDE5LjUsIDM4LjUpIj48cGF0aCBkPSJNNDkuNTc3NiAxMS4yNTExLDU1LjI3NzIgMjEuOTIzN0g2MC44ODI4TDQ5LjU3NzYgMC43ODI4MzdMMzguMjcyNSAyMS45MjM3SDQzLjg3ODFMNDkuNTc3NiAxMS4yNTExWiIgZmlsbD0iI2ZmZmZmZiIvPjxwYXRoIGQ9Ik0zMS4wMjQ4IDE2Ljk3MTdMMzEuMDQwNCAwLjc1MDYwMkgyNi4wOTI0VjIxLjkyMjlIMzUuNjI4M0wzOC4yNzQ1IDE2Ljk3MTdIMzEuMDI0OFoiIGZpbGw9IiNmZmZmZmYiLz48cGF0aCBkPSJNMTIuMjAzNyAxLjA4OTAxZS0wNUM5Ljk2NzAzIC0wLjAwMzA5ODc5IDcuNzc5NzYgMC42NTk4MzQgNS45MTg1NyAxLjkwNDkzQzQuMDU3MzkgMy4xNTAwMyAyLjYwNTk0IDQuOTIxMzMgMS43NDc4NyA2Ljk5NDcyQzAuODg5ODEgOS4wNjgxMSAwLjY2MzY5NSAxMS4zNTA0IDEuMDk4MTQgMTMuNTUyOEMxLjUzMjU4IDE1Ljc1NTMgMi42MDgwNiAxNy43Nzg4IDQuMTg4NDkgMTkuMzY3NUM1Ljc2ODkyIDIwLjk1NjIgNy43ODMyOCAyMi4wMzg2IDkuOTc2NyAyMi40Nzc4QzEyLjE3MDEgMjIuOTE2OSAxNC40NDQgMjIuNjkzMSAxNi41MTA3IDIxLjgzNDZDMTguNTc3MyAyMC45NzYyIDIwLjM0MzkgMTkuNTIxNiAyMS41ODY4IDE3LjY1NUMyMi44Mjk3IDE1Ljc4ODQgMjMuNDkzMiAxMy41OTM3IDIzLjQ5MzIgMTEuMzQ4NUMyMy40OTMyIDguMzQxNDIgMjIuMzA0MiA1LjQ1NzI2IDIwLjE4NzUgMy4zMjk0NkMxOC4wNzA3IDEuMjAxNjYgMTUuMTk5MyAwLjAwNDE3NTgzIDEyLjIwMzcgMS4wODkwMWUtMDVaTTEyLjIwMzcgMTcuNDYyOUMxMC45OTgzIDE3LjQ2NiA5LjgxOTEzIDE3LjExIDguODE1NDEgMTYuNDRDNy44MTE2OSAxNS43NzAxIDcuMDI4NTUgMTQuODE2MiA2LjU2NTE0IDEzLjY5OTNDNi4xMDE3MiAxMi41ODIzIDUuOTc4ODYgMTEuMzUyNCA2LjIxMjExIDEwLjE2NTNDNi40NDUzNiA4Ljk3ODIxIDcuMDI0MjQgNy44ODcyNyA3Ljg3NTQ1IDcuMDMwNTlDOC43MjY2NyA2LjE3MzkxIDkuODExOTYgNS41OTAwMSAxMC45OTM5IDUuMzUyODFDMTIuMTc1OSA1LjExNTYxIDEzLjQwMTQgNS4yMzU3NyAxNC41MTUzIDUuNjk4MDlDMTUuNjI5MiA2LjE2MDQgMTYuNTgxNCA2Ljk0NDA4IDE3LjI1MTQgNy45NDk5MkMxNy45MjE0IDguOTU1NzYgMTguMjc5IDEwLjEzODUgMTguMjc5IDExLjM0ODVDMTguMjc0OSAxMi45NzE2IDE3LjYyOTcgMTQuNTI2NyAxNi40ODQ5IDE1LjY3M0MxNS4zNDAxIDE2LjgxOTIgMTMuNzg5MiAxNy40NjI5IDEyLjE3MjMgMTcuNDYyOUgxMi4yMDM3WiIgZmlsbD0iI2ZmZmZmZiIvPjwvZz48L3N2Zz4=',
};

// --- Bank / wallet registry (Wealth → Assets screen only) -----------------------------
// Deliberately SEPARATE from AMC_REGISTRY even where the keyword is identical: a bank account
// named "HDFC" must resolve to hdfcbank.com, not the fund house's hdfcfund.com, and "Canara"
// to canarabank.com rather than canararobeco.com. Same brand word, different company.
const LIQUID_REGISTRY: BrandEntry[] = [
  // Banks
  { match: ['hdfc'], domain: 'hdfcbank.com' },
  { match: ['icici'], domain: 'icicibank.com' },
  { match: ['state bank of india', 'state bank', 'sbi'], domain: SBI_LOGO_DATA_URL },
  { match: ['axis'], domain: 'axisbank.com' },
  { match: ['kotak'], domain: 'kotak.com' },
  { match: ['canara'], domain: 'canarabank.com' },
  { match: ['bank of baroda', 'bob'], domain: 'bankofbaroda.in' },
  { match: ['punjab national', 'pnb'], domain: 'pnbindia.in' },
  { match: ['union bank'], domain: 'unionbankofindia.co.in' },
  { match: ['idfc first', 'idfc'], domain: 'idfcfirstbank.com' },
  { match: ['indusind'], domain: 'indusind.com' },
  { match: ['yes bank'], domain: 'yesbank.in' },
  { match: ['federal'], domain: 'federalbank.co.in' },
  // CSB was the one bank offered in the card-details issuer picker with no entry here, which meant
  // a card explicitly attributed to it resolved nothing and fell through to the guess.
  { match: ['csb', 'catholic syrian'], domain: 'csb.co.in' },
  { match: ['rbl'], domain: 'rblbank.com' },
  { match: ['idbi'], domain: 'idbibank.in' },
  { match: ['indian bank'], domain: 'indianbank.in' },
  { match: ['bank of india'], domain: 'bankofindia.co.in' },
  { match: ['central bank'], domain: 'centralbankofindia.co.in' },
  { match: ['bandhan'], domain: 'bandhanbank.com' },
  { match: ['au small finance', 'au bank'], domain: 'aubank.in' },
  { match: ['equitas'], domain: 'equitasbank.com' },
  { match: ['ujjivan'], domain: 'ujjivansfb.in' },
  { match: ['karnataka bank'], domain: 'karnatakabank.com' },
  { match: ['south indian bank'], domain: 'southindianbank.com' },
  { match: ['karur vysya', 'kvb'], domain: 'kvb.co.in' },
  { match: ['dbs', 'digibank'], domain: 'dbs.com' },
  { match: ['hsbc'], domain: 'hsbc.co.in' },
  { match: ['citibank', 'citi'], domain: 'citi.com' },
  { match: ['standard chartered'], domain: 'sc.com' },
  { match: ['airtel payments', 'airtel'], domain: 'airtel.in' },
  { match: ['india post', 'ippb'], domain: 'ippbonline.com' },
  // Neobanks / fintech accounts
  { match: ['slice'], domain: 'sliceit.com' },
  { match: ['jupiter'], domain: 'jupiter.money' },
  { match: ['fi money', 'epifi'], domain: 'fi.money' },
  { match: ['niyo'], domain: 'goniyo.com' },
  // Wallets. 'cred' is why this matcher is whole-word: a substring pass would light up on the
  // 'cred' inside "credit".
  { match: ['cred'], domain: 'cred.club' },
  { match: ['amazon pay', 'amazon'], domain: 'amazon.in' },
  { match: ['phonepe', 'phone pe'], domain: 'phonepe.com' },
  { match: ['paytm'], domain: 'paytm.com' },
  { match: ['google pay', 'gpay'], domain: 'pay.google.com' },
  { match: ['mobikwik'], domain: 'mobikwik.com' },
  { match: ['freecharge'], domain: 'freecharge.in' },
  { match: ['ola money', 'ola'], domain: 'olacabs.com' },
  { match: ['uber'], domain: 'uber.com' },
  { match: ['swiggy'], domain: 'swiggy.com' },
  { match: ['zomato'], domain: 'zomato.com' },
  { match: ['flipkart'], domain: 'flipkart.com' },
  { match: ['ajio'], domain: 'ajio.com' },
  { match: ['groww'], domain: 'groww.in' },
  { match: ['zerodha'], domain: 'zerodha.com' },
  { match: ['upstox'], domain: 'upstox.com' },
  { match: ['jio'], domain: 'jio.com' },
  { match: ['irctc'], domain: 'irctc.co.in' },
  { match: ['sodexo', 'pluxee'], domain: 'pluxee.in' },
  // super.money (Flipkart's UPI app), the Transcorp prepaid network, and Tide — the three brands
  // that can legitimately claim one co-branded card. All three resolve, so whichever name the
  // account carries is the mark that shows; see the note in getLiquidLogoUrl.
  { match: ['super.money', 'super money', 'supermoney'], domain: 'super.money' },
  { match: ['cheq chips', 'cheq'], domain: CHEQ_LOGO_DATA_URL },
  { match: ['transcorp'], domain: 'transcorpint.com' },
  { match: ['tide'], domain: 'tide.co' },
  // 7 Ring's name leaves no token liquidBrandGuess will take ("7" is too short, and a digit), so
  // without this its logo was whatever Gemini answered on each device — seven.ooo on one, a
  // logo-less domain (Google's grey globe) on another.
  { match: ['7 ring', 'seven ring', '7ring'], domain: 'seven.ooo' },
  // Transit cards. These are government transit bodies, not brands logo.dev indexes, so they
  // land on the operator's site favicon rather than a clean logo.
  { match: ['namma metro', 'bmrcl', 'bmrc'], domain: 'bmrc.co.in' },
  { match: ['delhi metro', 'dmrc'], domain: 'delhimetrorail.com' },
  { match: ['chennai metro', 'cmrl'], domain: 'chennaimetrorail.org' },
  { match: ['hyderabad metro'], domain: 'ltmetro.in' },
];

// Whole-word match, unlike resolveAmcDomain's substring pass. Account names here are short and
// human ("CRED Wallet", "Metro Card"), so a substring pass produces false hits inside ordinary
// words — 'cred' in "credit", 'ola' in "Volatility". Longest matched keyword still wins, so
// "amazon pay" beats "amazon" and "namma metro" beats a bare "metro" entry if one is ever added.
function resolveLiquidDomain(name: string): string | null {
  return matchRegistry(name, LIQUID_REGISTRY);
}

function matchRegistry(name: string, registry: BrandEntry[]): string | null {
  const n = name.toLowerCase();
  let best: { domain: string; len: number } | null = null;
  for (const entry of registry) {
    for (const kw of entry.match) {
      if (!best || kw.length > best.len) {
        const re = new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
        if (re.test(n)) best = { domain: entry.domain, len: kw.length };
      }
    }
  }
  return best?.domain ?? null;
}

// --- Co-branded credit cards ----------------------------------------------------------
// The PROGRAMME a card is built around — the brand printed biggest on the plastic and the one a
// person names the card by: "Marriott HDFC", "IndiGo IDFC", "Tata Neu HDFC". Checked BEFORE the bank
// for a card, and as a list of its own rather than more rows in LIQUID_REGISTRY, because that list
// lets the longest keyword win: "HDFC Marriott" happened to work only because "marriott" is longer
// than "hdfc", "Amazon ICICI" only because "amazon" outruns "icici", and "IndiGo IDFC" lost outright
// to "idfc". A co-brand is not a longer word for the bank; it is a different answer to the question.
// Whole-word, like the liquid matcher, so 'ola' never lights up inside another word.
const CARD_COBRAND_REGISTRY: BrandEntry[] = [
  // Shopping
  { match: ['amazon pay', 'amazon'], domain: 'amazon.in' },
  { match: ['flipkart'], domain: 'flipkart.com' },
  { match: ['myntra'], domain: 'myntra.com' },
  { match: ['tata neu', 'tataneu', 'neu'], domain: 'tataneu.com' },
  { match: ['shoppers stop'], domain: 'shoppersstop.com' },
  { match: ['snapdeal'], domain: 'snapdeal.com' },
  { match: ['samsung'], domain: 'samsung.com' },
  // Food & dining
  { match: ['swiggy'], domain: 'swiggy.com' },
  { match: ['zomato'], domain: 'zomato.com' },
  { match: ['eazydiner', 'eazy diner', 'easydiner'], domain: 'eazydiner.com' },
  // Travel — airlines, hotels, booking
  { match: ['indigo', '6e rewards', '6e'], domain: 'goindigo.in' },
  { match: ['air india'], domain: 'airindia.com' },
  { match: ['club vistara', 'vistara'], domain: 'airvistara.com' },
  { match: ['spicejet'], domain: 'spicejet.com' },
  { match: ['etihad'], domain: 'etihad.com' },
  { match: ['emirates', 'skywards'], domain: 'emirates.com' },
  { match: ['british airways', 'avios'], domain: 'britishairways.com' },
  { match: ['marriott bonvoy', 'marriott', 'bonvoy'], domain: 'marriott.com' },
  { match: ['makemytrip', 'make my trip', 'mmt'], domain: 'makemytrip.com' },
  { match: ['yatra'], domain: 'yatra.com' },
  { match: ['irctc'], domain: 'irctc.co.in' },
  { match: ['ola'], domain: 'olacabs.com' },
  { match: ['uber'], domain: 'uber.com' },
  // Fuel
  { match: ['indianoil', 'indian oil', 'iocl'], domain: 'iocl.com' },
  { match: ['bpcl', 'bharat petroleum'], domain: 'bharatpetroleum.in' },
  { match: ['hpcl', 'hindustan petroleum'], domain: 'hindustanpetroleum.com' },
  // Payments, telecom, insurance, fintech
  { match: ['super.money', 'super money', 'supermoney'], domain: 'super.money' },
  { match: ['paytm'], domain: 'paytm.com' },
  { match: ['phonepe', 'phone pe'], domain: 'phonepe.com' },
  { match: ['airtel'], domain: 'airtel.in' },
  { match: ['lic'], domain: 'licindia.in' },
  { match: ['bajaj finserv', 'bajaj'], domain: 'bajajfinserv.in' },
  { match: ['jupiter'], domain: 'jupiter.money' },
  { match: ['onecard', 'one card'], domain: 'getonecard.app' },
  { match: ['scapia'], domain: 'scapia.cards' },
  { match: ['kiwi'], domain: 'gokiwi.in' },
  { match: ['slice'], domain: 'sliceit.com' },
];

/** The co-brand a card is built around, from its name, or null for a plain bank card. */
function resolveCardCoBrandDomain(name: string): string | null {
  return matchRegistry(name, CARD_COBRAND_REGISTRY);
}

/** A card with TWO marks: a co-brand programme, and the bank that issues it. Also any card the user
 *  has given a bank logo of its own, which is them saying the card has two. */
export function isCoBrandedCard(account: { name: string; customIssuerLogoUrl?: string }): boolean {
  return !!resolveCardCoBrandDomain(account.name) || !!account.customIssuerLogoUrl?.trim();
}

/** The issuing BANK's logo for a card — its own override, else the issuer named in the card's name or
 *  saved details. Null when no bank can be told; a co-branded card then simply shows one mark. */
export function getCardIssuerLogoUrl(account: { name: string; customIssuerLogoUrl?: string; cardDetails?: { issuer?: BrandKey; issuerName?: string } }): string | null {
  if (account.customIssuerLogoUrl?.trim()) return logoFromDomain(account.customIssuerLogoUrl.trim());
  const issuer = resolveCardIssuer(account.name, account.cardDetails);
  const fromKey = issuer ? resolveLiquidDomain(issuer) : null;
  if (fromKey) return logoFromDomain(fromKey);
  const typed = account.cardDetails?.issuerName?.trim();
  const fromName = typed ? resolveLiquidDomain(typed) : null;
  return fromName ? logoFromDomain(fromName) : null;
}

/** The co-brand's DOMAIN — what a brandmark is looked up by (BrandmarkService). A custom brand logo
 *  entered as a bare domain ("iocl.com") wins over the registry, since it is the user telling us who
 *  the brand is; an image URL can't be looked up, so the registry answers then. */
export function getCardCoBrandDomain(account: { name: string; customLogoUrl?: string }): string | null {
  const registry = resolveCardCoBrandDomain(account.name);
  if (!registry) return null;
  const custom = account.customLogoUrl?.trim().toLowerCase();
  return custom && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(custom) ? custom : registry;
}

/** The co-brand's logo, for the BACK of a card that has no hand-drawn mark (see ViewCardOverlay).
 *  Null for a plain bank card: the bank is already on the front, and printing it again on the back
 *  would read as a co-brand it is not. */
export function getCardCoBrandLogoUrl(account: { name: string }): string | null {
  const domain = resolveCardCoBrandDomain(account.name);
  return domain ? (getCachedBrandLogo(domain) ?? logoFromDomain(domain)) : null;
}

// --- Brand heuristic (liquid accounts the registry misses) ----------------------------
// Words that describe what an account IS rather than who it's with. Stripped before guessing a
// domain, so "AJIO Wallet" reduces to the brand token "ajio".
const LIQUID_NOISE_TOKENS = new Set([
  'wallet', 'wallets', 'pay', 'payment', 'payments', 'balance', 'card', 'cards', 'bank',
  'account', 'acct', 'savings', 'saving', 'current', 'credit', 'debit', 'prepaid',
  'rewards', 'reward', 'points', 'cash', 'money', 'app', 'upi', 'my', 'the',
  'chips', 'chip',
  // Gift cards: "Croma Gift Card", "Croma GC", "Croma e-Gift Voucher" all reduce to "croma".
  'gift', 'gifts', 'giftcard', 'giftcards', 'egift', 'gc', 'voucher', 'vouchers',
]);

// Tokens that survive the strip but are ordinary nouns, not brands. Guessing "<word>.com" for one
// of these resolves to a REAL but unrelated company — metro.com is Metro AG, travel.com is a
// booking portal — which paints a confidently WRONG logo. That's strictly worse than initials,
// which at least admit they don't know. These stay registry-or-Gemini only.
const LIQUID_AMBIGUOUS_TOKENS = new Set([
  'metro', 'travel', 'transit', 'food', 'fuel', 'petrol', 'grocery', 'shopping', 'home',
  'family', 'personal', 'primary', 'secondary', 'main', 'joint', 'emergency', 'daily',
  'monthly', 'office', 'work', 'business', 'salary', 'expense', 'expenses', 'gift',
  'voucher', 'coupon', 'local', 'city', 'physical', 'petty', 'spare', 'misc', 'other',
  'general', 'test', 'demo', 'sample', 'temp', 'new', 'old', 'kids', 'child', 'wife',
  'husband', 'mom', 'dad', 'parents', 'house', 'rent', 'trip', 'holiday', 'vacation',
]);

// Words that name a KIND of holding, not who holds it. An account named only with these
// ("Investment", "Emergency Fund", "FD") has no brand in it to look up, and every lookup tier
// answers one anyway: logo.dev lists a company whose name is literally "Investment"
// (rjinvestmentmanagement.com), so its exact-name check passed and an "Investment" account wore
// Raymond James's logo. Such a name stops at the registry and is otherwise shown as initials.
const GENERIC_HOLDING_TOKENS = new Set([
  'investment', 'investments', 'invest', 'fund', 'funds', 'portfolio', 'deposit', 'deposits',
  'fd', 'fds', 'rd', 'fixed', 'recurring', 'trading', 'demat', 'broker', 'brokerage', 'chit',
  'ppf', 'nps', 'pension', 'retirement', 'insurance', 'loan', 'loans', 'emi', 'sip', 'stock',
  'stocks', 'share', 'shares', 'equity', 'mutual', 'bond', 'bonds', 'crypto', 'corpus',
  'reserve', 'goal', 'goals',
]);

/** True when a name is made only of describing words and at least one of them names a kind of
 *  holding ("Investment", "Emergency Fund", "Main Investments"). The second condition keeps names
 *  like "Metro" on their existing path: the ambiguous words alone are still left to Gemini, which
 *  can tell a metro card's operator from a guess. */
function isGenericHoldingName(name: string): boolean {
  const words = brandQueryOf(name).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.length > 0
    && words.some(w => GENERIC_HOLDING_TOKENS.has(w))
    && words.every(w => GENERIC_HOLDING_TOKENS.has(w) || LIQUID_AMBIGUOUS_TOKENS.has(w));
}

/** Best-effort domain for an unlisted brand, or null when guessing would be reckless.
 *  Deliberately conservative: it only fires when exactly ONE distinctive token survives the noise
 *  strip. Multi-word leftovers ("Big Basket Wallet") are left to Gemini, which can actually look
 *  them up, rather than concatenated into a coin-flip like "bigbasket.com" vs "emergencyfund.com". */
function liquidBrandGuess(name: string): string | null {
  const words = name
    .toLowerCase()
    .replace(/\be-gift/g, 'egift') // keep "e-gift" one token, or its lone "e" counts as a word
    .replace(/[^a-z0-9.\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter(Boolean)
    .filter(w => !LIQUID_NOISE_TOKENS.has(w));

  if (words.length !== 1) return null;
  const brand = words[0];
  if (brand.length < 4) return null;                  // 2-3 letter fragments collide with everything
  if (/^\d/.test(brand)) return null;                 // "2nd", "401k" — not brands
  if (LIQUID_AMBIGUOUS_TOKENS.has(brand)) return null;
  // Already domain-shaped ("super.money") → take it as-is; otherwise assume the .com.
  return brand.includes('.') ? brand : `${brand}.com`;
}

/** The brand part of an account name, for a name search: "Apollo Pharmacy Gift Card" → "Apollo
 *  Pharmacy". Same filler words as the guess above, original spelling kept. */
export function brandQueryOf(name: string): string {
  return name
    .replace(/\be-gift/gi, 'egift')
    .split(/[\s-]+/)
    .filter(w => w && !LIQUID_NOISE_TOKENS.has(w.toLowerCase().replace(/[^a-z0-9.]/g, '')))
    .join(' ')
    .trim();
}

// Liquid accounts key their AI-resolved domain off the account NAME. Prefix keeps them in their own
// namespace inside the shared domainCache, alongside 's:' (stocks) and 'm:' (mutual funds).
function liquidAiKey(name: string): string {
  return `l:${name.toLowerCase()}`;
}

function googleFaviconUrl(domain: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=128`;
}

export function logoFromDomain(domain: string): string {
  if (domain.startsWith('data:') || domain.startsWith('http://') || domain.startsWith('https://')) {
    return domain;
  }
  // No logo.dev token configured → skip img.logo.dev entirely and serve Google's no-key favicon
  // service directly. This is what lets the app show real brand marks with ZERO API keys set.
  if (!hasLogoDevToken()) return googleFaviconUrl(domain);
  // fallback=404 → logo.dev returns a 404 (not a generated single-letter monogram) when it has no
  // logo for the domain, so the <img> errors out and LogoAvatar retries the SAME domain via Google
  // favicons (see faviconFallback there) before finally landing on our 2-letter initials avatar.
  return `https://img.logo.dev/${domain}?token=${encodeURIComponent(getLogoDevToken())}&size=256&retina=true&format=png&fallback=404`;
}

function resolveAmcDomain(name: string): string | null {
  const n = name.toLowerCase();
  let best: { domain: string; len: number } | null = null;
  for (const entry of AMC_REGISTRY) {
    for (const kw of entry.match) {
      if (n.includes(kw) && (!best || kw.length > best.len)) {
        best = { domain: entry.domain, len: kw.length };
      }
    }
  }
  return best?.domain ?? null;
}

function baseTicker(symbol: string): string {
  // Strip Yahoo exchange suffix (.NS/.BO/etc.) and normalize separators.
  return symbol.split('.')[0].replace(/[-&]/g, '_').toUpperCase();
}

type AccountLike = { type: string; name: string; marketSymbol?: string; customLogoUrl?: string; logoOff?: boolean };

/** The user chose initials over the found logo (see Account.logoOff). A custom logo still wins:
 *  setting one is a later, more specific choice, and the sheet clears the flag when it saves one. */
const logoTurnedOff = (account: AccountLike) => !!account.logoOff && !account.customLogoUrl?.trim();

// --- AI-resolved domain cache ---------------------------------------------------------
// Domains resolved by Gemini for holdings AND liquid accounts the static registries miss. Cached
// forever (a brand's domain doesn't change): a positive hit is the hostname, a negative result is
// '' so we never re-ask. Negatives are only stored when a Gemini key was present, so adding a key
// later still triggers a fresh lookup. Keys are namespaced by kind — 's:' stocks, 'm:' mutual
// funds, 'l:' liquid accounts — so a bank and a fund house sharing a name can't collide.
const DOMAIN_CACHE_KEY = 'logo_domain_cache';
const DOMAIN_CACHE_MIGRATION_KEY = 'logo_domain_cache_v2';
const domainCache: Record<string, string> = (() => {
  try {
    const raw = localStorage.getItem(DOMAIN_CACHE_KEY);
    const parsed: Record<string, string> = raw ? JSON.parse(raw) : {};
    // One-time cleanup: the old resolver couldn't tell a transient failure (network/cap) from a
    // genuine "not found" and cached '' for both — so any holding that failed once (common on
    // mobile) was stuck on initials forever. Drop those empties once so they re-resolve under the
    // new logic; a true not-found simply gets re-cached as '' after a clean lookup.
    if (!localStorage.getItem(DOMAIN_CACHE_MIGRATION_KEY)) {
      for (const k of Object.keys(parsed)) if (!parsed[k]) delete parsed[k];
      localStorage.setItem(DOMAIN_CACHE_KEY, JSON.stringify(parsed));
      localStorage.setItem(DOMAIN_CACHE_MIGRATION_KEY, '1');
    }
    return parsed;
  } catch { return {}; }
})();
const inFlight = new Set<string>();

function saveDomainCache() {
  try { localStorage.setItem(DOMAIN_CACHE_KEY, JSON.stringify(domainCache)); } catch { /* ignore */ }
}

// A name logo.dev's search had no exact match for: '' under 'ld:<name>' (a liquid account) or
// 'ld:s:<TICKER>' (a stock), so it isn't searched on every visit. Cleared when the logo.dev secret key changes (a new key, a new try).
const logoDevSearchKey = (name: string) => `ld:${name.toLowerCase()}`;

export function forgetLogoDevSearchMisses(): void {
  let changed = false;
  for (const k of Object.keys(domainCache)) {
    if (k.startsWith('ld:')) { delete domainCache[k]; changed = true; }
  }
  if (changed) saveDomainCache();
}

export const LOGOS_UPDATED_EVENT = 'logosUpdated';
export function notifyLogosUpdated() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(LOGOS_UPDATED_EVENT));
}

// --- Logo image byte-cache (offline support) ------------------------------------------
// URL *resolution* above is synchronous, but the logo IMAGE is a remote fetch (img.logo.dev /
// Google favicon) on every render. In a network-less area or on a cold HTTP cache, stocks/MFs
// therefore fall back to initials (see LogoAvatar). To render real logos offline, we persist the
// image bytes as a base64 data: URL the first time an <img> successfully loads a source, keyed by
// the (token-stripped) source URL. Stored under its OWN localStorage key, deliberately OUTSIDE
// FinanceData, so it never bloats or leaks into exports/backups. It's a pure cache: dropping it
// only costs a re-fetch when back online. On device, CapacitorHttp (enabled in capacitor.config)
// routes fetch() through native HTTP, bypassing CORS; on web a CORS-blocked source just skips
// caching (no regression). Every stored entry is validated as a real image, so a 404/error page
// can't poison the cache.
const LOGO_IMG_CACHE_KEY = 'logo_image_cache';
const LOGO_IMG_CACHE_MAX_BYTES = 2_000_000; // ~2MB budget across all cached logos
const LOGO_IMG_MAX_ASSET_BYTES = 200_000;   // skip any single asset larger than this

let imgCache: Record<string, string> = (() => {
  try {
    const raw = localStorage.getItem(LOGO_IMG_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
})();
const imgInFlight = new Set<string>();

// Drop the token query param so the key is stable across token changes and never stores the
// secret; the cached image is identical regardless of token.
function imgCacheKey(url: string): string {
  try {
    const u = new URL(url);
    u.searchParams.delete('token');
    return u.toString();
  } catch { return url; }
}

function persistImgCache(): void {
  try {
    localStorage.setItem(LOGO_IMG_CACHE_KEY, JSON.stringify(imgCache));
  } catch {
    // QuotaExceeded (or serialization failure) — clear the whole cache once so the app keeps
    // working; logos simply re-fetch online next time. Simpler and safer than partial eviction.
    try { imgCache = {}; localStorage.removeItem(LOGO_IMG_CACHE_KEY); } catch { /* ignore */ }
  }
}

// Google's favicon service answers a domain it has no icon for with a 404 whose body is still a
// valid PNG: a generic grey globe. An <img> paints that body and fires onLoad, never onError, so the
// avatar showed the globe instead of falling through to initials. Only a fetch() can see the status,
// and cacheLogoImage already makes one: on device it goes through CapacitorHttp and gets it; on web
// the host's missing CORS header blocks the fetch, so there the globe goes undetected (as before).
// Recorded permanently, like a negative domain lookup — and keyed by source URL, so a custom logo or
// a newly configured logo.dev token is a different source and gets its own chance.
const LOGO_DEAD_KEY = 'logo_dead_sources';
const deadSources: Set<string> = (() => {
  try {
    const raw = localStorage.getItem(LOGO_DEAD_KEY);
    return new Set<string>(raw ? JSON.parse(raw) : []);
  } catch { return new Set<string>(); }
})();

export function isGoogleFavicon(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.hostname === 'www.google.com' && u.pathname === '/s2/favicons') || u.hostname.endsWith('.gstatic.com');
  } catch { return false; }
}

/** True when this source is known to paint only a placeholder (Google's 404 globe). Synchronous. */
export function isDeadLogo(url: string): boolean {
  return deadSources.has(imgCacheKey(url));
}

/** Cached base64 data: URL for a logo source URL, or null if not yet cached. Synchronous. */
export function getCachedLogo(url: string): string | null {
  return imgCache[imgCacheKey(url)] || null;
}

/** Fire-and-forget: fetch a successfully-displayed logo URL's bytes and persist them as a base64
 *  data URL for offline / cold-cache renders. No-op if already cached, already a data URL, or the
 *  fetch fails or doesn't return a real image. Resolves true when the "logo" that painted turned
 *  out to be Google's 404 placeholder, so the caller can move on to its next source. */
export async function cacheLogoImage(url: string): Promise<boolean> {
  if (!url || url.startsWith('data:')) return false;
  const key = imgCacheKey(url);
  if (imgCache[key] || imgInFlight.has(key)) return false;

  imgInFlight.add(key);
  try {
    const res = await fetch(url);
    if (res.status === 404 && isGoogleFavicon(url)) {
      deadSources.add(key);
      try { localStorage.setItem(LOGO_DEAD_KEY, JSON.stringify([...deadSources])); } catch { /* ignore */ }
      return true;
    }
    if (!res.ok) return false;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/')) return false;        // guard against 404 HTML / text bodies
    if (blob.size > LOGO_IMG_MAX_ASSET_BYTES) return false;    // skip oversized assets
    const dataUrl: string = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    if (!dataUrl.startsWith('data:image/')) return false;      // final sanity check on the encoded result

    // If this entry would push the cache past its budget, reset first (cheap, correct, rare).
    const projected = JSON.stringify(imgCache).length + key.length + dataUrl.length + 8;
    if (projected > LOGO_IMG_CACHE_MAX_BYTES) imgCache = {};

    imgCache[key] = dataUrl;
    persistImgCache();
    // The bytes are in hand, so measure the artwork's shape now rather than making the avatar fetch
    // them again for it. Fire-and-forget: it resolves into the shape cache and is read on next mount.
    void ensureLogoShape(url);
    // No notifyLogosUpdated() here: the image is already on screen from the remote URL, and
    // swapping its src to the freshly-cached data URL would only cause a needless reload/flicker.
    // The cache is consumed on the NEXT mount, where getCachedLogo() serves it from the start.
    return false;
  } catch {
    /* offline / CORS / decode failure — leave uncached; a later successful load retries */
    return false;
  } finally {
    imgInFlight.delete(key);
  }
}

// --- Logo shape analysis (the white-ring fix) -------------------------------------------
// Brand logo sources arrive in two incompatible shapes, and an avatar has to render both inside the
// same circle:
//
//   1. FULL-BLEED icons — the mark already sits on its own opaque square (Uber's black tile, CRED,
//      Amazon Pay, Groww). These should fill the circle edge to edge and be clipped round.
//   2. MARKS ON TRANSPARENCY — a logo centred in a transparent canvas with generous padding. Every
//      logo.dev PNG is one, and so is every small Google favicon: measured, tcs.com / nmdc.co.in /
//      bmrc.co.in come back 16x16 with a 14x14 opaque box, i.e. ~23% of the image is empty.
//
// LogoAvatar used to paint one opaque white circle behind both classes, which is correct for (1) —
// the white is never seen — but for (2) that padding exposes the plate as a white ANNULUS between
// the mark and the clip edge. Which class you got varied per mount (the avatar tries the logo.dev
// URL first and falls back to the favicon on error, and the byte-cache changes what wins next
// time), so the same logo would ring, then not, then ring again. Hence "sometimes".
//
// Neither `cover` nor `contain` fixes both: `cover` leaves the ring on (2), `contain` makes (1)
// float as a square inside a white circle. The distinction isn't knowable from the URL — only from
// the pixels — so measure them once per source and record two things:
//
//   - `plate`: the artwork's OWN outer-edge colour rather than a hardcoded white. A full-bleed icon
//     then has a plate matching the pixels that meet the clip edge, so neither leftover padding nor
//     the antialiased boundary of the border-radius can read as a foreign-coloured rim. This is what
//     handles the near-misses: flipkart.com is 128x128 with a 124x126 opaque box (a 2px transparent
//     border) and ajio.com's edge is semi-transparent (alpha ~210), both of which showed a hairline
//     against white and now blend into their own colour.
//   - `box`: the opaque bounding box, recorded ONLY when the padding is substantial. LogoAvatar
//     zooms that box up to fill the circle, so a 16x16 favicon with 23% padding presents at the same
//     optical size as a full-bleed one. Deliberately not applied to the near-misses above — zooming
//     a 4%-padded square would crop its own corners for no gain.
//
// Reading pixels needs the bytes, and canvas taints on a cross-origin <img> — Google's favicon host
// sends no CORS header, and requesting it with crossOrigin="anonymous" would fail the load outright
// and lose the logo. So the analysis runs off the base64 copy the byte-cache already fetches (a
// data: URL is same-origin, so getImageData works), which on device goes through CapacitorHttp and
// bypasses CORS entirely. Where that fetch can't succeed there is no shape, and the avatar renders
// exactly as it did before — no regression, just no improvement.

export interface LogoShape {
  /** Colour to paint behind the image: the artwork's own edge colour, white if its border is bare. */
  plate: string;
  /** Opaque bounds in natural pixels, present only when the artwork needs zooming to fill. `r` is the
   *  distance from the box's centre to the farthest inked pixel — the radius the circle must clear. */
  box: { nw: number; nh: number; x: number; y: number; w: number; h: number; r: number } | null;
}

const LOGO_SHAPE_CACHE_KEY = 'logo_shape_cache';
// Padding below this is a rounding artifact, not design space — a couple of pixels that the plate
// already hides. Not worth a transform.
const SHAPE_TRIM_MIN_PAD = 0.03;
// A pixel counts as "solid" for edge-colour sampling at this alpha. Antialiased boundary pixels sit
// below it and are excluded, so a soft edge is sampled from the colour behind it, not from its own
// blend with nothing.
const SHAPE_SOLID_ALPHA = 200;
// Alpha above which a pixel is part of the mark at all, for bounding-box purposes.
const SHAPE_VISIBLE_ALPHA = 8;

// null is a real, cacheable answer: "measured, and there is nothing worth recording". undefined
// means not yet measured, which is what makes the avatar kick off an analysis.
let shapeCache: Record<string, LogoShape | null> = (() => {
  try {
    const raw = localStorage.getItem(LOGO_SHAPE_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch { return {}; }
})();
const shapeInFlight = new Map<string, Promise<LogoShape | null>>();

function persistShapeCache(): void {
  try {
    localStorage.setItem(LOGO_SHAPE_CACHE_KEY, JSON.stringify(shapeCache));
  } catch {
    try { shapeCache = {}; localStorage.removeItem(LOGO_SHAPE_CACHE_KEY); } catch { /* ignore */ }
  }
}

/** Measured shape for a logo source, `null` if measured and unremarkable, `undefined` if unmeasured.
 *  Synchronous, so a source measured in an earlier session renders correctly on its FIRST paint. */
export function getLogoShape(url: string): LogoShape | null | undefined {
  if (!url) return null;
  return shapeCache[imgCacheKey(url)];
}

function measure(img: HTMLImageElement): LogoShape | null {
  const nw = img.naturalWidth, nh = img.naturalHeight;
  if (!nw || !nh) return null;
  // Analyse at most 128px a side: a favicon is smaller anyway, and a 256px logo.dev PNG measures
  // identically at half resolution while scanning a quarter of the pixels.
  const scale = Math.min(1, 128 / Math.max(nw, nh));
  const w = Math.max(1, Math.round(nw * scale)), h = Math.max(1, Math.round(nh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const at = (x: number, y: number) => (y * w + x) * 4;

  // Opaque bounding box.
  const bounds = opaqueBounds(data, w, h, SHAPE_VISIBLE_ALPHA);
  if (!bounds) return null;   // fully transparent image — nothing to measure
  const { minX, minY, maxX, maxY } = bounds;

  const boxW = maxX - minX + 1, boxH = maxY - minY + 1;

  // Sample the artwork's colour ALONG THE CIRCLE WHERE THE CLIP EDGE WILL LAND, rather than along the
  // canvas edge or the bounding box. That matters because these sources turn out not to be square
  // tiles at all: measured, most are round or heavily-rounded icons drawn to the full canvas — AJIO,
  // Groww, Flipkart and Uber's favicon are all essentially circles, with only 2%-52% of their
  // bounding box's perimeter inked. Sampling any rectangle therefore reads mostly empty corner and
  // reports "no background" for artwork that plainly has one.
  //
  // Taking the sample on the seam itself makes the match correct by construction: whatever pixels
  // meet the rounded clip edge are exactly the pixels the plate has to agree with. Drawn at 94% of
  // the radius, just inside the boundary, so an antialiased outer edge doesn't dilute it.
  let r = 0, g = 0, b = 0, wsum = 0, seen = 0;
  const seamR = 0.94 * Math.min(w, h) / 2, mx = w / 2, my = h / 2;
  for (let i = 0; i < 180; i++) {
    const t = (i / 180) * Math.PI * 2;
    const x = Math.round(mx + Math.cos(t) * seamR), y = Math.round(my + Math.sin(t) * seamR);
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    seen++;
    const p = at(x, y), a = data[p + 3];
    if (a < SHAPE_SOLID_ALPHA) continue;
    const k = a / 255;
    r += data[p] * k; g += data[p + 1] * k; b += data[p + 2] * k; wsum += k;
  }

  const pad = 1 - Math.max(boxW / w, boxH / h);
  const hex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');

  // A solid seam means the artwork carries its own background right up to the clip edge — a tile or a
  // full-canvas round icon. Plate = that colour, and the artwork renders edge to edge exactly as
  // before. What changes is that the seam is now invisible: a rounded corner, a couple of pixels of
  // leftover transparent margin, and the antialiased boundary of the border-radius all blend into the
  // brand's own colour instead of flashing white. That last one is why the ring came and went while
  // scrolling — the boundary's coverage shifts with the row's sub-pixel offset.
  if (wsum / Math.max(1, seen) > 0.6 && pad < SHAPE_TRIM_MIN_PAD) {
    return { plate: `#${hex(r / wsum)}${hex(g / wsum)}${hex(b / wsum)}`, box: null };
  }

  // Otherwise the mark floats on transparency (a logo glyph in a 16px favicon, a logo.dev wordmark).
  // No background exists to borrow, so the plate stays white — brand marks are drawn for light
  // backgrounds, and falling through to the card colour would sink a dark mark into the dark theme.
  // White is not a rim here, because the mark gets zoomed to fill the circle below.
  if (pad < SHAPE_TRIM_MIN_PAD) return { plate: '#ffffff', box: null };

  // How far the ink actually reaches from the box's centre. The box's own diagonal would be the
  // conservative answer, but it assumes ink in the corners: for the round or roughly-round marks most
  // brands use, measuring the real extent lets the artwork grow until it touches the circle instead
  // of stopping at an imaginary square, which is the difference between a logo that fills its avatar
  // and one marooned in white. Nothing is ever clipped either way.
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  let r2 = 0;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (data[at(x, y) + 3] <= SHAPE_VISIBLE_ALPHA) continue;
      const d = (x - cx) * (x - cx) + (y - cy) * (y - cy);
      if (d > r2) r2 = d;
    }
  }
  // Back to natural pixels: the analysis was downscaled, but the avatar scales the full-size image.
  return {
    plate: '#ffffff',
    box: {
      nw, nh,
      x: minX / scale, y: minY / scale, w: boxW / scale, h: boxH / scale,
      r: Math.sqrt(r2) / scale
    }
  };
}

/** Measure a logo source's shape, from the cached bytes when present or by fetching them. Resolves
 *  to the shape (`null` when unremarkable or unmeasurable) and memoises the answer. */
export async function ensureLogoShape(url: string): Promise<LogoShape | null> {
  if (!url) return null;
  const key = imgCacheKey(url);
  if (key in shapeCache) return shapeCache[key];
  const pending = shapeInFlight.get(key);
  if (pending) return pending;

  const run = (async (): Promise<LogoShape | null> => {
    try {
      let dataUrl = url.startsWith('data:') ? url : imgCache[key];
      if (!dataUrl) {
        // Not cached yet (or caching is impossible here) — fetch the bytes for the analysis only.
        // cacheLogoImage persists them separately; this deliberately doesn't, to keep the byte
        // cache's size accounting and validation in one place.
        const res = await fetch(url);
        if (!res.ok) return null;
        const blob = await res.blob();
        if (!blob.type.startsWith('image/')) return null;
        dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
      }
      if (!dataUrl.startsWith('data:image/')) return null;
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('decode failed'));
        el.src = dataUrl as string;
      });
      const shape = measure(img);
      // An SVG decodes with no intrinsic size in some engines; measure() returns null and we cache
      // that, which simply leaves the avatar on its previous behaviour for that source.
      shapeCache[key] = shape;
      // Every production caller measures a remote URL, whose key is a few dozen bytes. A data: URL
      // would key the entry by its entire base64 payload, so keep those in memory only rather than
      // writing a megabyte of key into localStorage.
      if (!key.startsWith('data:')) persistShapeCache();
      return shape;
    } catch {
      // Offline, CORS-blocked, or a decode failure. Deliberately NOT cached as null: the next
      // successful load should get another go at measuring.
      return null;
    } finally {
      shapeInFlight.delete(key);
    }
  })();
  shapeInFlight.set(key, run);
  return run;
}

// Stocks key off the (stable) ticker; MFs off the scheme name.
function aiCacheKey(account: AccountLike): string {
  return account.type === 'stocks'
    ? `s:${(account.marketSymbol || account.name).toUpperCase()}`
    : `m:${account.name.toLowerCase()}`;
}

function stockRegistryUrl(symbol: string | undefined): string | null {
  if (!symbol) return null;
  const domain = STOCK_REGISTRY[baseTicker(symbol)];
  return domain ? logoFromDomain(domain) : null;
}

// logo.dev's ticker endpoint (token only) — an optimistic guess that 404s (→ initials fallback)
// for tickers it doesn't know. Used only as a last resort, after the AI-resolved domain.
function stockTickerGuessUrl(symbol: string | undefined): string | null {
  if (!symbol) return null;
  const token = getLogoDevToken();
  if (!token) return null;
  // fallback=404 so an unknown ticker 404s into our initials avatar instead of logo.dev's monogram.
  return `https://img.logo.dev/ticker/${encodeURIComponent(baseTicker(symbol))}?token=${encodeURIComponent(token)}&size=256&retina=true&format=png&fallback=404`;
}

/** Logo URL for a mutual-fund holding (resolved from its scheme name), or null if no AMC match. */
export function getMFLogoUrl(accountName: string): string | null {
  const domain = resolveAmcDomain(accountName);
  return domain ? logoFromDomain(domain) : null;
}

/** Logo URL for a liquid account — bank, e-wallet, debit card, rewards wallet — resolved from its
 *  NAME, or null for the initials fallback. Synchronous and offline-safe.
 *
 *  Order: static registry → Gemini-resolved domain (cached from a prior ensureLiquidLogo run) →
 *  conservative brand heuristic. The registry wins because it's curated and disambiguates brands
 *  that share a word ("HDFC" the bank vs. the fund house); the cache outranks the heuristic because
 *  a looked-up domain beats a guessed one.
 *
 *  Physical cash and offset ledgers are skipped past the heuristic/AI tiers entirely: neither is a
 *  brand, and a name like "Petty Cash" or "Offset Ledger" has no logo to find — LogoAvatar renders
 *  their WalletMinimal / Scale glyph instead.
 *
 *  Consequence worth knowing: the account NAME picks the logo. A card that could carry any of
 *  several brands (issuer network vs. app vs. card brand) shows whichever one the name mentions.
 *
 *  Used only by the Wealth → Assets screen's liquid rows; the Accounts tab keeps its own avatars. */
export function getLiquidLogoUrl(account: AccountLike): string | null {
  if (account.customLogoUrl?.trim()) return logoFromDomain(account.customLogoUrl.trim());
  if (logoTurnedOff(account)) return null;

  const registry = resolveLiquidDomain(account.name);
  if (registry) return logoFromDomain(registry);

  if (account.type === 'cash' || account.type === 'offset') return null;
  // Checked before the cache too, so an answer cached before this rule existed stops showing.
  if (isGenericHoldingName(account.name)) return null;

  const aiDomain = domainCache[liquidAiKey(account.name)];
  if (aiDomain) return logoFromDomain(aiDomain);

  const guess = liquidBrandGuess(account.name);
  return guess ? logoFromDomain(guess) : null;
}

/**
 * Best-known logo for a CREDIT CARD — its row in the Cards tree, and its detail hero.
 *
 * Same chain as getLiquidLogoUrl with ONE step inserted: when the card's name resolves nothing, the
 * issuing bank named in its saved details gets a turn before liquidBrandGuess does. The order is the
 * whole point of having a separate function.
 *
 * Without it, a card called "Signature" — one word, four or more letters, in no registry — reaches
 * the guess, which assumes signature.com and renders a real but entirely unrelated company's logo on
 * the row. A wrong mark shown confidently is worse than a monogram, and worse still when the card's
 * own details say "Axis Bank" and we ignored them.
 *
 * The name still wins over the issuer, which is deliberate: a co-branded card is the co-brand's
 * (Jupiter, not CSB) — that is the mark printed on the plastic and the one on its detail hero.
 */
export function getCardLogoUrl(account: AccountLike & { cardDetails?: { issuer?: BrandKey } }): string | null {
  if (logoTurnedOff(account)) return null;
  const custom = account.customLogoUrl?.trim();
  const coBrandDomain = getCardCoBrandDomain(account);
  const fromBrandApi = coBrandDomain && (!custom || custom.toLowerCase() === coBrandDomain)
    ? getCachedBrandLogo(coBrandDomain)
    : null;
  if (fromBrandApi) return fromBrandApi;

  if (custom) return logoFromDomain(custom);

  // The programme before the bank — see CARD_COBRAND_REGISTRY.
  const coBrand = resolveCardCoBrandDomain(account.name);
  if (coBrand) return logoFromDomain(coBrand);

  const registry = resolveLiquidDomain(account.name);
  if (registry) return logoFromDomain(registry);

  // The BrandKey doubles as the registry keyword for every bank the issuer picker offers
  // ('hdfc', 'axis', 'csb', …), so it can be looked up directly.
  const issuer = resolveCardIssuer(account.name, account.cardDetails);
  const issuerDomain = issuer ? resolveLiquidDomain(issuer) : null;
  if (issuerDomain) return logoFromDomain(issuerDomain);

  const aiDomain = domainCache[liquidAiKey(account.name)];
  if (aiDomain) return logoFromDomain(aiDomain);

  const guess = liquidBrandGuess(account.name);
  return guess ? logoFromDomain(guess) : null;
}

/** Fire-and-forget: for a liquid account the static registry can't resolve, ask Gemini for its
 *  brand domain once, cache it permanently, and emit LOGOS_UPDATED_EVENT so listeners re-render.
 *  Mirrors ensureAssetLogo. No-op without a Gemini key — and deliberately caches NOTHING in that
 *  case, so adding a key later still triggers a fresh lookup. */
export async function ensureLiquidLogo(account: AccountLike): Promise<void> {
  if (account.customLogoUrl?.trim()) return; // custom override set by user
  if (logoTurnedOff(account)) return; // the user chose initials
  if (account.type === 'cash' || account.type === 'offset') return; // neither has a brand to resolve
  if (resolveLiquidDomain(account.name)) return; // already covered deterministically
  if (isGenericHoldingName(account.name)) return; // no brand in the name to look up

  const key = liquidAiKey(account.name);
  if (key in domainCache || inFlight.has(key)) return;

  inFlight.add(key);
  try {
    // logo.dev's name search first (only with its secret key; ~free, and no Search quota to share
    // with gold and silver prices). A name it couldn't place is remembered, so it isn't asked again.
    const query = brandQueryOf(account.name);
    const searchKey = logoDevSearchKey(account.name);
    if (query && !(searchKey in domainCache)) {
      const found = await searchLogoDevDomain(query);
      if (found) {
        domainCache[key] = found;
        saveDomainCache();
        notifyLogosUpdated();
        return;
      }
      if (found === null) { domainCache[searchKey] = ''; saveDomainCache(); }
    }

    if (!(await hasGeminiKey())) return; // no key → skip without caching, so a future key retries
    const domain = await resolveBrandDomain(
      `${account.name} (Indian bank, fintech, e-wallet, card issuer or consumer brand)`
    );
    domainCache[key] = domain || '';
    saveDomainCache();
    if (domain) notifyLogosUpdated();
  } catch {
    /* transient failure — leave uncached so it retries next session */
  } finally {
    inFlight.delete(key);
  }
}

/** Best-known logo URL for an investment account right now, or null for the initials fallback.
 *  Order: static registry → looked-up domain (logo.dev name search for stocks, else Gemini) →
 *  (stocks) logo.dev ticker guess. */
export function getAssetLogoUrl(account: AccountLike): string | null {
  if (account.customLogoUrl?.trim()) return logoFromDomain(account.customLogoUrl.trim());
  if (logoTurnedOff(account)) return null;

  if (account.type !== 'mutual_funds' && account.type !== 'stocks') return null;

  const registry = account.type === 'mutual_funds' ? getMFLogoUrl(account.name) : stockRegistryUrl(account.marketSymbol);
  if (registry) return registry;

  const aiDomain = domainCache[aiCacheKey(account)];
  if (aiDomain) return logoFromDomain(aiDomain);

  return account.type === 'stocks' ? stockTickerGuessUrl(account.marketSymbol) : null;
}

/** Fire-and-forget: for a holding the static registry can't resolve, ask Gemini for its domain
 *  once, cache it, and emit LOGOS_UPDATED_EVENT so listeners re-render with the real logo. */
export async function ensureAssetLogo(account: AccountLike): Promise<void> {
  if (account.customLogoUrl?.trim()) return; // custom override set by user
  if (logoTurnedOff(account)) return; // the user chose initials
  if (account.type !== 'mutual_funds' && account.type !== 'stocks') return;

  const registry = account.type === 'mutual_funds' ? resolveAmcDomain(account.name) : (account.marketSymbol ? STOCK_REGISTRY[baseTicker(account.marketSymbol)] : null);
  if (registry) return; // already covered deterministically

  const key = aiCacheKey(account);
  if (key in domainCache || inFlight.has(key)) return;

  inFlight.add(key);
  try {
    // A stock: logo.dev's name search by company name first, as for liquid accounts. Not for a
    // mutual fund: its logo is its fund house's, which a scheme name ("… Large and Midcap Fund
    // Direct Growth") never matches by name; the fund-house list above is what finds it.
    const searchKey = `ld:${key}`;
    const company = account.name.trim();
    if (account.type === 'stocks' && company && !(searchKey in domainCache)) {
      const found = await searchLogoDevDomain(company, COMPANY_FORM_WORDS);
      if (found) {
        domainCache[key] = found;
        saveDomainCache();
        notifyLogosUpdated();
        return;
      }
      if (found === null) { domainCache[searchKey] = ''; saveDomainCache(); }
    }

    if (!(await hasGeminiKey())) return; // no key → skip without caching, so a future key retries
    const query = account.type === 'mutual_funds'
      ? `${account.name} (Indian mutual fund house / AMC)`
      : `${account.name}${account.marketSymbol ? ` (NSE/BSE ticker ${baseTicker(account.marketSymbol)})` : ''} (Indian listed company)`;
    const domain = await resolveBrandDomain(query);
    domainCache[key] = domain || '';
    saveDomainCache();
    if (domain) notifyLogosUpdated();
  } catch {
    /* transient failure — leave uncached so it retries next session */
  } finally {
    inFlight.delete(key);
  }
}
