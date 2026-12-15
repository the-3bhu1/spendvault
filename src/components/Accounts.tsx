import { Fragment, useState, useRef, useEffect, useMemo, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { format, parseISO } from 'date-fns';
import { useFinance } from '../FinanceContext';
import { Pencil, Trash2, Plus, FileText, CreditCard, Check, X, RefreshCw, ChevronDown, CalendarDays, Nfc, ScanLine, Ticket, Landmark, Loader2 } from 'lucide-react';
import { fetchStockPrice, fetchMFNav, getCachedPrice, fetchPricesForSymbols, isCacheFresh, searchMFByName, searchStockByName, fetchCommodityPriceINR, getCachedCommodityPriceINR, isCommodityCacheFresh, getCommodityVendorFound } from '../services/MarketDataService';
import type { MFSearchResult, StockSearchResult } from '../services/MarketDataService';
import { getCommodityVendor } from '../services/GeminiConfig';
import { CustomPicker } from './CustomPicker';
import CustomDatePicker from './CustomDatePicker';
import GiftCardFields, { ScanTag } from './GiftCardFields';
import type { ScanMark } from '../services/giftCardParse';
import { GiftCardSheet, CheckBalanceLink } from './GiftCardSheet';
import BankDetailsFields from './BankDetailsFields';
import { BankDetailsSheet } from './BankDetailsSheet';
import { bankDetailsErrors, cleanBankDetails, maskedAccountNumber } from '../services/bankDetails';
import { giftCardDaysLeft, GIFT_CARD_WARN_DAYS } from '../services/GiftCardService';
import { getAccountEmoji, getAccountGroupLabel, sortByAccountType } from './transactionIcons';
import { giftCardPurchaseLegs } from '../services/GiftCardDiscountService';
import { NumericInput } from './NumericInput';
import ConfirmDialog from './ConfirmDialog';
import type { Account, AccountType, CardDetails, CardFees, CardNetwork, BrandKey, IssuerMark, RoundingRule, EPFContributionBasis, EPFSalaryRevision } from '../types';
import { notifyLogosUpdated } from '../services/LogoService';
import { CardBrandLogo, CardIssuerMark, brandLabel, BRAND_INK } from './CardBrandLogo';
import { resolveCardIssuer, resolveIssuerMark, linkedBankOf, cardMovableTransactions, debitCardMonthSpend } from '../utils';
import { calculateEPFProjection } from '../utils/epfEngine';
import { generateId, formatCurrency, getCurrentMonthStr, calculateBalance, calculateCycleBalance, getLatestBilledCycle, getOrdinalSuffix, affectsRupeeBalance, cardEarnsCashback, cardRewardOn, isUnitDenominated, rewardUnitBalance, rewardPointsToRupees, rupeesToRewardPoints, rupeeLedgerAmount, rewardPointsAdjustmentFor } from '../utils';
import { getCardCycleFigures } from '../services/CardDuesService';
import { getCardYear } from '../services/CardYearService';
import { lastBillOf, planCardStart } from '../services/CardStartService';
import { scrollToFirstError } from '../utils/formErrors';
import { CardNetworkLogo, NETWORK_LABELS } from './CardNetworkLogo';
import { ViewCardOverlay } from './ViewCardOverlay';
import { ScrollToTopButton } from './ScrollToTopButton';
import { getNfcAvailability, startCardScan, CARD_NFC_ERROR_TEXT } from '../services/CardNfcService';
import type { ScannedCard } from '../services/CardNfcService';
import { isCardScanAvailable, scanCardWithCamera, CARD_SCAN_ERROR_TEXT } from '../services/CardScanService';
import type { CardScanErrorCode } from '../services/CardScanService';
import { hapticTap } from '../utils/haptics';
import { AccountRail } from './AccountRail';


/**
 * How a card charges, as the one choice that decides which fee fields exist.
 *
 * A SHAPE FIRST, THEN THE AMOUNTS. Loose "joining fee" and "annual fee" boxes made the commonest
 * card in the country — lifetime free — a card you describe by leaving two things blank, which is
 * indistinguishable from not having filled the form in. Picking the shape says it outright, and it
 * is also what makes the amounts safe to require: a mode with an annual fee in its name cannot be
 * saved without one.
 *
 * First-year-free is NOT a fourth mode. It is a property of a card that has an annual fee — "free
 * for the first year, ₹1,000 after" — so it rides as a checkbox on both fee-charging modes rather
 * than doubling the list.
 */
type FeeMode = 'ltf' | 'annual' | 'joining_annual';

const FEE_MODE_OPTIONS = [
  { id: 'ltf', name: 'Lifetime free', subtext: 'No joining fee, no annual fee' },
  { id: 'annual', name: 'Annual fee', subtext: 'Charged every renewal' },
  { id: 'joining_annual', name: 'Joining + Annual fee', subtext: 'One-time at issue, then every renewal' },
];

/**
 * Which mode an existing card is in.
 *
 * Reads the annual fee first because that is what separates lifetime free from everything else, and
 * only then asks whether a joining fee was charged. A card saved under 'annual' has no joiningFee
 * key at all — see buildCardFees — so this round-trips what the form wrote.
 */
const feeModeOf = (fees?: CardFees): FeeMode => {
  if (!fees?.annualFee) return 'ltf';
  return fees.joiningFee !== undefined ? 'joining_annual' : 'annual';
};

/**
 * The fee block to store, built from the mode rather than from whatever the inputs happen to hold.
 *
 * Wholesale, not field by field. Switching from 'joining_annual' to 'annual' has to actually DROP
 * the joining fee — left behind it would keep reading as a joining-fee card for ever, and the user
 * has already said otherwise. 'ltf' clears the block entirely, which is what makes "no fee data"
 * and "lifetime free" distinguishable everywhere downstream (see CardFees in types.ts).
 */
const buildCardFees = (mode: FeeMode, draft?: CardFees): CardFees | undefined => {
  if (mode === 'ltf') return undefined;
  const fees: CardFees = { annualFee: draft?.annualFee };
  if (mode === 'joining_annual') fees.joiningFee = draft?.joiningFee ?? 0;
  if (draft?.firstYearFree) fees.firstYearFree = true;
  if (draft?.waiverSpend !== undefined) fees.waiverSpend = draft.waiverSpend;
  return fees;
};

const issuerMarkLabel = (mark: IssuerMark): string =>
  'brand' in mark ? brandLabel(mark.brand) : mark.name;

// ── Holdings rows (mutual funds, stocks, gold/silver) ───────────────────────────────────────────
// Two rows under the value/invested header, laid out as one grid that reads the same way as that
// header — LEFT is what the holding is worth now, RIGHT is what you paid:
//
//     CURRENT NAV   |   AVG NAV           ← price now vs your average cost: the comparison you make
//     TOTAL UNITS   |   P&L (+x%)         ← quantity, and the result of the line above times it
//
// The average is derived from stored figures alone, so it renders whatever state the live price is
// in (loading, failed, never fetched, no market symbol at all). The refresh control sits beside the
// price it refreshes rather than out by the P&L.
const HOLDING_ROW_STYLE = { padding: '0.65rem 1rem', borderTop: '1px solid var(--border-color)', backgroundColor: 'var(--bg-hover)' } as const;
const holdingValueStyle = (color: string) => ({ color, fontSize: '0.95rem', fontWeight: 700 }) as const;
const fmtPrice = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function HoldingStat({ label, end, children }: { label: ReactNode; end?: boolean; children: ReactNode }) {
  return (
    <div className="flex-col gap-0" style={{ minWidth: 0, ...(end ? { alignItems: 'flex-end', textAlign: 'right' } : {}) }}>
      <span className="text-mono text-muted text-xs">{label}</span>
      {children}
    </div>
  );
}

function PnlStat({ pnl, pct }: { pnl: number; pct: number }) {
  const pos = pnl >= 0;
  return (
    <HoldingStat label={<>P&amp;L ({pos ? '+' : ''}{pct.toFixed(2)}%)</>} end>
      <span style={holdingValueStyle(pos ? 'var(--success)' : 'var(--danger)')}>
        {pos ? '+' : '-'}₹{Math.abs(pnl).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
      </span>
    </HoldingStat>
  );
}

function PriceRefreshButton({ title, isRefreshing, isFailed, isFresh, onClick }: {
  title: string; isRefreshing: boolean; isFailed: boolean; isFresh: boolean; onClick: () => void;
}) {
  return (
    <button
      className="btn btn-secondary"
      style={{ width: '32px', height: '32px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, borderColor: isFailed && !isRefreshing ? 'var(--danger)' : !isFresh ? 'var(--success)' : undefined, color: !isFresh && !isRefreshing ? 'var(--success)' : undefined }}
      title={title}
      disabled={isRefreshing}
      onClick={onClick}
    >
      <RefreshCw size={13} className={isRefreshing ? 'icon-spin' : ''} />
    </button>
  );
}

/** Label over the control that fetches a price nobody has fetched yet, or over the retry link once
 *  a fetch has failed. Takes the price's slot in the row so the average stays where it always is. */
function PriceNotLoaded({ label, failedText, fetchText, isFailed, isRefreshing, onFetch }: {
  label: string; failedText: string; fetchText: string; isFailed: boolean; isRefreshing: boolean; onFetch: () => void;
}) {
  return (
    <HoldingStat label={label}>
      {isFailed && !isRefreshing
        ? <span style={{ fontSize: '0.72rem', color: 'var(--danger)', marginTop: '0.15rem' }}>{failedText} · <button style={{ background: 'none', border: 'none', color: 'var(--accent)', fontSize: '0.72rem', cursor: 'pointer', padding: 0 }} onClick={onFetch}>Retry</button></span>
        : <button className="btn btn-secondary" style={{ fontSize: '0.7rem', padding: '0.3rem 0.75rem', marginTop: '0.25rem', alignSelf: 'flex-start' }} onClick={onFetch}>{fetchText}</button>
      }
    </HoldingStat>
  );
}

// The Account Name hint follows the type picked below it: "HDFC Millennia" is a credit card, and read
// as the example for a gift card or a cash wallet it suggested the wrong thing to type.
const ACCOUNT_NAME_PLACEHOLDER: Record<string, string> = {
  bank_account: 'e.g. HDFC Savings',
  credit_card: 'e.g. HDFC Millennia',
  debit_card: 'e.g. SBI Debit Card',
  cash: 'e.g. Wallet Cash',
  e_wallet: 'e.g. Amazon Pay',
  gift_card: 'e.g. Croma',
  rewards: 'e.g. CRED Coins',
  epf: 'e.g. EPF',
  stocks: 'e.g. Reliance Industries',
  mutual_funds: 'e.g. Parag Parikh Flexi Cap',
  commodity: 'e.g. Digital Gold',
  offset: 'e.g. Trip Offsets',
};

export default function Accounts({ onViewStatement, reveal }: { onViewStatement: (acc: Account) => void; reveal?: { id: string; n: number } | null }) {
  const { data, addAccount, updateAccount, archiveAccount, restoreAccount, addTransaction } = useFinance();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [viewingCard, setViewingCard] = useState<Account | null>(null);
  const [viewingGiftCard, setViewingGiftCard] = useState<Account | null>(null);
  const [viewingBankDetails, setViewingBankDetails] = useState<Account | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [linkConfirm, setLinkConfirm] = useState<{ cardName: string; bankName: string; moving: number; ownBalance: number } | null>(null);
  const [cardPromptBank, setCardPromptBank] = useState<Account | null>(null);
  const [datePickerTarget, setDatePickerTarget] = useState<{ type: 'joining' | 'revision' | 'cardOpened' | 'giftExpiry'; index?: number } | null>(null);
  // How the open card charges. Held beside newAccount rather than derived from it on every render:
  // picking 'Joining + annual' has to show the joining-fee box BEFORE anything is typed into it,
  // and a mode derived from the amounts would flip straight back while the box was still empty.
  const [feeMode, setFeeMode] = useState<FeeMode>('ltf');
  const [prices, setPrices] = useState<Record<string, number>>(() => {
    const cached: Record<string, number> = {};
    data.accounts
      .filter(a => (a.type === 'stocks' || a.type === 'mutual_funds') && a.marketSymbol)
      .forEach(a => { const p = getCachedPrice(a.marketSymbol!); if (p !== null) cached[a.marketSymbol!] = p; });
    data.accounts
      .filter(a => a.type === 'commodity' && a.marketSymbol)
      .forEach(a => { const p = getCachedCommodityPriceINR(a.marketSymbol!); if (p !== null) cached[a.marketSymbol!] = p; });
    return cached;
  });
  const [refreshingSymbols, setRefreshingSymbols] = useState<Set<string>>(new Set());
  const [failedSymbols, setFailedSymbols] = useState<Set<string>>(new Set());

  const setSymbolRefreshing = (sym: string, on: boolean) => {
    setRefreshingSymbols(prev => { const s = new Set(prev); if (on) s.add(sym); else s.delete(sym); return s; });
  };

  const markSymbolFailed = (sym: string) => {
    setFailedSymbols(prev => new Set(prev).add(sym));
    setTimeout(() => setFailedSymbols(prev => { const s = new Set(prev); s.delete(sym); return s; }), 3000);
  };

  useEffect(() => {
    const handleGlobalBack = (e: Event) => {
      if (viewingCard) {
        setViewingCard(null);
        e.preventDefault();
      } else if (linkConfirm) {
        setLinkConfirm(null);
        e.preventDefault();
      } else if (cardPromptBank) {
        setCardPromptBank(null);
        e.preventDefault();
      } else if (isModalOpen) {
        setIsModalOpen(false);
        e.preventDefault();
      } else if (deleteConfirmId) {
        setDeleteConfirmId(null);
        e.preventDefault();
      }
    };
    window.addEventListener('appBackButton', handleGlobalBack);
    return () => window.removeEventListener('appBackButton', handleGlobalBack);
  }, [viewingCard, isModalOpen, deleteConfirmId, linkConfirm, cardPromptBank]);

  /* EVERY SYMBOL THAT STILL WANTS A PRICE, tagged with where to get it, deduped and sorted into one
     string. This is the effect's dependency, and it is a string rather than `data.accounts` on
     purpose: the accounts array changes identity whenever ANY account is touched — a bank renamed, a
     balance moved — and depending on it would re-run the fetch and re-raise the skeletons over rows
     that already have their prices. This changes only when the WORK changes.
  
     It also carries everything the effect needs, so the effect can read the key and nothing else. */
  const priceWork = useMemo(() => {
    const parts: string[] = [];
    for (const a of data.accounts) {
      if (a.archived || !a.marketSymbol) continue;
      if (a.type === 'stocks') parts.push(`stock:${a.marketSymbol}`);
      else if (a.type === 'mutual_funds') parts.push(`mf:${a.marketSymbol}`);
      // A manual price override needs no lookup — and skipping it is what keeps a Gemini call
      // from being spent on a figure the user has already supplied.
      else if (a.type === 'commodity' && a.manualPricePerGram === undefined) parts.push(`commodity:${a.marketSymbol}`);
    }
    return [...new Set(parts)].sort().join('|');
  }, [data.accounts]);

  /* Symbols a fetch has already been started for, so a re-run only picks up what is new. A ref, not
     state: reading it must not itself be a reason to re-run. */
  const requestedSymbols = useRef(new Set<string>());

  /* WHY THIS RE-RUNS AT ALL. It used to be a mount-only [] effect, and the comment below explains
     why that looked safe — the tab never unmounts, so it fired once and the shared cache kept it
     current. What it missed is an account that did not exist at mount: add a stock or a commodity
     (or restore a backup containing one) and its row sat without a price until the app was
     restarted, because nothing else on this screen ever asks for one.
  
     Re-running is close to free. MarketDataService TTL-caches every source — 5 min for stocks, 8 h
     for MF NAVs, 1 h for commodities — and the commodity path refuses a force flag outright so that
     repeated refreshes cannot burn the Gemini quota. A re-run for symbols already held is a few map
     lookups, and the filter below means it does not even reach them. */
  useEffect(() => {
    if (!priceWork) return;
    const wanted = priceWork.split('|').map(part => {
      const i = part.indexOf(':');
      return { kind: part.slice(0, i), symbol: part.slice(i + 1) };
    }).filter(w => !requestedSymbols.current.has(w.symbol));
    if (!wanted.length) return;
    wanted.forEach(w => requestedSymbols.current.add(w.symbol));

    const stockMfItems = wanted
      .filter(w => w.kind !== 'commodity')
      .map(w => ({ symbol: w.symbol, kind: w.kind as 'stock' | 'mf' }));
    const commoditySyms = wanted.filter(w => w.kind === 'commodity').map(w => w.symbol);

    // Skeletons over the rows being fetched below, and only those rows — `wanted` is already
    // filtered to what has not been asked for, so a re-run cannot re-flash a row that has a price.
    setRefreshingSymbols(prev => new Set([...prev, ...wanted.map(w => w.symbol)]));

    // Guards the writes, not the requests: the fetches are cached by the service and worth
    // finishing, but a component that has moved on must not have state pushed into it.
    let cancelled = false;
    const clearRefreshing = (syms: string[]) =>
      setRefreshingSymbols(prev => { const s = new Set(prev); syms.forEach(sym => s.delete(sym)); return s; });

    // Stocks + MFs (Yahoo / mfapi.in) un-skeleton as soon as their batch lands — independent
    // of the slower Gemini commodity call, so quick price sources don't wait on the estimate.
    if (stockMfItems.length) {
      fetchPricesForSymbols(stockMfItems).then(stockMfPrices => {
        if (cancelled) return;
        setPrices(prev => ({ ...prev, ...stockMfPrices }));
        clearRefreshing(stockMfItems.map(i => i.symbol));
      });
    }

    // Commodities (Gemini grounding) resolve on their own timeline.
    if (commoditySyms.length) {
      Promise.all(commoditySyms.map(sym =>
        fetchCommodityPriceINR(sym).then(p => [sym, p] as [string, number | null])
      )).then(commodityPrices => {
        if (cancelled) return;
        const result: Record<string, number> = {};
        commodityPrices.forEach(([sym, p]) => { if (p !== null) result[sym] = p; });
        setPrices(prev => ({ ...prev, ...result }));
        clearRefreshing(commoditySyms);
      });
    }

    return () => { cancelled = true; };
  }, [priceWork]);

  // Re-sync from the shared price cache whenever any screen refreshes prices (e.g. Wealth →
  // Portfolio's "Refresh prices" button) so we don't show a stale estimate relative to other views.
  // This tab stays mounted for the whole session (App renders it with display:none), so it is the
  // only thing that would otherwise notice a price moving elsewhere.
  useEffect(() => {
    const resync = () => {
      setPrices(prev => {
        const next = { ...prev };
        data.accounts
          .filter(a => (a.type === 'stocks' || a.type === 'mutual_funds') && a.marketSymbol)
          .forEach(a => { const p = getCachedPrice(a.marketSymbol!); if (p !== null) next[a.marketSymbol!] = p; });
        data.accounts
          .filter(a => a.type === 'commodity' && a.marketSymbol)
          .forEach(a => { const p = getCachedCommodityPriceINR(a.marketSymbol!); if (p !== null) next[a.marketSymbol!] = p; });
        return next;
      });
    };
    window.addEventListener('marketPricesUpdated', resync);
    return () => window.removeEventListener('marketPricesUpdated', resync);
  }, [data.accounts]);

  const accountTypeOptions = [
    { id: 'bank_account', name: 'Bank Account', subtext: 'Savings or Current' },
    { id: 'credit_card', name: 'Credit Card', subtext: 'Credit Line with Cycles' },
    { id: 'debit_card', name: 'Debit Card', subtext: 'Linked to Bank Account' },
    { id: 'cash', name: 'Cash', subtext: 'Physical Wallet' },
    { id: 'e_wallet', name: 'E-Wallet', subtext: 'Digital Currency' },
    { id: 'gift_card', name: 'Gift Card', subtext: 'Brand Vouchers' },
    { id: 'rewards', name: 'Rewards', subtext: 'Cashback & Points' },
    { id: 'epf', name: 'EPF', subtext: 'Employee Provident Fund Auto-Projection' },
    { id: 'stocks', name: 'Stocks', subtext: 'Market Investments' },
    { id: 'mutual_funds', name: 'Mutual Funds', subtext: 'SIP or Lumpsum Fund Holdings' },
    { id: 'commodity', name: 'Commodity', subtext: 'Physical Gold & Silver' },
    { id: 'offset', name: 'Offset Ledger', subtext: 'Paired Entries That Net to Zero' },
    ...(data.customAccountTypes || []).map(type => ({
      id: type,
      name: type,
      subtext: 'Custom Account Type'
    }))
  ];

  const [newAccount, setNewAccount] = useState<Partial<Account>>({
    name: '', type: 'bank_account', openingBalances: {}, cashbackRates: []
  });

  const [openingBalanceInput, setOpeningBalanceInput] = useState('');
  const [gcPaidFrom, setGcPaidFrom] = useState('');
  const [gcCustomPaid, setGcCustomPaid] = useState(false);
  const [gcPaidInput, setGcPaidInput] = useState('');
  const [gcCashbackLevel, setGcCashbackLevel] = useState('');
  const openingBalanceRef = useRef(openingBalanceInput);
  openingBalanceRef.current = openingBalanceInput;
  const [giftScanBusy, setGiftScanBusy] = useState(false);
  const [giftMarks, setGiftMarks] = useState<{ name?: ScanMark; value?: ScanMark }>({});
  /* Where a credit card stands on the day it is ADDED — the last bill still owed, the spends since,
     and (for a spend-waived card) the total spent this card year. They replace the one "opening
     balance" a card used to get, which no card screen ever read. See CardStartService. */
  const [startBilledInput, setStartBilledInput] = useState('');
  const [startUnbilledInput, setStartUnbilledInput] = useState('');
  const [spentThisYearInput, setSpentThisYearInput] = useState('');
  const [newCbName, setNewCbName] = useState('');
  const [newCbRate, setNewCbRate] = useState('');
  const [travelOpeningBalanceInput, setTravelOpeningBalanceInput] = useState('');
  const [rewardOpeningBalanceInput, setRewardOpeningBalanceInput] = useState('');
  const cardDetailsRef = useRef<HTMLDivElement>(null);
  const modalBodyRef = useRef<HTMLDivElement>(null);

  const [newCbRoundOff, setNewCbRoundOff] = useState(false);
  const [showCvv, setShowCvv] = useState(false);
  const [expiryInput, setExpiryInput] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [editingCashbackRateId, setEditingCashbackRateId] = useState<string | null>(null);
  const [isEditingCardDetails, setIsEditingCardDetails] = useState(false);
  /* The open Card Details panel holds details that were never saved — it was opened from "+" (or by a
     scan) on a card that had none. Its dismiss control is then a CANCEL (×), not a delete: there is
     nothing on the card to remove, only a draft to walk away from. ✓ commits the draft and the
     trash bin returns, because from then on there IS something to delete. */
  const [cardDetailsDraftIsNew, setCardDetailsDraftIsNew] = useState(false);
  /* The balances an EDIT pre-filled. A wallet can genuinely sit below zero (a payment logged before
     its top-up), and refusing to save the account over a figure the user never touched would block
     renaming it. So a negative balance is refused only when it was typed — on add, or changed here. */
  const seededBalances = useRef({ opening: '', travel: '', reward: '' });
  const [issuerQuery, setIssuerQuery] = useState('');
  const [issuerDropdownOpen, setIssuerDropdownOpen] = useState(false);
  // The dropdown is closed by the input's own blur, so anything that opens it has to make sure the
  // input is focused — otherwise there is no blur to come. See the clear button below.
  const issuerInputRef = useRef<HTMLInputElement>(null);

  // Tap-to-add over NFC (Android only — see CardNfcService). 'off' means the phone has NFC but
  // it's switched off in system settings, which only the user can fix.
  const [nfcSupported, setNfcSupported] = useState(false);
  const [cameraScanSupported, setCameraScanSupported] = useState(false);
  const [nfcState, setNfcState] = useState<null | 'scanning' | 'off'>(null);
  const [nfcError, setNfcError] = useState('');
  const nfcStopRef = useRef<(() => void) | null>(null);
  // Bumped on every stop, so a start that resolves after the user already cancelled (or closed
  // the modal) knows to tear itself straight back down.
  const nfcSessionRef = useRef(0);
  const cvvInputRef = useRef<HTMLInputElement>(null);
  // Typing a field to its full length moves the cursor on to the next one, so the
  // number → expiry → CVV run never needs a tap in between. Enter does the same.
  const cardNumberInputRef = useRef<HTMLInputElement>(null);
  const expiryInputRef = useRef<HTMLInputElement>(null);
  const focusOnEnter = (next: RefObject<HTMLInputElement | null>) => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    next.current?.focus();
  };

  // Banks a card can be attributed to. Co-brand keys (swiggy, jupiter, ...) and
  // 'axismark' are deliberately absent — those aren't issuers.
  const ISSUER_OPTIONS: BrandKey[] = [
    'hdfc', 'axis', 'icici', 'sbi', 'csb', 'federal', 'idfc', 'indusind', 'tide',
    'kotak', 'amex', 'bob', 'rbl', 'yes', 'au', 'hsbc', 'scb', 'pnb', 'canara', 'ubi', 'boi', 'indianbank', 'idbi',
  ];
  // What people call a bank when it isn't what the mark says. Searching by the
  // name in your head has to work, or the list may as well not be searchable.
  const ISSUER_ALIASES: Partial<Record<BrandKey, string[]>> = {
    sbi: ['state bank of india'],
    idfc: ['idfc first'],
    csb: ['catholic syrian bank'],
    indusind: ['indus ind'],
    kotak: ['kotak bank', 'kmbl'],
    bob: ['bobcard', 'bob financial', 'vijaya bank', 'dena bank'],
    rbl: ['ratnakar bank'],
    au: ['au bank', 'au small finance', 'au sfb'],
    hsbc: ['hsbc bank'],
    scb: ['stanchart', 'standard chartered bank', 'sc bank'],
    pnb: ['punjab national bank', 'oriental bank of commerce', 'united bank of india'],
    canara: ['syndicate bank'],
    ubi: ['union bank', 'andhra bank', 'corporation bank'],
    indianbank: ['allahabad bank'],
  };
  const selectedIssuer = newAccount.cardDetails?.issuer;
  const selectedIssuerName = newAccount.cardDetails?.issuerName?.trim();
  const formLinkedBankName = linkedBankOf(newAccount, data.accounts)?.name;
  // What the name alone would give, ignoring any explicit choice — used to tell
  // the user whether the mark they see is inferred or one they set.
  const detectedIssuer = resolveCardIssuer(newAccount.name, undefined);
  const effectiveIssuer = resolveCardIssuer(newAccount.name, newAccount.cardDetails, formLinkedBankName);
  const effectiveIssuerMark = resolveIssuerMark(newAccount.name, newAccount.cardDetails, formLinkedBankName);
  // What the field is seeded with when the editor opens: the explicit choice if
  // there is one, otherwise whatever the name detected.
  const issuerSeedLabel = effectiveIssuerMark ? issuerMarkLabel(effectiveIssuerMark) : '';
  // Whether the Card Details panel holds anything to save. Gates its ✓ (see there).
  const cardDetailsFilled = Object.values(newAccount.cardDetails || {}).some(v => v !== undefined && v !== '');
  // A field reading "HDFC Bank" shouldn't narrow the list to HDFC the moment
  // it's focused — you open it precisely to see what else is on offer. Keyed on
  // the SEED rather than on the explicit pick, so a detected bank the user never
  // typed doesn't filter the list down to itself either.
  const issuerFilter = issuerSeedLabel && issuerQuery === issuerSeedLabel
    ? ''
    : issuerQuery.trim().toLowerCase();
  // Which bank's mark to show inside the field, and it is keyed on WHAT THE FIELD SAYS rather than
  // on whether a choice was stored. Gated on the stored choice, a bank that had only been detected
  // from the name seeded the text but drew no plate, so the same field looked like two different
  // controls depending on how the value got there.
  //
  // Deriving it from the text also makes every other state fall out for free: it disappears while
  // you are part-way through typing, comes back if you type a full name by hand, and — the reason
  // this isn't just `effectiveIssuer` — goes away when the field is cleared. Keyed on the detection,
  // the plate would survive the ✕, because the detection is a property of the card's NAME and
  // clearing the field cannot undo it.
  const issuerCandidates: (BrandKey | undefined)[] = [selectedIssuer, effectiveIssuer, ...ISSUER_OPTIONS];
  const shownIssuer = issuerCandidates.find((b): b is BrandKey => !!b && brandLabel(b) === issuerQuery);
  const issuerSuggestions = ISSUER_OPTIONS.filter(bank =>
    !issuerFilter ||
    [bank, brandLabel(bank).toLowerCase(), ...(ISSUER_ALIASES[bank] || [])].some(s => s.includes(issuerFilter))
  );
  const customIssuerName = issuerQuery.trim();
  const offerCustomIssuer = !!customIssuerName && customIssuerName !== selectedIssuerName &&
    !ISSUER_OPTIONS.some(bank => [bank, brandLabel(bank).toLowerCase(), ...(ISSUER_ALIASES[bank] || [])].includes(customIssuerName.toLowerCase()));
  const customIssuerFirst = offerCustomIssuer && !issuerFilter;
  // Brand marks are drawn to sit on white, and the single-tint ones (Axis, SBI,
  // Federal, IndusInd, CSB) are pure currentColor — over the dark sheet they can
  // only ever be grey silhouettes. A light plate is what lets every bank show its
  // own colours, so a row is recognisable before you've read the name.
  const issuerPlate = (bank?: BrandKey) => ({
    background: '#f7f8fa',
    borderRadius: '6px',
    padding: '4px 7px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    ['--card-ink' as string]: (bank ? BRAND_INK[bank] : undefined) ?? '17, 24, 39',
  });
  const chooseIssuer = (bank: BrandKey) => {
    setNewAccount({ ...newAccount, cardDetails: { ...newAccount.cardDetails, issuer: bank, issuerName: undefined } as CardDetails });
    setIssuerQuery(brandLabel(bank));
    setIssuerDropdownOpen(false);
  };
  const chooseIssuerName = (name: string) => {
    setNewAccount({ ...newAccount, cardDetails: { ...newAccount.cardDetails, issuer: undefined, issuerName: name } as CardDetails });
    setIssuerQuery(name);
    setIssuerDropdownOpen(false);
  };
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(new Set());
  // Archived accounts are tucked away collapsed by default — they're history, not everyday accounts.
  const [archivedCollapsed, setArchivedCollapsed] = useState(true);

  const [symbolInput, setSymbolInput] = useState('');
  const [symbolResults, setSymbolResults] = useState<(MFSearchResult | StockSearchResult)[]>([]);
  const [symbolSearching, setSymbolSearching] = useState(false);
  const [symbolDropdownOpen, setSymbolDropdownOpen] = useState(false);
  const symbolTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Tapping a debit card's name on its bank's tile jumps to that card's own tile. The group it sits
  // in may be collapsed, so it is opened first; the scroll waits for the commit that renders it.
  // `n` makes a second tap on the same name a new request, so it scrolls and flashes again.
  const [revealTarget, setRevealTarget] = useState<{ id: string; n: number } | null>(null);
  const revealAccount = (target: Account) => {
    setCollapsedTypes(prev => {
      if (!prev.has(target.type)) return prev;
      const s = new Set(prev);
      s.delete(target.type);
      return s;
    });
    setRevealTarget(prev => ({ id: target.id, n: (prev?.n ?? 0) + 1 }));
  };
  useEffect(() => {
    if (!revealTarget) return;
    const el = document.querySelector(`[data-account-id="${CSS.escape(revealTarget.id)}"]`);
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // `inline: 'start'` also turns the group's carousel to the tile, lined up with its snap point.
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center', inline: 'start' });
    // Class toggled directly rather than through render: removing and re-adding it with a reflow
    // between is what restarts the animation on a repeat tap.
    el.classList.remove('account-card-reveal');
    void (el as HTMLElement).offsetWidth;
    el.classList.add('account-card-reveal');
    const t = setTimeout(() => el.classList.remove('account-card-reveal'), 2000);
    return () => clearTimeout(t);
  }, [revealTarget]);

  // Asked from outside (the gift card alert): bring that account's tile into view.
  useEffect(() => {
    if (!reveal) return;
    const target = data.accounts.find(a => a.id === reveal.id && !a.archived);
    if (target) revealAccount(target);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reveal]);

  const toggleCollapse = (type: string) => {
    setCollapsedTypes(prev => {
      const s = new Set(prev);
      if (s.has(type)) s.delete(type); else s.add(type);
      return s;
    });
  };

  const addCashbackRate = () => {
    if (!newCbName || !newCbRate) return;
    const rate = parseFloat(newCbRate);
    if (isNaN(rate) || rate < 0 || rate > 100) {
      setErrors(prev => ({ ...prev, cbRate: rate < 0 ? "Rate can't be negative" : 'Enter a rate from 0 to 100%' }));
      return;
    }
    if (errors.cbRate) setErrors(prev => ({ ...prev, cbRate: '' }));
    const trimmedName = newCbName.trim();
    if (editingCashbackRateId) {
      setNewAccount(prev => ({
        ...prev,
        cashbackRates: prev.cashbackRates?.map(r => r.id === editingCashbackRateId ? { ...r, name: trimmedName, rate: parseFloat(newCbRate), roundOffCashback: newCbRoundOff } : r)
      }));
      setEditingCashbackRateId(null);
    } else {
      setNewAccount(prev => ({
        ...prev,
        cashbackRates: [...(prev.cashbackRates || []), { id: generateId(), name: trimmedName, rate: parseFloat(newCbRate), roundOffCashback: newCbRoundOff }]
      }));
    }
    setNewCbName('');
    setNewCbRate('');
    setNewCbRoundOff(false);
  };

  const removeCashbackRate = (id: string) => {
    if (editingCashbackRateId === id) {
      setEditingCashbackRateId(null);
      setNewCbName('');
      setNewCbRate('');
      setNewCbRoundOff(false);
    }
    setNewAccount(prev => ({
      ...prev,
      cashbackRates: prev.cashbackRates?.filter(r => r.id !== id)
    }));
  };

  useEffect(() => {
    getNfcAvailability().then(a => setNfcSupported(a.supported));
    isCardScanAvailable().then(setCameraScanSupported);
  }, []);

  const releaseNfc = () => {
    nfcSessionRef.current++;
    nfcStopRef.current?.();
    nfcStopRef.current = null;
  };

  const stopNfcScan = () => {
    releaseNfc();
    setNfcState(null);
    setNfcError('');
  };

  // Reader mode must not outlive the card block it was opened from: closing the modal, switching
  // the type away from a card, or unmounting all release it. The effect only touches the native
  // side; the panel's state is reset during render, the way React wants derived resets done.
  const nfcBlockOpen = isModalOpen && (newAccount.type === 'credit_card' || newAccount.type === 'debit_card');
  useEffect(() => {
    if (!nfcBlockOpen) return;
    return releaseNfc;
  }, [nfcBlockOpen]);
  const [prevNfcBlockOpen, setPrevNfcBlockOpen] = useState(nfcBlockOpen);
  if (prevNfcBlockOpen !== nfcBlockOpen) {
    setPrevNfcBlockOpen(nfcBlockOpen);
    if (!nfcBlockOpen) { setNfcState(null); setNfcError(''); }
  }

  // Only the fields the chip actually carries. Name, CVV and issuer are left as the user had them.
  const applyScannedCard = (card: ScannedCard) => {
    stopNfcScan();
    hapticTap(40);
    const hasExpiry = card.expiryMonth !== undefined && card.expiryYear !== undefined;
    setNewAccount(prev => ({
      ...prev,
      cardDetails: {
        ...prev.cardDetails,
        cardNumber: card.cardNumber,
        ...(hasExpiry ? { expiryMonth: card.expiryMonth, expiryYear: card.expiryYear } : {}),
        ...(card.network ? { network: card.network } : {}),
      } as CardDetails,
    }));
    if (hasExpiry) {
      setExpiryInput(`${String(card.expiryMonth).padStart(2, '0')}/${String(card.expiryYear).padStart(2, '0')}`);
    }
    setErrors(prev => ({ ...prev, cardNumber: '', expiry: '' }));
    setIsEditingCardDetails(true);
    // The CVV is the one thing on the card's face the chip never gives — send them straight there.
    setTimeout(() => {
      cardDetailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      cvvInputRef.current?.focus();
    }, 150);
  };

  const openCardDetailsForScan = () => {
    stopNfcScan();
    if (!newAccount.cardDetails) {
      setNewAccount(prev => ({ ...prev, cardDetails: {} }));
      setCardDetailsDraftIsNew(true);
      setExpiryInput('');
      setIssuerQuery(issuerSeedLabel);
      setIssuerDropdownOpen(false);
    }
    setIsEditingCardDetails(true);
    setTimeout(() => {
      cardDetailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
  };

  const startCameraScan = async () => {
    openCardDetailsForScan();
    try {
      const card = await scanCardWithCamera();
      if (card) applyScannedCard(card);
    } catch (e) {
      const code = (e as { code?: CardScanErrorCode })?.code ?? 'UNAVAILABLE';
      setNfcError(CARD_SCAN_ERROR_TEXT[code]);
    }
  };

  const startNfcScan = async () => {
    openCardDetailsForScan();
    const session = nfcSessionRef.current;
    try {
      const stop = await startCardScan(applyScannedCard, code => setNfcError(CARD_NFC_ERROR_TEXT[code]));
      if (session !== nfcSessionRef.current) { stop(); return; }
      nfcStopRef.current = stop;
      setNfcState('scanning');
    } catch (e) {
      if (session !== nfcSessionRef.current) return;
      if ((e as { code?: string })?.code === 'DISABLED') setNfcState('off');
      else setNfcError(CARD_NFC_ERROR_TEXT.READ_FAILED);
    }
  };

  const nfcTapButton = (
    <button
      className="btn btn-secondary"
      style={{
        width: '30px',
        height: '30px',
        padding: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: nfcState === 'scanning' ? 'var(--accent)' : 'var(--text-muted)',
        minHeight: 'auto',
        boxShadow: '2px 2px 0 #000'
      }}
      onClick={() => (nfcState === 'scanning' ? stopNfcScan() : startNfcScan())}
      title="Tap card to fill"
    >
      <Nfc size={14} />
    </button>
  );

  const cameraScanButton = (
    <button
      className="btn btn-secondary"
      style={{
        width: '30px',
        height: '30px',
        padding: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--text-muted)',
        minHeight: 'auto',
        boxShadow: '2px 2px 0 #000'
      }}
      onClick={startCameraScan}
      title="Scan card with camera"
    >
      <ScanLine size={14} />
    </button>
  );

  const openAddModal = (prefill?: Partial<Account>) => {
    setEditId(null);
    setNewAccount({ name: '', type: 'bank_account', openingBalances: {}, cashbackRates: [], isCashbackEnabled: false, customLogoUrl: '', ...prefill });
    setOpeningBalanceInput('');
    setGcPaidFrom('');
    setGcCustomPaid(false);
    setGcPaidInput('');
    setGcCashbackLevel('');
    seededBalances.current = { opening: '', travel: '', reward: '' };
    setStartBilledInput('');
    setStartUnbilledInput('');
    setSpentThisYearInput('');
    setNewCbName('');
    setNewCbRate('');
    setNewCbRoundOff(false);
    setEditingCashbackRateId(null);
    setIsEditingCardDetails(false);
    setCardDetailsDraftIsNew(false);
    setTravelOpeningBalanceInput('');
    setRewardOpeningBalanceInput('');
    setExpiryInput('');
    setIssuerQuery('');
    setIssuerDropdownOpen(false);
    setShowCvv(false);
    setErrors({});
    setSymbolInput('');
    setSymbolResults([]);
    setSymbolDropdownOpen(false);
    setFeeMode('ltf');
    setIsModalOpen(true);
  };

  const openEditModal = (acc: Account) => {
    const month = getCurrentMonthStr();
    setEditId(acc.id);
    setErrors({});
    setNewAccount({
      ...acc,
      isCashbackEnabled: cardEarnsCashback(acc),
      ...(acc.type === 'epf' ? { basePensionBalance: calculateEPFProjection(acc, month).pensionBalance || undefined } : {})
    });
    setNewCbName('');
    setNewCbRate('');
    setNewCbRoundOff(false);
    setEditingCashbackRateId(null);
    setIsEditingCardDetails(false);
    setCardDetailsDraftIsNew(false);

    /* A unit-denominated rewards wallet is entered in its own unit (500 Chips, not the ₹50 those
       Chips are worth) — that is the figure the user reads off the app that issued them, and the
       label below says which unit it is. The rupee value is what gets stored; see handleSave. */
    /* EPF READS THROUGH calculateBalance LIKE EVERYTHING ELSE.
     *
     * It used to short-circuit to `acc.baseBalance`, which is not the balance — it is the ANCHOR:
     * half of the "the account held ₹X in month D" pair the projection walks forward from. Those two
     * agree on the day the account is created and diverge every month after, and the field they fill
     * is labelled "Current Balance" in edit mode.
     *
     * That made editing lossy, because handleSave writes `baseBalance` from this field AND re-stamps
     * `baseBalanceDate` to the current month. Open an account anchored at ₹5,20,000 in March, change
     * nothing but the employer name in September, and the anchor became ₹5,20,000 in SEPTEMBER: the
     * date moved, the figure did not, and six months of contributions — ₹64,500 at ₹10,750 a month —
     * had nowhere left to live. Changing your salary, which is the whole way an EPF account is kept
     * up to date, hit this every time.
     *
     * The branch was also redundant: calculateBalance already returns calculateEPFProjection(...)
     * .balance for an EPF account, which is what the account card beside it has always shown. So the
     * card and the editor disagreed about the same account. `month` here is getCurrentMonthStr() —
     * the same month handleSave stamps — so the figure seeded and the date saved now describe the
     * same instant. */
    const currentBalance = isUnitDenominated(acc) && acc.type === 'rewards'
      ? rewardUnitBalance(acc, data.transactions, month, data.cashbackStatements)
      : calculateBalance(acc, data.transactions, month);
    const cleanBalance = Math.round(currentBalance * 100) / 100;
    setOpeningBalanceInput((cleanBalance === 0 ? 0 : cleanBalance).toString());
    seededBalances.current.opening = (cleanBalance === 0 ? 0 : cleanBalance).toString();

    const currentTravelBalance = calculateBalance(acc, data.transactions, month, true);
    const cleanTravelBalance = Math.round(currentTravelBalance * 100) / 100;
    setTravelOpeningBalanceInput((cleanTravelBalance === 0 ? 0 : cleanTravelBalance).toString());
    seededBalances.current.travel = (cleanTravelBalance === 0 ? 0 : cleanTravelBalance).toString();

    const currentRewardBalance = calculateBalance(acc, data.transactions, month, false, true, data.cashbackStatements);
    const cleanRewardBalance = Math.round(currentRewardBalance * 100) / 100;
    setRewardOpeningBalanceInput((cleanRewardBalance === 0 ? 0 : cleanRewardBalance).toString());
    seededBalances.current.reward = (cleanRewardBalance === 0 ? 0 : cleanRewardBalance).toString();

    // Pre-fill expiry string from saved cardDetails
    const cd = acc.cardDetails;
    if (cd?.expiryMonth && cd?.expiryYear) {
      setExpiryInput(`${String(cd.expiryMonth).padStart(2, '0')}/${String(cd.expiryYear).padStart(2, '0')}`);
    } else {
      setExpiryInput('');
    }
    // Seeded from the EFFECTIVE issuer, not just an explicit one. A card whose bank was only ever
    // inferred from its name showed that bank everywhere else and then opened this editor with the
    // field empty, which reads as the value having been lost. Seeding it does not make the inference
    // explicit — only chooseIssuer writes cardDetails.issuer — so Save still stores nothing extra.
    const seeded = resolveIssuerMark(acc.name, cd, linkedBankOf(acc, data.accounts)?.name);
    setIssuerQuery(seeded ? issuerMarkLabel(seeded) : '');
    setIssuerDropdownOpen(false);
    setShowCvv(false);
    setSymbolInput(acc.marketSymbol || '');
    setSymbolResults([]);
    setSymbolDropdownOpen(false);
    setFeeMode(feeModeOf(acc.cardFees));
    setStartBilledInput('');
    setStartUnbilledInput('');
    setSpentThisYearInput(acc.spendBeforeTracking ? String(acc.spendBeforeTracking.amount) : '');

    setIsModalOpen(true);
  };

  // The third card question only matters to a spend-based fee waiver — the one figure on the card
  // screen measured over the card's whole year rather than over what was logged.
  // Accounts whose balance can genuinely be below zero: an overdrawn bank, a ledger that nets either way.
  const balanceMayBeNegative = !['cash', 'e_wallet', 'gift_card', 'rewards', 'epf', 'debit_card'].includes(newAccount.type || '');
  const showSpentThisYear = newAccount.type === 'credit_card' && feeMode !== 'ltf' && (newAccount.cardFees?.waiverSpend || 0) > 0;
  const gcPurchaseSource = newAccount.type === 'gift_card' && !editId && gcPaidFrom
    ? data.accounts.find(a => a.id === gcPaidFrom)
    : undefined;
  const gcCardValue = Math.round((parseFloat(openingBalanceInput) || 0) * 100) / 100;
  const gcAmountPaid = gcCustomPaid ? Math.round((parseFloat(gcPaidInput) || 0) * 100) / 100 : gcCardValue;

  const validate = () => {
    const newErrors: Record<string, string> = {};
    if (!newAccount.name?.trim()) {
      newErrors.name = 'Account Name is required';
    }
    if (!newAccount.type) {
      newErrors.type = 'Account Type is required';
    }
    // A credit card asks its own two questions instead (below), and on edit asks none — see startBilledInput.
    /* EVERY MESSAGE SAYS WHAT IS WRONG. These used to answer every bad value with "<Field> is
       required" — so 250 in Payment Due Day, a field that plainly had something in it, was told it was
       missing. "Required" now means blank and nothing else; a value that is there but wrong says why. */
    const NEGATIVE = "Can't be negative";
    const typedNegative = (input: string, seed: string) =>
      (parseFloat(input) || 0) < 0 && (!editId || input.trim() !== seed.trim());
    // Accounts that hold money you have, which cannot be below zero when you START tracking them. A
    // bank account can be overdrawn and a custom ledger may net either way, so those are left free.
    const cannotBeNegative = ['cash', 'e_wallet', 'gift_card', 'rewards', 'epf', 'debit_card'].includes(newAccount.type || '');

    if (newAccount.type !== 'mutual_funds' && newAccount.type !== 'stocks' && newAccount.type !== 'commodity' && newAccount.type !== 'credit_card' && !linkedBankOf(newAccount, data.accounts)) {
      if (!openingBalanceInput.trim()) newErrors.openingBalance = 'Opening Balance is required';
      else if (cannotBeNegative && typedNegative(openingBalanceInput, seededBalances.current.opening)) newErrors.openingBalance = NEGATIVE;
      else if (gcPurchaseSource && gcCardValue <= 0) newErrors.openingBalance = 'Card Value must be more than 0 when it is paid from an account';
    }
    if (gcPurchaseSource && gcCustomPaid) {
      if (!gcPaidInput.trim()) newErrors.gcAmountPaid = 'Amount Paid is required';
      else if (gcAmountPaid <= 0) newErrors.gcAmountPaid = 'Amount Paid must be more than 0';
    }
    if (newAccount.type === 'credit_card' && !editId) {
      if (!startBilledInput.trim()) newErrors.startBilled = 'Enter what is still due on the last bill — 0 if it is paid';
      else if ((parseFloat(startBilledInput) || 0) < 0) newErrors.startBilled = NEGATIVE;
      if (!startUnbilledInput.trim()) newErrors.startUnbilled = 'Enter the spends since the last bill — 0 if none';
      else if ((parseFloat(startUnbilledInput) || 0) < 0) newErrors.startUnbilled = NEGATIVE;
    }
    if (showSpentThisYear && (parseFloat(spentThisYearInput) || 0) < 0) {
      newErrors.spentThisYear = NEGATIVE;
    }
    if (newAccount.type === 'mutual_funds' || newAccount.type === 'stocks' || newAccount.type === 'commodity') {
      const unitWord = newAccount.type === 'mutual_funds' ? 'Units' : newAccount.type === 'commodity' ? 'Grams' : 'Shares';
      if (newAccount.numberOfShares === undefined) newErrors.openingUnits = `Opening ${unitWord} is required`;
      else if (newAccount.numberOfShares < 0) newErrors.openingUnits = NEGATIVE;
      if (newAccount.investedValue === undefined) newErrors.investedValue = 'Total Invested Value is required';
      else if (newAccount.investedValue < 0) newErrors.investedValue = NEGATIVE;
    }
    if (newAccount.type === 'commodity' && !newAccount.commodityMetal) {
      newErrors.commodityMetal = 'Metal type is required';
    }
    if (newAccount.type === 'credit_card') {
      if (newAccount.creditLimit === undefined || isNaN(newAccount.creditLimit)) {
        newErrors.creditLimit = 'Card Limit is required';
      } else if (newAccount.creditLimit <= 0) {
        newErrors.creditLimit = 'Card Limit must be more than 0';
      }
      if (newAccount.statementDay === undefined || isNaN(newAccount.statementDay)) {
        newErrors.statementDay = 'Statement Generation Day is required';
      } else if (newAccount.statementDay < 1 || newAccount.statementDay > 31) {
        newErrors.statementDay = 'Enter a day from 1 to 31';
      }
      // A mode with a fee in its name has to carry the amount. This is the whole reason the shape is
      // chosen before the numbers: without it, picking 'Annual fee' and typing nothing would save a
      // card that every downstream screen correctly reports as lifetime free — the user having just
      // said the opposite.
      const fees = newAccount.cardFees;
      if (feeMode !== 'ltf') {
        if (fees?.annualFee === undefined || isNaN(fees.annualFee)) newErrors.annualFee = 'Annual Fee is required';
        else if (fees.annualFee <= 0) newErrors.annualFee = 'Annual Fee must be more than 0 — pick "Lifetime free" if there is none';
        if (fees?.waiverSpend !== undefined && fees.waiverSpend < 0) newErrors.waiverSpend = NEGATIVE;
      }
      if (feeMode === 'joining_annual') {
        if (fees?.joiningFee === undefined || isNaN(fees.joiningFee)) newErrors.joiningFee = 'Joining Fee is required';
        else if (fees.joiningFee <= 0) newErrors.joiningFee = 'Joining Fee must be more than 0';
      }
      if (newAccount.dueDay === undefined || isNaN(newAccount.dueDay)) {
        newErrors.dueDay = 'Payment Due Day is required';
      } else if (newAccount.dueDay < 1 || newAccount.dueDay > 31) {
        newErrors.dueDay = 'Enter a day from 1 to 31';
      }
    }
    if (newAccount.isNcmcEnabled) {
      if (!travelOpeningBalanceInput.trim()) {
        newErrors.travelOpeningBalance = 'Travel Wallet Opening Balance is required';
      } else if (typedNegative(travelOpeningBalanceInput, seededBalances.current.travel)) {
        newErrors.travelOpeningBalance = NEGATIVE;
      }
    }
    if (((newAccount.type === 'credit_card' && newAccount.isCashbackEnabled) || (newAccount.type === 'debit_card' && newAccount.isCashbackEnabled))) {
      if (newAccount.defaultCashbackRate === undefined || isNaN(newAccount.defaultCashbackRate)) {
        newErrors.defaultCashbackRate = 'Default Cashback Rate is required';
      } else if (newAccount.defaultCashbackRate < 0) {
        newErrors.defaultCashbackRate = NEGATIVE;
      } else if (newAccount.defaultCashbackRate > 100) {
        newErrors.defaultCashbackRate = "Can't be more than 100%";
      }
      if (newAccount.rewardType === 'points') {
        if (!newAccount.rewardUnit?.trim()) {
          newErrors.rewardUnit = 'Reward Unit Name is required';
        }
        if (!rewardOpeningBalanceInput.trim()) {
          newErrors.rewardOpeningBalance = 'Reward Points Opening Balance is required';
        } else if (typedNegative(rewardOpeningBalanceInput, seededBalances.current.reward)) {
          newErrors.rewardOpeningBalance = NEGATIVE;
        }
      }
    }

    if (newAccount.type === 'epf') {
      if (!newAccount.currentEmployer?.trim()) {
        newErrors.currentEmployer = 'Current Employer is required';
      }
      if ((newAccount.basePensionBalance || 0) > (parseFloat(openingBalanceInput) || 0)) {
        newErrors.basePensionBalance = 'Cannot be more than the balance above';
      }
    }

    // Card details are optional as a block, and a partly-filled one is a
    // legitimate record: plenty of people will keep a number and a name but not
    // a CVV, and demanding the full set only ever buys a made-up CVV. So nothing
    // here is required — each field is checked only once it has something in it,
    // for being filled in *wrong*. Expiry is the one exception: month and year
    // are a single value split across two boxes, so half of it means nothing.
    // Bank cards only: a gift card's number is any length a brand chooses (or a letters-and-digits
    // claim code), and it has no MM/YY expiry or CVV — its fields aren't held to card rules.
    const cd = newAccount.type === 'gift_card' ? undefined : newAccount.cardDetails;
    if (cd) {
      const isAmex = cd.network === 'amex';
      const digits = (cd.cardNumber || '').replace(/\D/g, '');
      if (digits && digits.length !== (isAmex ? 15 : 16) && !(!cd.network && digits.length === 15)) {
        newErrors.cardNumber = isAmex
          ? 'An Amex card number is 15 digits'
          : cd.network
            ? 'Card Number must be 16 digits'
            : 'Card Number must be 15 or 16 digits';
      }
      const expiryDigits = expiryInput.replace(/\D/g, '');
      if ((expiryDigits.length > 0 && expiryDigits.length < 4) || (cd.expiryMonth === undefined) !== (cd.expiryYear === undefined)) {
        newErrors.expiry = 'Enter the full expiry as MM/YY';
      } else if (cd.expiryMonth !== undefined && (cd.expiryMonth < 1 || cd.expiryMonth > 12)) {
        newErrors.expiry = 'Expiry month must be 01–12';
      }
      if (cd.cvv && cd.cvv.length !== (isAmex ? 4 : 3) && !(!cd.network && cd.cvv.length === 4)) {
        newErrors.cvv = isAmex
          ? 'An Amex CVV is 4 digits'
          : cd.network
            ? 'CVV must be 3 digits'
            : 'CVV must be 3 or 4 digits';
      }
    }

    // Bank details, like card details, are optional field by field: each is checked only once filled.
    if (newAccount.type === 'bank_account') Object.assign(newErrors, bankDetailsErrors(newAccount.bankDetails));

    setErrors(newErrors);
    return newErrors;
  };

  /** Errors that live inside the card block, which is collapsed to a read-only
   *  view most of the time — see handleSave. */
  const CARD_ERROR_KEYS = ['cardNumber', 'expiry', 'cvv'];

  const handleSave = () => {
    const failures = validate();
    if (Object.keys(failures).length > 0) {
      // This form is long and its required fields are spread across every section, so a failure on a
      // field that happens to be scrolled out of view read as "Save does nothing at all" — no close,
      // no message, no clue which field.
      //
      // A card-detail failure can be worse than out of view: once the block is
      // collapsed to its read-only rows there is no input to mark at all, so
      // reopen it before pointing at the offending field.
      if (CARD_ERROR_KEYS.some(k => k in failures)) setIsEditingCardDetails(true);
      scrollToFirstError(modalBodyRef.current);
      return;
    }
    const newBank = linkedBankOf(newAccount, data.accounts);
    const originalAcc = editId ? data.accounts.find(a => a.id === editId) : undefined;
    if (newBank && originalAcc && originalAcc.linkedBankAccountId !== newBank.id && !linkConfirm) {
      const moving = cardMovableTransactions(originalAcc, data.transactions).length;
      const ownBalance = calculateBalance(originalAcc, data.transactions, getCurrentMonthStr());
      if (moving > 0 || Math.round(ownBalance * 100) !== 0) {
        setLinkConfirm({ cardName: originalAcc.name, bankName: newBank.name, moving, ownBalance });
        return;
      }
    }
    setLinkConfirm(null);
    const month = getCurrentMonthStr();

    const updatedOpeningBalances = { ...(newAccount.openingBalances || {}) };
    const updatedBalanceAdjustments = { ...(newAccount.balanceAdjustments || {}) };
    const updatedTravelOpeningBalances = newAccount.isNcmcEnabled ? { ...(newAccount.travelOpeningBalances || {}) } : undefined;
    let updatedTravelBalanceAdjustments = newAccount.isNcmcEnabled ? { ...(newAccount.travelBalanceAdjustments || {}) } : undefined;
    const updatedBalanceEditHistory = [...(newAccount.balanceEditHistory || [])];

    const hasInternalRewards = (newAccount.type === 'credit_card' || newAccount.type === 'debit_card') && newAccount.isCashbackEnabled && newAccount.rewardType === 'points';
    /* A rewards wallet that names a unit and a rate is counted in that unit: the balance field above
       is read as Chips (or Miles, or Points) and stored as the rupees they are worth, so every sum in
       the app keeps working in one currency. `rewardType: 'points'` is what records it — the same flag
       a card uses, and the one isUnitDenominated reads — so the account is built here with it set,
       and the entry conversion below keys off the same condition rather than a second, driftable one. */
    const walletCountsInUnits = newAccount.type === 'rewards'
      && !!newAccount.rewardUnit?.trim()
      && (newAccount.pointsConversionRate || 0) > 0;
    const entersBalanceInUnits = walletCountsInUnits;
    const unitAccountForEntry = { ...newAccount, rewardType: 'points' } as Account;
    const updatedRewardOpeningBalances = hasInternalRewards ? { ...(newAccount.rewardOpeningBalances || {}) } : undefined;
    let updatedRewardBalanceAdjustments = hasInternalRewards ? { ...(newAccount.rewardBalanceAdjustments || {}) } : undefined;

    if (editId && newAccount.type !== 'mutual_funds' && newAccount.type !== 'stocks' && newAccount.type !== 'commodity') {
      const originalAcc = data.accounts.find(a => a.id === editId);
      if (originalAcc) {
        // A credit card has no balance field on edit any more: a bill is corrected by long-pressing it
        // on the statement screen, and unbilled spends are the ledger's. Re-deriving an adjustment
        // from a hidden field could only ever write rounding noise into the card's balance.
        if (newAccount.type !== 'credit_card') {
          // 1. Standard Wallet Opening Balance setup/rollover folding
          let opening = originalAcc.openingBalances[month];
          if (opening === undefined) {
            const prevMonthDate = new Date();
            prevMonthDate.setMonth(prevMonthDate.getMonth() - 1);
            const prevMonthStr = `${prevMonthDate.getFullYear()}-${(prevMonthDate.getMonth() + 1).toString().padStart(2, '0')}`;
            opening = calculateBalance(originalAcc, data.transactions, prevMonthStr);
            const cleanOpening = Math.round(opening * 100) / 100;
            opening = cleanOpening === 0 ? 0 : cleanOpening;
            updatedOpeningBalances[month] = opening;
          }

          // Calculate standard transactions change for the current month
          const currentMonthTransactions = data.transactions.filter(t => {
            if (t.accountId !== editId) return false;
            const tMonth = t.date.slice(0, 7);
            return tMonth === month && affectsRupeeBalance(t);
          });
          const standardChange = currentMonthTransactions.reduce((acc, t) => {
            // Already net of any reward split — see the same note in calculateBalance. This block mirrors
            // it so a re-entered opening balance derives the same figure the account displays.
            const effectiveAmount = rupeeLedgerAmount(originalAcc, t);
            if (originalAcc.type === 'credit_card') {
              return t.type === 'debit' ? acc + effectiveAmount : acc - effectiveAmount;
            } else {
              return t.type === 'credit' ? acc + effectiveAmount : acc - effectiveAmount;
            }
          }, 0);

          // Back into rupees, which is what the balance maps hold. Identity for every other account:
          // rewardPointsToRupees divides by a rate of 1 unless the account is unit-denominated. The
          // account being saved is what decides the unit — the rate may have just been edited.
          const enteredCurrentBalance = entersBalanceInUnits
            ? rewardPointsToRupees(parseFloat(openingBalanceInput) || 0, unitAccountForEntry)
            : (parseFloat(openingBalanceInput) || 0);
          const previousBalance = calculateBalance(originalAcc, data.transactions, month);
          const rawBalAdj = enteredCurrentBalance - opening - standardChange;
          const cleanBalAdj = Math.round(rawBalAdj * 100) / 100;
          updatedBalanceAdjustments[month] = cleanBalAdj === 0 ? 0 : cleanBalAdj;

          if (enteredCurrentBalance !== previousBalance) {
            updatedBalanceEditHistory.push({
              editedAt: new Date().toISOString(),
              monthKey: month,
              previousBalance,
              newBalance: enteredCurrentBalance,
            });
          }
        }

        // 2. Travel Wallet Setup
        if (newAccount.isNcmcEnabled && updatedTravelOpeningBalances) {
          let travelOpening = originalAcc.travelOpeningBalances?.[month];
          if (travelOpening === undefined) {
            const prevMonthDate = new Date();
            prevMonthDate.setMonth(prevMonthDate.getMonth() - 1);
            const prevMonthStr = `${prevMonthDate.getFullYear()}-${(prevMonthDate.getMonth() + 1).toString().padStart(2, '0')}`;
            travelOpening = calculateBalance(originalAcc, data.transactions, prevMonthStr, true);
            const cleanTravelOpening = Math.round(travelOpening * 100) / 100;
            travelOpening = cleanTravelOpening === 0 ? 0 : cleanTravelOpening;
            updatedTravelOpeningBalances[month] = travelOpening;
          }

          const travelTransactions = data.transactions.filter(t => {
            if (t.accountId !== editId) return false;
            const tMonth = t.date.slice(0, 7);
            return tMonth === month && !!t.isTravelTransaction;
          });
          const travelChange = travelTransactions.reduce((acc, t) => {
            if (originalAcc.type === 'credit_card') {
              return t.type === 'debit' ? acc + t.amount : acc - t.amount;
            } else {
              return t.type === 'credit' ? acc + t.amount : acc - t.amount;
            }
          }, 0);

          const enteredCurrentTravelBalance = parseFloat(travelOpeningBalanceInput) || 0;
          if (!updatedTravelBalanceAdjustments) updatedTravelBalanceAdjustments = {};
          const rawTravelAdj = enteredCurrentTravelBalance - travelOpening - travelChange;
          const cleanTravelAdj = Math.round(rawTravelAdj * 100) / 100;
          updatedTravelBalanceAdjustments[month] = cleanTravelAdj === 0 ? 0 : cleanTravelAdj;
        }

        // 3. Rewards Wallet Setup
        if (hasInternalRewards && updatedRewardOpeningBalances) {
          let rewardOpening = originalAcc.rewardOpeningBalances?.[month];
          if (rewardOpening === undefined) {
            const prevMonthDate = new Date();
            prevMonthDate.setMonth(prevMonthDate.getMonth() - 1);
            const prevMonthStr = `${prevMonthDate.getFullYear()}-${(prevMonthDate.getMonth() + 1).toString().padStart(2, '0')}`;
            rewardOpening = calculateBalance(originalAcc, data.transactions, prevMonthStr, false, true, data.cashbackStatements);
            const cleanRewardOpening = Math.round(rewardOpening * 100) / 100;
            rewardOpening = cleanRewardOpening === 0 ? 0 : cleanRewardOpening;
            updatedRewardOpeningBalances[month] = rewardOpening;
          }

          const enteredCurrentRewardBalance = parseFloat(rewardOpeningBalanceInput) || 0;
          if (!updatedRewardBalanceAdjustments) updatedRewardBalanceAdjustments = {};
          // At the rate being saved: a redemption logged without a point count converts at it, so
          // changing the rate in this same edit must not leave the balance off what was typed.
          updatedRewardBalanceAdjustments[month] = rewardPointsAdjustmentFor(
            { ...originalAcc, pointsConversionRate: newAccount.pointsConversionRate },
            data.transactions, month, rewardOpening, enteredCurrentRewardBalance, data.cashbackStatements);
        }
      }
    } else {
      // In add mode, set opening balance as input and reset adjustment for standard
      const rawAddOpening = (newAccount.type === 'mutual_funds' || newAccount.type === 'stocks')
        ? 0
        : (entersBalanceInUnits
          ? rewardPointsToRupees(parseFloat(openingBalanceInput) || 0, unitAccountForEntry)
          : (parseFloat(openingBalanceInput) || 0));
      const cleanAddOpening = gcPurchaseSource ? 0 : Math.round(rawAddOpening * 100) / 100;
      updatedOpeningBalances[month] = cleanAddOpening === 0 ? 0 : cleanAddOpening;
      updatedBalanceAdjustments[month] = 0;

      if (newAccount.isNcmcEnabled && updatedTravelOpeningBalances) {
        const rawTravelOpening = parseFloat(travelOpeningBalanceInput) || 0;
        const cleanTravelOpening = Math.round(rawTravelOpening * 100) / 100;
        updatedTravelOpeningBalances[month] = cleanTravelOpening === 0 ? 0 : cleanTravelOpening;
        if (!updatedTravelBalanceAdjustments) updatedTravelBalanceAdjustments = {};
        updatedTravelBalanceAdjustments[month] = 0;
      }

      if (hasInternalRewards && updatedRewardOpeningBalances) {
        const rawRewardOpening = parseFloat(rewardOpeningBalanceInput) || 0;
        const cleanRewardOpening = Math.round(rawRewardOpening * 100) / 100;
        updatedRewardOpeningBalances[month] = cleanRewardOpening === 0 ? 0 : cleanRewardOpening;
        if (!updatedRewardBalanceAdjustments) updatedRewardBalanceAdjustments = {};
        updatedRewardBalanceAdjustments[month] = 0;
      }
    }

    const accountId = editId || generateId();
    const isCard = newAccount.type === 'credit_card';
    const originalCard = editId ? data.accounts.find(a => a.id === editId) : undefined;
    // The add form's answers, turned into what each card screen already reads. Edit asks none of them.
    const cardStart = isCard && !editId
      ? planCardStart({ id: accountId, statementDay: newAccount.statementDay || 1 }, {
        billed: parseFloat(startBilledInput) || 0,
        unbilled: parseFloat(startUnbilledInput) || 0,
        spentThisYear: showSpentThisYear ? (parseFloat(spentThisYearInput) || 0) : undefined,
      })
      : undefined;
    if (cardStart) {
      updatedOpeningBalances[month] = cardStart.openingBalance;
      updatedBalanceAdjustments[month] = 0;
    }
    // On edit the figure keeps the day it was first entered — that day is what separates it from the
    // spends logged after it. A total typed in for the first time on an edit means "spent before the
    // card was ADDED", so it is dated from then: dating it today would drop every spend logged in
    // between from the waiver. Only a card with no add date falls back to today.
    const editedSpentBefore = (() => {
      const amount = Math.round((parseFloat(spentThisYearInput) || 0) * 100) / 100;
      if (!showSpentThisYear || amount <= 0) return undefined;
      return {
        amount,
        asOf: originalCard?.spendBeforeTracking?.asOf || originalCard?.trackedFrom || format(new Date(), 'yyyy-MM-dd'),
      };
    })();

    const accountData: Account = {
      id: accountId,
      name: (newAccount.name || '').trim(),
      type: newAccount.type as AccountType,
      openingBalances: newBank ? {} : updatedOpeningBalances,
      balanceAdjustments: newBank ? undefined : updatedBalanceAdjustments,
      balanceEditHistory: updatedBalanceEditHistory.length > 0 ? updatedBalanceEditHistory : undefined,
      linkedBankAccountId: newBank?.id,
      customLogoUrl: newAccount.customLogoUrl?.trim() || undefined,
      customIssuerLogoUrl: originalCard?.customIssuerLogoUrl,
      customWordmarkUrl: originalCard?.customWordmarkUrl,
      wordmarkOff: originalCard?.wordmarkOff,
      defaultCashbackRate: ((newAccount.type === 'credit_card' && newAccount.isCashbackEnabled) || (newAccount.type === 'debit_card' && newAccount.isCashbackEnabled)) ? newAccount.defaultCashbackRate : undefined,
      cashbackRates: ((newAccount.type === 'credit_card' && newAccount.isCashbackEnabled) || (newAccount.type === 'debit_card' && newAccount.isCashbackEnabled)) ? newAccount.cashbackRates : undefined,
      roundOffCashback: ((newAccount.type === 'credit_card' && newAccount.isCashbackEnabled) || (newAccount.type === 'debit_card' && newAccount.isCashbackEnabled)) ? newAccount.roundOffCashback : undefined,
      isCashbackEnabled: (newAccount.type === 'credit_card' || newAccount.type === 'debit_card') ? newAccount.isCashbackEnabled : undefined,
      creditLimit: newAccount.type === 'credit_card' ? newAccount.creditLimit : undefined,
      statementDay: newAccount.type === 'credit_card' ? newAccount.statementDay : undefined,
      dueDay: newAccount.type === 'credit_card' ? newAccount.dueDay : undefined,
      cashbackCreditCycle: newAccount.type === 'credit_card' ? (newAccount.cashbackCreditCycle || 'next_cycle') : undefined,
      cardOpenedOn: newAccount.type === 'credit_card' ? newAccount.cardOpenedOn : undefined,
      // Carried through an edit: the form never shows these, and the save rebuilds the account from
      // scratch, so leaving them out used to erase every bill corrected on the statement screen the
      // next time the card was edited for anything at all.
      statementAdjustments: isCard ? (cardStart ? cardStart.statementAdjustments : originalCard?.statementAdjustments) : undefined,
      spendBeforeTracking: isCard ? (cardStart ? cardStart.spendBeforeTracking : editedSpentBefore) : undefined,
      // The day the card entered the app — what lets its screen say "spent since 24 Nov" when no
      // earlier total was given. Stamped once, on add, and carried through every edit.
      trackedFrom: isCard ? (editId ? originalCard?.trackedFrom : format(new Date(), 'yyyy-MM-dd')) : undefined,
      // Dropped entirely when every field is blank, so a card nobody filled the form in for carries
      // no cardFees key at all rather than an object of undefineds — which is what lets the summary
      // screen tell "not told" from "told, and it's free".
      cardFees: newAccount.type === 'credit_card' ? buildCardFees(feeMode, newAccount.cardFees) : undefined,
      cashbackDestinationAccountId: ((newAccount.type === 'credit_card' && newAccount.isCashbackEnabled) || (newAccount.type === 'debit_card' && newAccount.isCashbackEnabled)) ? newAccount.cashbackDestinationAccountId : undefined,
      isNcmcEnabled: newAccount.isNcmcEnabled,
      travelOpeningBalances: updatedTravelOpeningBalances,
      travelBalanceAdjustments: updatedTravelBalanceAdjustments,
      // An empty panel saves as no details at all: the panel's ✓ stays off until something is filled,
      // so Save Account is where a panel opened and left blank (or emptied in an edit) gets dropped.
      // A gift card keeps only its number and PIN, even if the form was a bank card before the type changed.
      cardDetails: newAccount.type === 'gift_card'
        ? ((newAccount.cardDetails?.cardNumber || newAccount.cardDetails?.pin)
          ? { cardNumber: newAccount.cardDetails.cardNumber || undefined, pin: newAccount.cardDetails.pin || undefined }
          : undefined)
        : ((newAccount.type === 'credit_card' || newAccount.type === 'debit_card') && newAccount.cardDetails && cardDetailsFilled)
        ? {
            ...newAccount.cardDetails,
            cardholderName: newAccount.cardDetails.cardholderName ? newAccount.cardDetails.cardholderName.trim() : undefined
          }
        : undefined,
      giftCardExpiry: newAccount.type === 'gift_card' ? newAccount.giftCardExpiry : undefined,
      bankDetails: newAccount.type === 'bank_account' ? cleanBankDetails(newAccount.bankDetails) : undefined,
      giftCardBalanceUrl: newAccount.type === 'gift_card' ? (newAccount.giftCardBalanceUrl?.trim() || undefined) : undefined,
      statementRounding: newAccount.statementRounding || 'none',
      numberOfShares: (newAccount.type === 'stocks' || newAccount.type === 'mutual_funds' || newAccount.type === 'commodity') ? newAccount.numberOfShares : undefined,
      marketSymbol: (newAccount.type === 'stocks' || newAccount.type === 'mutual_funds' || newAccount.type === 'commodity') ? (newAccount.marketSymbol?.trim() || undefined) : undefined,
      investedValue: (newAccount.type === 'stocks' || newAccount.type === 'mutual_funds' || newAccount.type === 'commodity') ? newAccount.investedValue : undefined,
      commodityMetal: newAccount.type === 'commodity' ? newAccount.commodityMetal : undefined,
      manualPricePerGram: newAccount.type === 'commodity' ? newAccount.manualPricePerGram : undefined,
      avgNav: newAccount.type === 'mutual_funds' ? newAccount.avgNav : undefined,
      rewardUnit: (newAccount.type === 'rewards' || hasInternalRewards) ? (newAccount.rewardUnit?.trim() || undefined) : undefined,
      pointsConversionRate: (newAccount.type === 'rewards' || hasInternalRewards) ? newAccount.pointsConversionRate : undefined,
      rewardType: (newAccount.type === 'credit_card' || newAccount.type === 'debit_card') && newAccount.isCashbackEnabled
        ? (newAccount.rewardType || 'rupee')
        : (walletCountsInUnits ? 'points' : undefined),
      rewardOpeningBalances: updatedRewardOpeningBalances,
      rewardBalanceAdjustments: updatedRewardBalanceAdjustments,
      baseBalance: newAccount.type === 'epf' ? (parseFloat(openingBalanceInput) || 0) : undefined,
      baseBalanceDate: newAccount.type === 'epf' ? `${getCurrentMonthStr()}-01` : undefined,
      basePensionBalance: newAccount.type === 'epf' && (newAccount.basePensionBalance || 0) > 0 ? newAccount.basePensionBalance : undefined,
      currentEmployer: newAccount.type === 'epf' ? (newAccount.currentEmployer?.trim() || undefined) : undefined,
      joiningDate: newAccount.type === 'epf' ? newAccount.joiningDate : undefined,
      epfContributionBasis: newAccount.type === 'epf' ? (newAccount.epfContributionBasis || 'statutory_ceiling') : undefined,
      salaryRevisions: newAccount.type === 'epf' ? (newAccount.salaryRevisions || []) : undefined,
      isEpsDisabled: newAccount.type === 'epf' ? newAccount.isEpsDisabled : undefined,
      interestRateOverrides: newAccount.type === 'epf' ? newAccount.interestRateOverrides : undefined,
      epfBalanceAdjustments: newAccount.type === 'epf' ? newAccount.epfBalanceAdjustments : undefined,
    };

    if (editId) {
      updateAccount(accountData);
    } else {
      addAccount(accountData);
      // After the account, so the row lands on a card that exists.
      if (cardStart?.openingEntry) addTransaction(cardStart.openingEntry);
      if (gcPurchaseSource) {
        giftCardPurchaseLegs({
          giftCard: accountData,
          source: gcPurchaseSource,
          value: gcCardValue,
          paid: gcAmountPaid,
          date: format(new Date(), 'yyyy-MM-dd'),
          sourceLegId: generateId(),
          cardLegId: generateId(),
          cashbackLevelId: gcCashbackLevel,
        }).forEach(addTransaction);
      }
    }
    notifyLogosUpdated();

    setIsModalOpen(false);
    if (!editId && accountData.type === 'bank_account') setCardPromptBank(accountData);
  };

  /** "+ Details" on a bank tile: the account's edit form, its Bank Details block already open. */
  const openAddBankDetails = (bank: Account) => {
    openEditModal(bank);
    setNewAccount(a => ({ ...a, bankDetails: {} }));
  };

  const openAddDebitCard = (bank: Account) =>
    openAddModal({ type: 'debit_card', name: `${bank.name} Debit`, linkedBankAccountId: bank.id });

  const currentMonth = getCurrentMonthStr();

  const getAccountIcon = (acc: Account) => {
    return getAccountEmoji(acc.type, { isNcmcEnabled: acc.isNcmcEnabled, commodityMetal: acc.commodityMetal });
  };

  const getDestAccountUnit = (acc: Partial<Account>) => {
    if (acc.rewardUnit) return acc.rewardUnit;
    if (acc.cashbackDestinationAccountId) {
      const dest = data.accounts.find(a => a.id === acc.cashbackDestinationAccountId);
      if (dest && dest.rewardUnit) return dest.rewardUnit;
    }
    return '';
  };

  return (
    <div className="flex-col gap-6" style={{ maxWidth: '600px', margin: '0 auto', width: '100%' }}>
      <div className="flex justify-between row-with-action align-center" style={{ marginBottom: '1rem' }}>
        <h2 className="text-mono" style={{ fontSize: '1.5rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '1px', margin: 0 }}>accounts</h2>
        <button className="btn btn-primary" onClick={() => openAddModal()}>
          + Add New
        </button>
      </div>

      <div className="flex-col gap-10">
        {(() => {
          const TYPE_LABELS: Record<string, string> = {
            bank_account: 'Bank Accounts',
            credit_card: 'Credit Cards',
            debit_card: 'Debit Cards',
            e_wallet: 'E-Wallets',
            gift_card: 'Gift Cards',
            epf: 'EPF (Provident Fund)',
            stocks: 'Stocks & Investments',
            mutual_funds: 'Mutual Funds',
            rewards: 'Rewards & Cashback',
            cash: 'Physical Cash',
            commodity: 'Commodities',
            offset: 'Offset Ledgers'
          };

          const TYPE_ORDER = [
            'bank_account',
            'credit_card',
            'debit_card',
            'cash',
            'e_wallet',
            'gift_card',
            'rewards',
            'epf',
            'stocks',
            'mutual_funds',
            'commodity',
            'offset'
          ];

          // Archived accounts are hidden from the normal list — they get their own section below.
          const grouped = data.accounts.filter(a => !a.archived).reduce((acc, account) => {
            if (!acc[account.type]) acc[account.type] = [];
            acc[account.type].push(account);
            return acc;
          }, {} as Record<string, Account[]>);

          // Sort groups based on TYPE_ORDER, then append any remaining custom types
          const sortedTypes = [...TYPE_ORDER.filter(t => grouped[t]), ...Object.keys(grouped).filter(t => !TYPE_ORDER.includes(t))];

          const hasArchived = data.accounts.some(a => a.archived);
          if (sortedTypes.length === 0) {
            // Suppress the empty-state when only archived accounts remain — the Archived section
            // below carries the content.
            if (hasArchived) return null;
            return (
              <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
                <p className="text-muted text-center" style={{ padding: '2rem' }}>No accounts added yet.</p>
              </div>
            );
          }
          return sortedTypes.map((type, index) => {
            const isCollapsed = collapsedTypes.has(type);
            return (
              <div key={type} className="flex-col gap-4" style={{ marginTop: index === 0 ? '0' : '2.5rem' }}>
                <div
                  className="flex align-center gap-3"
                  style={{ padding: '0 0.5rem', marginBottom: isCollapsed ? '0' : '0.5rem', cursor: 'pointer', userSelect: 'none' }}
                  onClick={() => toggleCollapse(type)}
                >
                  <span className="text-mono" style={{ fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '2px', color: 'var(--accent)', opacity: 0.8, flexShrink: 0 }}>
                    {TYPE_LABELS[type] || type.replace('_', ' ')}
                  </span>
                  <div style={{ flex: 1, height: '1px', background: 'linear-gradient(to right, var(--accent), transparent)', opacity: 0.2, minWidth: '0.5rem' }}></div>
                  {isCollapsed && (
                    <span className="text-mono" style={{ fontSize: '0.65rem', color: 'var(--text-muted)', opacity: 0.6, whiteSpace: 'nowrap', flexShrink: 0 }}>
                      {grouped[type].length} {grouped[type].length === 1 ? 'account' : 'accounts'}
                    </span>
                  )}
                  <ChevronDown size={14} style={{ color: 'var(--accent)', opacity: 0.6, flexShrink: 0, transition: 'transform 0.2s ease', transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)' }} />
                </div>

                {!isCollapsed && <AccountRail
                  label={TYPE_LABELS[type] || type.replace('_', ' ')}
                  itemLabels={grouped[type].map(a => a.name)}
                >
                  {grouped[type].map(acc => {
                    const todayStr = format(new Date(), 'yyyy-MM-dd');
                    const linkedBank = linkedBankOf(acc, data.accounts);
                    const cardMonthSpend = linkedBank
                      ? debitCardMonthSpend(acc, data.transactions, data.accounts, currentMonth)
                      : 0;
                    const linkedCards = acc.type === 'bank_account'
                      ? data.accounts.filter(c => !c.archived && linkedBankOf(c, data.accounts)?.id === acc.id)
                      : [];
                    const rawBal = acc.type === 'credit_card'
                      ? calculateCycleBalance(acc, data.transactions, todayStr)
                      : calculateBalance(linkedBank ?? acc, data.transactions, currentMonth);
                    let bal = rawBal;
                    if (acc.type === 'credit_card') {
                      const rounding = acc.statementRounding || 'none';
                      if (rounding === 'round') bal = Math.round(rawBal);
                      else if (rounding === 'floor') bal = Math.floor(rawBal);
                      else if (rounding === 'ceil') bal = Math.ceil(rawBal);
                    }

                    const roundedBal = Math.round(bal * 100) / 100;

                    let openingBal = acc.openingBalances[currentMonth];
                    if (openingBal === undefined) {
                      const prevMonthDate = new Date();
                      prevMonthDate.setMonth(prevMonthDate.getMonth() - 1);
                      const prevMonthStr = `${prevMonthDate.getFullYear()}-${(prevMonthDate.getMonth() + 1).toString().padStart(2, '0')}`;
                      openingBal = calculateBalance(acc, data.transactions, prevMonthStr);
                    }

                    // PREV DUE — the latest CLOSED statement, from the one service that derives it.
                    //
                    // This tile was the last card surface still doing its own arithmetic, and it
                    // differed from every other one in ways that had nothing to do with intent: it
                    // ignored a hand-entered statement figure outright, it rounded `spend − every
                    // credit` rather than rounding the BILL and then subtracting what was paid
                    // against it, and it could not tell a payment from a cashback. The CYCLE it
                    // picked was always right — getLatestBilledCycle is the same month, derived the
                    // same way. It was the sum over that month nobody had moved.
                    //
                    // Kept SIGNED rather than reading `f.due`, because the tile below paints a
                    // negative figure green: an overpaid statement is money sitting on the card, and
                    // `due` is this same subtraction with a clamp at zero that would hide it.
                    const prevCycleDue = acc.type !== 'credit_card' ? null : (() => {
                      const cycle = getLatestBilledCycle(acc.statementDay || 1, parseISO(todayStr));
                      const f = getCardCycleFigures(acc, data.transactions, cycle);
                      return f.charged - f.settlement;
                    })();

                    const isFirstAccount = index === 0 && acc.id === grouped[type][0].id;

                    // Mutual fund market data — pre-computed once for middle + bottom sections
                    const mfTxUnits = acc.type === 'mutual_funds'
                      ? data.transactions
                        .filter(t => t.accountId === acc.id && t.numberOfShares !== undefined)
                        .reduce((sum, t) => t.type === 'credit' ? sum + Number(t.numberOfShares ?? 0) : sum - Number(t.numberOfShares ?? 0), 0)
                      : 0;
                    const mfTotalUnits = acc.type === 'mutual_funds' ? Number(acc.numberOfShares ?? 0) + mfTxUnits : 0;
                    const mfCurrentPrice = acc.type === 'mutual_funds' && acc.marketSymbol ? (prices[acc.marketSymbol] ?? null) : null;
                    const mfCurrentValue = mfCurrentPrice !== null && mfTotalUnits > 0 ? mfCurrentPrice * mfTotalUnits : null;
                    const mfEffectiveInvested = acc.type === 'mutual_funds'
                      ? acc.investedValue !== undefined
                        ? acc.investedValue + rawBal
                        : (acc.avgNav && mfTotalUnits > 0 ? acc.avgNav * mfTotalUnits : undefined)
                      : undefined;
                    // Average cost per unit — derived from the two figures above rather than stored,
                    // so it can never drift from them. Mirrors getInvestmentAccountStats().avgPrice,
                    // which Wealth and Ask Vault read; this card computes its own totals inline.
                    const mfAvgNav = mfEffectiveInvested !== undefined && mfTotalUnits > 0
                      ? mfEffectiveInvested / mfTotalUnits
                      : null;

                    // Commodity market data — pre-computed once for middle + bottom sections
                    const commodityTxGrams = acc.type === 'commodity'
                      ? data.transactions
                        .filter(t => t.accountId === acc.id && t.numberOfShares !== undefined)
                        .reduce((sum, t) => t.type === 'credit' ? sum + Number(t.numberOfShares ?? 0) : sum - Number(t.numberOfShares ?? 0), 0)
                      : 0;
                    const commodityTotalGrams = acc.type === 'commodity' ? Number(acc.numberOfShares ?? 0) + commodityTxGrams : 0;
                    // Manual override wins over the AI estimate; track which source we're showing.
                    const commodityFetchedPrice = acc.type === 'commodity' && acc.marketSymbol ? (prices[acc.marketSymbol] ?? null) : null;
                    const commodityPricePerGram = acc.type === 'commodity'
                      ? (acc.manualPricePerGram ?? commodityFetchedPrice)
                      : null;
                    const commodityPriceSource: 'manual' | 'estimate' | null =
                      acc.type !== 'commodity' || commodityPricePerGram === null ? null
                        : acc.manualPricePerGram !== undefined ? 'manual' : 'estimate';
                    // An estimate where Gemini couldn't identify the configured vendor → it's a generic
                    // market price, not the vendor's. Warn so a typo/fake vendor isn't shown as real.
                    const commodityVendorMissing = commodityPriceSource === 'estimate' && !!acc.marketSymbol
                      && getCommodityVendorFound(acc.marketSymbol) === false;
                    const commodityVendorName = commodityVendorMissing ? getCommodityVendor() : '';
                    const commodityCurrentValue = commodityPricePerGram !== null && commodityTotalGrams > 0 ? commodityPricePerGram * commodityTotalGrams : null;
                    const commodityEffectiveInvested = acc.type === 'commodity'
                      ? (acc.investedValue !== undefined ? acc.investedValue + rawBal : undefined)
                      : undefined;
                    const commodityAvgPerGram = commodityEffectiveInvested !== undefined && commodityTotalGrams > 0
                      ? commodityEffectiveInvested / commodityTotalGrams
                      : null;

                    // Stocks market data — pre-computed once for middle + bottom sections
                    const stockTxShares = acc.type === 'stocks'
                      ? data.transactions
                        .filter(t => t.accountId === acc.id && t.numberOfShares !== undefined)
                        .reduce((sum, t) => t.type === 'credit' ? sum + Number(t.numberOfShares ?? 0) : sum - Number(t.numberOfShares ?? 0), 0)
                      : 0;
                    const stockTotalShares = acc.type === 'stocks' ? Number(acc.numberOfShares ?? 0) + stockTxShares : 0;
                    const stockCurrentPrice = acc.type === 'stocks' && acc.marketSymbol ? (prices[acc.marketSymbol] ?? null) : null;
                    const stockCurrentValue = stockCurrentPrice !== null && stockTotalShares > 0 ? stockCurrentPrice * stockTotalShares : null;
                    const stockEffectiveInvested = acc.type === 'stocks'
                      ? (acc.investedValue !== undefined ? acc.investedValue + rawBal : undefined)
                      : undefined;
                    const stockAvgPrice = stockEffectiveInvested !== undefined && stockTotalShares > 0
                      ? stockEffectiveInvested / stockTotalShares
                      : null;

                    return (
                      <div key={acc.id} data-account-id={acc.id} className={`card flex-col ${isFirstAccount ? 'tour-first-account' : ''}`} style={{ padding: '0' }}>
                        {/* Top Section - Hardware / Branding */}
                        <div className="flex justify-between align-start" style={{ padding: '0.85rem 1rem', borderBottom: '1px solid var(--border-color)', backgroundColor: 'var(--bg-hover)' }}>
                          <div className="flex-col gap-1">
                            <span className="text-mono text-muted">{getAccountIcon(acc)} {acc.type.replace('_', ' ')}</span>
                            <span className="text-serif" style={{ fontSize: '1.15rem', color: 'var(--text-primary)' }}>{acc.name}</span>
                          </div>
                          <div className="flex gap-3">
                            <button
                              className="btn btn-secondary"
                              style={{ width: '36px', height: '36px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}
                              onClick={() => openEditModal(acc)}
                              title="Edit"
                            >
                              <Pencil size={16} />
                            </button>
                            <button
                              className="btn btn-secondary"
                              style={{ width: '36px', height: '36px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--danger)' }}
                              onClick={() => setDeleteConfirmId(acc.id)}
                              title="Delete"
                            >
                              <Trash2 size={16} />
                            </button>
                          </div>
                        </div>

                        {/* Middle Section - Balance */}
                        {acc.type === 'mutual_funds' ? (
                          <div className="flex justify-between align-start" style={{ padding: '0.85rem 1rem' }}>
                            <div className="flex-col gap-1">
                              <span className="text-mono text-muted text-xs">
                                {mfCurrentValue !== null ? 'CURRENT VALUE' : mfEffectiveInvested !== undefined ? 'INVESTED' : 'CURRENT VALUE'}
                              </span>
                              <span className="text-serif" style={{ fontSize: '1.8rem', color: (mfCurrentValue !== null && mfEffectiveInvested !== undefined && mfCurrentValue < mfEffectiveInvested) ? 'var(--danger)' : 'var(--success)', lineHeight: '1.2' }}>
                                {mfCurrentValue !== null
                                  ? formatCurrency(mfCurrentValue)
                                  : mfEffectiveInvested !== undefined
                                    ? formatCurrency(mfEffectiveInvested)
                                    : '—'}
                              </span>
                            </div>
                            {mfCurrentValue !== null && mfEffectiveInvested !== undefined && (
                              <div className="flex-col gap-1" style={{ alignItems: 'flex-end', textAlign: 'right' }}>
                                <span className="text-mono text-muted text-xs">INVESTED</span>
                                <span className="text-serif" style={{ fontSize: '1.4rem', color: 'var(--text-secondary)', marginTop: '0.1rem' }}>
                                  {formatCurrency(mfEffectiveInvested)}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : acc.type === 'commodity' ? (
                          <div className="flex justify-between align-start" style={{ padding: '0.85rem 1rem' }}>
                            <div className="flex-col gap-1">
                              <span className="text-mono text-muted text-xs">
                                {commodityCurrentValue !== null ? 'CURRENT VALUE' : commodityEffectiveInvested !== undefined ? 'INVESTED' : 'CURRENT VALUE'}
                              </span>
                              <span className="text-serif" style={{ fontSize: '1.8rem', color: (commodityCurrentValue !== null && commodityEffectiveInvested !== undefined && commodityCurrentValue < commodityEffectiveInvested) ? 'var(--danger)' : 'var(--success)', lineHeight: '1.2' }}>
                                {commodityCurrentValue !== null
                                  ? formatCurrency(commodityCurrentValue)
                                  : commodityEffectiveInvested !== undefined
                                    ? formatCurrency(commodityEffectiveInvested)
                                    : '—'}
                              </span>
                            </div>
                            {commodityCurrentValue !== null && commodityEffectiveInvested !== undefined && (
                              <div className="flex-col gap-1" style={{ alignItems: 'flex-end', textAlign: 'right' }}>
                                <span className="text-mono text-muted text-xs">INVESTED</span>
                                <span className="text-serif" style={{ fontSize: '1.4rem', color: 'var(--text-secondary)', marginTop: '0.1rem' }}>
                                  {formatCurrency(commodityEffectiveInvested)}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : acc.type === 'stocks' ? (
                          <div className="flex justify-between align-start" style={{ padding: '0.85rem 1rem' }}>
                            <div className="flex-col gap-1">
                              <span className="text-mono text-muted text-xs">
                                {stockCurrentValue !== null ? 'CURRENT VALUE' : stockEffectiveInvested !== undefined ? 'INVESTED' : 'CURRENT VALUE'}
                              </span>
                              <span className="text-serif" style={{ fontSize: '1.8rem', color: (stockCurrentValue !== null && stockEffectiveInvested !== undefined && stockCurrentValue < stockEffectiveInvested) ? 'var(--danger)' : 'var(--success)', lineHeight: '1.2' }}>
                                {stockCurrentValue !== null
                                  ? formatCurrency(stockCurrentValue)
                                  : stockEffectiveInvested !== undefined
                                    ? formatCurrency(stockEffectiveInvested)
                                    : '—'}
                              </span>
                            </div>
                            {stockCurrentValue !== null && stockEffectiveInvested !== undefined && (
                              <div className="flex-col gap-1" style={{ alignItems: 'flex-end', textAlign: 'right' }}>
                                <span className="text-mono text-muted text-xs">INVESTED</span>
                                <span className="text-serif" style={{ fontSize: '1.4rem', color: 'var(--text-secondary)', marginTop: '0.1rem' }}>
                                  {formatCurrency(stockEffectiveInvested)}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : linkedBank ? (
                          // Laid out like an unlinked debit card's tile (figure left, second figure
                          // right, Card button in its own row below) so every debit card in the row
                          // reads the same way. The right side names the bank the money comes from.
                          <div className="flex justify-between align-start gap-4" style={{ padding: '0.85rem 1rem' }}>
                            <div className="flex-col gap-1" style={{ minWidth: 0 }}>
                              <span className="text-mono text-muted text-xs">VIA CARD · {format(new Date(), 'MMM').toUpperCase()}</span>
                              <span className="text-serif" style={{ fontSize: '1.8rem', color: 'var(--text-primary)', lineHeight: '1.2' }}>
                                {formatCurrency(cardMonthSpend)}
                              </span>
                            </div>
                            <div className="flex-col gap-1" style={{ alignItems: 'flex-end', textAlign: 'right', minWidth: 0, maxWidth: '50%' }}>
                              <span className="text-mono text-muted text-xs">LINKED TO</span>
                              <span className="text-serif truncate" style={{ fontSize: '1.4rem', color: 'var(--text-secondary)', marginTop: '0.1rem', maxWidth: '100%' }}>
                                {linkedBank.name}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <div className="flex justify-between align-start" style={{ padding: '0.85rem 1rem', flexWrap: 'wrap' }}>
                            {/* A rewards wallet's unit caption sits under each figure. The two columns
                                split the row between them and the caption cuts off with an ellipsis,
                                so a long unit name ("Edge Reward Miles") never widens its column and
                                drops OPENING BAL onto a line of its own, which made the tile, and
                                every tile its row stretches to match, taller. */}
                            <div className="flex-col gap-1" style={acc.type === 'rewards' && acc.rewardUnit ? { flex: '1 1 auto', minWidth: 0 } : undefined}>
                              <span className="text-mono text-muted text-xs">
                                {acc.isNcmcEnabled ? 'PAYMENTS BALANCE' : acc.type === 'credit_card' ? 'UNBILLED' : 'TOTAL BALANCE'}
                              </span>
                              <span className="text-serif" style={{
                                fontSize: '1.8rem',
                                color: acc.type === 'credit_card'
                                  ? (roundedBal > 0 ? 'var(--danger)' : 'var(--success)')
                                  : (roundedBal >= 0 ? 'var(--success)' : 'var(--danger)'),
                                lineHeight: '1.2'
                              }}>
                                {acc.type === 'rewards' && acc.rewardUnit ? (
                                  <span className="flex-col" style={{ alignItems: 'flex-start', gap: '6px', lineHeight: '1' }}>
                                    {/* `bal` is rupees; the caption underneath names a unit, so the
                                        figure has to be converted or the two disagree by the rate. */}
                                    <span>{rupeesToRewardPoints(bal, acc)}</span>
                                    <span className="reward-unit-caption" title={acc.rewardUnit}>{acc.rewardUnit}</span>
                                  </span>
                                ) : (
                                  formatCurrency(bal)
                                )}
                              </span>
                            </div>

                            <div className="flex gap-4 align-end" style={acc.type === 'rewards' && acc.rewardUnit ? { flex: '1 1 auto', minWidth: 0, justifyContent: 'flex-end' } : undefined}>
                              {prevCycleDue !== null ? (
                                <div className="flex-col gap-1" style={{ alignItems: 'flex-end', textAlign: 'right' }}>
                                  <span className="text-mono text-muted text-xs">PREV BILL</span>
                                  <span className="text-serif" style={{ fontSize: '1.4rem', color: prevCycleDue > 0 ? 'var(--danger)' : 'var(--success)', marginTop: '0.1rem' }}>
                                    {formatCurrency(Math.abs(prevCycleDue))}
                                  </span>
                                </div>
                              ) : (
                                <div className="flex-col gap-1" style={{ alignItems: 'flex-end', textAlign: 'right', ...(acc.type === 'rewards' && acc.rewardUnit ? { flex: '1 1 auto', minWidth: 0 } : {}) }}>
                                  <span className="text-mono text-muted text-xs">OPENING BAL</span>
                                  <span className="text-serif" style={{ fontSize: '1.4rem', color: 'var(--text-secondary)', marginTop: '0.1rem', ...(acc.type === 'rewards' && acc.rewardUnit ? { alignSelf: 'stretch' } : {}) }}>
                                    {acc.type === 'rewards' && acc.rewardUnit ? (
                                      <span className="flex-col" style={{ alignItems: 'flex-end', gap: '6px', lineHeight: '1' }}>
                                        {/* Stored in rupees, captioned with a unit — convert, as the
                                            current balance beside it does. */}
                                        <span>{rupeesToRewardPoints(openingBal, acc)}</span>
                                        <span className="reward-unit-caption" title={acc.rewardUnit}>{acc.rewardUnit}</span>
                                      </span>
                                    ) : (
                                      formatCurrency(openingBal)
                                    )}
                                  </span>
                                </div>
                              )}
                            </div>
                            {/* One line under both figures: the limit on the left and, for a card that
                                earns points, its points balance on the right. The points used to get a
                                row of their own at the bottom, which made exactly those cards taller
                                than the rest of the Credit Cards row. */}
                            {acc.type === 'credit_card' && (acc.creditLimit || (acc.isCashbackEnabled && acc.rewardType === 'points' && acc.rewardUnit)) ? (
                              <div className="flex justify-between align-center row-with-action" style={{ flexBasis: '100%', marginTop: '0.65rem', gap: '0.75rem' }}>
                                <span className="text-muted text-xs">{acc.creditLimit ? `Card Limit: ${formatCurrency(acc.creditLimit)}` : ''}</span>
                                {acc.isCashbackEnabled && acc.rewardType === 'points' && acc.rewardUnit && (
                                  // Worded and set exactly like the limit beside it: the two are one line.
                                  <span className="text-muted text-xs" style={{ flexShrink: 0 }}>
                                    {acc.rewardUnit}: {calculateBalance(acc, data.transactions, currentMonth, false, true, data.cashbackStatements)}
                                  </span>
                                )}
                              </div>
                            ) : null}
                          </div>
                        )}



                        {/* Bottom Section - Auxiliary Details */}
                        {acc.isNcmcEnabled && (
                          <div className="flex justify-between row-with-action align-center" style={{ padding: '0.65rem 1rem', borderTop: '1px solid var(--border-color)', backgroundColor: 'var(--bg-hover)' }}>
                            <span className="text-mono text-muted text-xs">TRAVEL WALLET</span>
                            <div className="flex align-center gap-3">
                              <span className="text-serif" style={{ color: 'var(--accent)', fontSize: '1.1rem' }}>
                                {formatCurrency(calculateBalance(acc, data.transactions, currentMonth, true))}
                              </span>
                              {acc.cardDetails?.cardNumber && (
                                <>
                                  <div style={{ width: '1px', height: '18px', background: 'var(--border-color)', margin: '0 4px', opacity: 0.5 }} />
                                  <button
                                    className="btn btn-secondary flex align-center gap-2"
                                    style={{ fontSize: '0.7rem', padding: '0.35rem 0.75rem', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700, color: 'var(--accent)' }}
                                    onClick={() => setViewingCard(acc)}
                                  >
                                    <CreditCard size={14} />
                                    <span>Card</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Two fixed rows, not one wrapping one. The days and the buttons used to share
                            a single flex row, so a card WITH saved details (two buttons) wrapped and
                            pushed "Pay due by" to the far edge, while a card without them (one button)
                            fitted on one line — the same footer in two layouts depending on whether a
                            card number had been typed in. Now the days always sit on their own row,
                            cycle left and due right, and the buttons on the row below: Statement at
                            the left end, Card at the right end when there is a card to show. */}
                        {acc.type === 'credit_card' && (
                          <div style={{ borderTop: '1px solid var(--border-color)' }}>
                            <div className="flex justify-between align-center gap-4" style={{ padding: '0.65rem 1rem' }}>
                              <div className="flex-col gap-1">
                                <span className="text-mono text-muted" style={{ fontSize: '10px' }}>STATEMENT CYCLE</span>
                                <span style={{ fontSize: '0.9rem', color: 'var(--text-primary)' }}>{acc.statementDay ? getOrdinalSuffix(acc.statementDay) : 'N/A'}</span>
                              </div>
                              <div className="flex-col align-end gap-1">
                                <span className="text-mono text-muted" style={{ fontSize: '10px' }}>PAY DUE BY</span>
                                <span style={{ fontSize: '0.9rem', color: 'var(--text-primary)' }}>{acc.dueDay ? getOrdinalSuffix(acc.dueDay) : 'N/A'}</span>
                              </div>
                            </div>

                            <div className="flex justify-between align-center gap-3" style={{ padding: '0.65rem 1rem', borderTop: '1px solid var(--border-color)' }}>
                              <button
                                className="btn btn-secondary flex align-center gap-2"
                                style={{ fontSize: '0.7rem', padding: '0.4rem 0.8rem', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700 }}
                                onClick={() => onViewStatement(acc)}
                              >
                                <FileText size={14} />
                                <span>Statement</span>
                              </button>

                              {acc.cardDetails?.cardNumber && (
                                <button
                                  className="btn btn-secondary flex align-center gap-2"
                                  style={{ fontSize: '0.7rem', padding: '0.4rem 0.8rem', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700, color: 'var(--accent)' }}
                                  onClick={() => setViewingCard(acc)}
                                >
                                  <CreditCard size={14} />
                                  <span>Card</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Every debit card's Card button sits in its own bottom row, shaded like the
                            travel-wallet row an NCMC card carries it in (that row has it already). */}
                        {acc.type === 'debit_card' && !acc.isNcmcEnabled && acc.cardDetails?.cardNumber && (
                          <div className="flex justify-end align-center gap-4" style={{ padding: '0.65rem 1rem', borderTop: '1px solid var(--border-color)', backgroundColor: 'var(--bg-hover)' }}>
                            <button
                              className="btn btn-secondary flex align-center gap-2"
                              style={{ fontSize: '0.7rem', padding: '0.4rem 0.8rem', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700, color: 'var(--accent)' }}
                              onClick={() => setViewingCard(acc)}
                            >
                              <CreditCard size={14} />
                              <span>Card</span>
                            </button>
                          </div>
                        )}

                        {/* A gift card's footer: how long it's good for, and the two things done
                            with one at a till — check what's left on it, and show the number and PIN. */}
                        {acc.type === 'gift_card' && (() => {
                          const days = giftCardDaysLeft(acc);
                          const expired = days !== null && days < 0;
                          const soon = days !== null && days >= 0 && days <= GIFT_CARD_WARN_DAYS;
                          return (
                            <div style={{ borderTop: '1px solid var(--border-color)', backgroundColor: 'var(--bg-hover)' }}>
                              <div className="flex justify-between row-with-action align-center gap-3" style={{ padding: '0.65rem 1rem' }}>
                                <span className="text-mono text-muted text-xs">{expired ? 'EXPIRED' : 'VALID TILL'}</span>
                                <span className="text-xs" style={{ color: expired ? 'var(--danger)' : soon ? 'var(--warning, #f59e0b)' : 'var(--text-primary)', fontWeight: expired || soon ? 700 : 400 }}>
                                  {acc.giftCardExpiry
                                    ? `${format(parseISO(acc.giftCardExpiry), 'd MMM yyyy')}${soon ? (days === 0 ? ' · today' : ` · ${days} ${days === 1 ? 'day' : 'days'} left`) : ''}`
                                    : 'No expiry date'}
                                </span>
                              </div>
                              <div className="flex justify-between align-center gap-3" style={{ padding: '0.65rem 1rem', borderTop: '1px solid var(--border-color)' }}>
                                <CheckBalanceLink account={acc} />
                                {(acc.cardDetails?.cardNumber || acc.cardDetails?.pin) && (
                                  <button
                                    className="btn btn-secondary flex align-center gap-2"
                                    style={{ fontSize: '0.7rem', padding: '0.4rem 0.8rem', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700, color: 'var(--accent)' }}
                                    onClick={() => setViewingGiftCard(acc)}
                                  >
                                    <Ticket size={14} />
                                    <span>Card</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })()}

                        {/* The saved account number, last four only, and the way into the rest. Every
                            bank tile has this row, so tiles side by side in the carousel line up
                            instead of the ones without details trailing an empty gap. */}
                        {acc.type === 'bank_account' && (
                          <div className="flex justify-between align-center gap-4" style={{ flexWrap: 'nowrap', padding: '0.65rem 1rem', borderTop: '1px solid var(--border-color)', backgroundColor: 'var(--bg-hover)' }}>
                            <div className="flex-col gap-1" style={{ minWidth: 0, flex: '1 1 0%' }}>
                              <span className="text-mono text-muted text-xs">ACCOUNT NO</span>
                              {acc.bankDetails?.accountNumber ? (
                                <span className="text-xs" style={{ fontFamily: "'Overpass Mono', monospace", color: 'var(--text-primary)' }}>
                                  {maskedAccountNumber(acc.bankDetails.accountNumber)}
                                </span>
                              ) : (
                                <span className="text-xs text-muted">Not added</span>
                              )}
                            </div>
                            {acc.bankDetails ? (
                              <button
                                className="btn btn-secondary flex align-center gap-2"
                                style={{ fontSize: '0.7rem', padding: '0.4rem 0.8rem', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700, color: 'var(--accent)', flexShrink: 0 }}
                                onClick={() => setViewingBankDetails(acc)}
                              >
                                <Landmark size={14} />
                                <span>Details</span>
                              </button>
                            ) : (
                              <button
                                className="btn btn-secondary flex align-center gap-2"
                                style={{ fontSize: '0.7rem', padding: '0.4rem 0.8rem', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700, flexShrink: 0 }}
                                onClick={() => openAddBankDetails(acc)}
                              >
                                <Plus size={14} />
                                <span>Details</span>
                              </button>
                            )}
                          </div>
                        )}

                        {acc.type === 'bank_account' && (
                          <div className="flex justify-between align-center gap-4" style={{ flexWrap: 'nowrap', padding: '0.65rem 1rem', borderTop: '1px solid var(--border-color)', backgroundColor: 'var(--bg-hover)' }}>
                            <div className="flex-col gap-1" style={{ minWidth: 0, flex: '1 1 0%' }}>
                              <span className="text-mono text-muted text-xs">DEBIT {linkedCards.length === 1 ? 'CARD' : 'CARDS'}</span>
                              {linkedCards.length > 0 ? (
                                <span className="text-xs flex align-center" style={{ minWidth: 0, gap: '0.35rem', color: 'var(--text-primary)' }} title={linkedCards.map(c => c.name).join(', ')}>
                                  <span className="flex align-center" style={{ minWidth: 0, overflow: 'hidden' }}>
                                    {linkedCards.slice(0, 2).map((c, i) => (
                                      <Fragment key={c.id}>
                                        {i > 0 && <span style={{ flexShrink: 0, whiteSpace: 'pre' }}> · </span>}
                                        <button
                                          type="button"
                                          className="flex align-center linked-card-link"
                                          style={{ minWidth: 0, gap: '0.3em', padding: 0, color: 'inherit', fontSize: 'inherit' }}
                                          onClick={() => revealAccount(c)}
                                          aria-label={`Go to ${c.name}`}
                                        >
                                          <span style={{ flexShrink: 0, lineHeight: 1, display: 'flex', alignItems: 'center' }}>{getAccountIcon(c)}</span>
                                          <span className="truncate" style={{ minWidth: 0 }}>{c.name}</span>
                                        </button>
                                      </Fragment>
                                    ))}
                                  </span>
                                  {linkedCards.length > 2 && (
                                    <span className="text-muted" style={{ flexShrink: 0 }}>+ {linkedCards.length - 2} more</span>
                                  )}
                                </span>
                              ) : (
                                <span className="text-xs text-muted">None linked</span>
                              )}
                            </div>
                            <button
                              className="btn btn-secondary flex align-center gap-2"
                              style={{ fontSize: '0.7rem', padding: '0.4rem 0.8rem', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700, flexShrink: 0 }}
                              onClick={() => openAddDebitCard(acc)}
                            >
                              <Plus size={14} />
                              <span>Card</span>
                            </button>
                          </div>
                        )}

                        {acc.type !== 'credit_card' && acc.isCashbackEnabled && acc.rewardType === 'points' && acc.rewardUnit && (
                          <div className="flex justify-between row-with-action align-center" style={{ padding: '0.65rem 1rem', borderTop: '1px solid var(--border-color)', backgroundColor: 'var(--bg-hover)' }}>
                            <span className="text-mono text-muted text-xs" style={{ textTransform: 'uppercase', fontWeight: 800 }}>{acc.rewardUnit}</span>
                            <span className="text-serif" style={{ color: 'var(--accent)', fontSize: '1.2rem', fontWeight: 700 }}>
                              {calculateBalance(acc, data.transactions, currentMonth, false, true, data.cashbackStatements)}
                            </span>
                          </div>
                        )}

                        {acc.type === 'mutual_funds' && (() => {
                          const mfPnl = mfCurrentValue !== null && mfEffectiveInvested !== undefined ? mfCurrentValue - mfEffectiveInvested : null;
                          const mfPnlPct = mfPnl !== null && mfEffectiveInvested! > 0 ? (mfPnl / mfEffectiveInvested!) * 100 : null;
                          const isRefreshing = acc.marketSymbol ? refreshingSymbols.has(acc.marketSymbol) : false;
                          const isFailed = acc.marketSymbol ? failedSymbols.has(acc.marketSymbol) : false;
                          const isFresh = acc.marketSymbol ? isCacheFresh(acc.marketSymbol, 'mf') : false;
                          const refreshNav = async () => {
                            const sym = acc.marketSymbol!;
                            setSymbolRefreshing(sym, true);
                            const price = await fetchMFNav(sym);
                            if (price !== null) setPrices(prev => ({ ...prev, [sym]: price })); else markSymbolFailed(sym);
                            setSymbolRefreshing(sym, false);
                          };
                          const showPnl = mfPnl !== null && mfPnlPct !== null && !isRefreshing;
                          const showPnlSkeleton = isRefreshing && mfEffectiveInvested !== undefined;
                          // See HOLDING_ROW_STYLE for the grid these two rows form.
                          return (
                            <>
                              {(acc.marketSymbol || mfAvgNav !== null) && (
                                <div className="flex justify-between align-center row-with-action" style={HOLDING_ROW_STYLE}>
                                  <div className="flex align-center" style={{ gap: '0.75rem', minWidth: 0 }}>
                                    {acc.marketSymbol && ((mfCurrentPrice !== null || isRefreshing) ? (
                                      <>
                                        <HoldingStat label="CURRENT NAV">
                                          {isRefreshing
                                            ? <span className="skeleton-bar" style={{ width: '4rem', height: '1.1rem', marginTop: '0.2rem' }} />
                                            : <span style={holdingValueStyle('var(--accent)')}>₹{fmtPrice(mfCurrentPrice!)}</span>
                                          }
                                        </HoldingStat>
                                        {isFailed && !isRefreshing && (
                                          <span style={{ fontSize: '0.65rem', color: 'var(--danger)' }}>fetch<br />failed</span>
                                        )}
                                        {(!isFresh || isRefreshing) && (
                                          <PriceRefreshButton title="Refresh NAV" isRefreshing={isRefreshing} isFailed={isFailed} isFresh={isFresh} onClick={refreshNav} />
                                        )}
                                      </>
                                    ) : (
                                      <PriceNotLoaded label="CURRENT NAV" failedText="Symbol not found" fetchText="Fetch NAV" isFailed={isFailed} isRefreshing={isRefreshing} onFetch={refreshNav} />
                                    ))}
                                  </div>
                                  {mfAvgNav !== null && (
                                    <HoldingStat label="AVG NAV" end>
                                      <span style={holdingValueStyle('var(--text-primary)')}>₹{fmtPrice(mfAvgNav)}</span>
                                    </HoldingStat>
                                  )}
                                </div>
                              )}
                              {(mfTotalUnits > 0 || showPnl || showPnlSkeleton) && (
                                <div className="flex justify-between align-center row-with-action" style={HOLDING_ROW_STYLE}>
                                  {mfTotalUnits > 0
                                    ? (
                                      <HoldingStat label="TOTAL UNITS">
                                        <span style={holdingValueStyle('var(--accent)')}>{mfTotalUnits.toLocaleString('en-IN', { maximumFractionDigits: 4 })}</span>
                                      </HoldingStat>
                                    )
                                    : <div />}
                                  {showPnl
                                    ? <PnlStat pnl={mfPnl!} pct={mfPnlPct!} />
                                    : showPnlSkeleton && (
                                      <HoldingStat label="P&L" end>
                                        <span className="skeleton-bar" style={{ width: '5rem', height: '1.1rem', marginTop: '0.2rem' }} />
                                      </HoldingStat>
                                    )}
                                </div>
                              )}
                            </>
                          );
                        })()}

                        {acc.type === 'stocks' && (() => {
                          const totalShares = stockTotalShares;
                          const hasShares = acc.numberOfShares !== undefined || stockTxShares !== 0;
                          const currentPrice = stockCurrentPrice;
                          const effectiveInvested = stockEffectiveInvested;
                          const hasPnLSetup = !!acc.marketSymbol && effectiveInvested !== undefined && totalShares > 0;
                          const isRefreshing = acc.marketSymbol ? refreshingSymbols.has(acc.marketSymbol) : false;
                          const isFailed = acc.marketSymbol ? failedSymbols.has(acc.marketSymbol) : false;
                          const isFresh = acc.marketSymbol ? isCacheFresh(acc.marketSymbol, 'stock') : false;

                          if (!hasShares && !hasPnLSetup) return null;

                          const currentValue = stockCurrentValue;
                          const pnl = currentValue !== null && effectiveInvested !== undefined ? currentValue - effectiveInvested : null;
                          const pnlPct = pnl !== null && effectiveInvested! > 0 ? (pnl / effectiveInvested!) * 100 : null;
                          const refreshPrice = async () => {
                            const sym = acc.marketSymbol!;
                            setSymbolRefreshing(sym, true);
                            const price = await fetchStockPrice(sym);
                            if (price !== null) setPrices(prev => ({ ...prev, [sym]: price })); else markSymbolFailed(sym);
                            setSymbolRefreshing(sym, false);
                          };
                          const showPnl = hasPnLSetup && pnl !== null && pnlPct !== null && !isRefreshing;
                          const showPnlSkeleton = hasPnLSetup && isRefreshing;
                          // See HOLDING_ROW_STYLE for the grid these two rows form.
                          return (
                            <>
                              {(hasPnLSetup || stockAvgPrice !== null) && (
                                <div className="flex justify-between align-center row-with-action" style={HOLDING_ROW_STYLE}>
                                  <div className="flex align-center" style={{ gap: '0.75rem', minWidth: 0 }}>
                                    {hasPnLSetup && ((currentPrice !== null || isRefreshing) ? (
                                      <>
                                        <HoldingStat label="LTP">
                                          {isRefreshing
                                            ? <span className="skeleton-bar" style={{ width: '4.5rem', height: '1.1rem', marginTop: '0.2rem' }} />
                                            : <span style={holdingValueStyle('var(--accent)')}>₹{fmtPrice(currentPrice!)}</span>
                                          }
                                        </HoldingStat>
                                        {isFailed && !isRefreshing && (
                                          <span style={{ fontSize: '0.65rem', color: 'var(--danger)' }}>fetch<br />failed</span>
                                        )}
                                        {(!isFresh || isRefreshing) && (
                                          <PriceRefreshButton title="Refresh price" isRefreshing={isRefreshing} isFailed={isFailed} isFresh={isFresh} onClick={refreshPrice} />
                                        )}
                                      </>
                                    ) : (
                                      <PriceNotLoaded label="LTP" failedText="Symbol not found" fetchText="Fetch" isFailed={isFailed} isRefreshing={isRefreshing} onFetch={refreshPrice} />
                                    ))}
                                  </div>
                                  {stockAvgPrice !== null && (
                                    <HoldingStat label="AVG / SHARE" end>
                                      <span style={holdingValueStyle('var(--text-primary)')}>₹{fmtPrice(stockAvgPrice)}</span>
                                    </HoldingStat>
                                  )}
                                </div>
                              )}
                              {(hasShares || showPnl || showPnlSkeleton) && (
                                <div className="flex justify-between align-center row-with-action" style={HOLDING_ROW_STYLE}>
                                  {hasShares
                                    ? (
                                      <HoldingStat label="TOTAL SHARES">
                                        <span style={holdingValueStyle('var(--accent)')}>{totalShares.toLocaleString('en-IN', { maximumFractionDigits: 4 })}</span>
                                      </HoldingStat>
                                    )
                                    : <div />}
                                  {showPnl
                                    ? <PnlStat pnl={pnl!} pct={pnlPct!} />
                                    : showPnlSkeleton && (
                                      <HoldingStat label="P&L" end>
                                        <span className="skeleton-bar" style={{ width: '5.5rem', height: '1.1rem', marginTop: '0.2rem' }} />
                                      </HoldingStat>
                                    )}
                                </div>
                              )}
                            </>
                          );
                        })()}

                        {acc.type === 'commodity' && (() => {
                          const isRefreshing = acc.marketSymbol ? refreshingSymbols.has(acc.marketSymbol) : false;
                          const isFailed = acc.marketSymbol ? failedSymbols.has(acc.marketSymbol) : false;
                          const isFresh = acc.marketSymbol ? isCommodityCacheFresh(acc.marketSymbol) : false;
                          const refreshPrice = async () => {
                            const sym = acc.marketSymbol!;
                            setSymbolRefreshing(sym, true);
                            const p = await fetchCommodityPriceINR(sym);
                            if (p !== null) setPrices(prev => ({ ...prev, [sym]: p })); else markSymbolFailed(sym);
                            setSymbolRefreshing(sym, false);
                          };
                          const pnl = commodityCurrentValue !== null && commodityEffectiveInvested !== undefined && !isRefreshing
                            ? commodityCurrentValue - commodityEffectiveInvested
                            : null;
                          const pnlPct = pnl !== null && commodityEffectiveInvested! > 0 ? (pnl / commodityEffectiveInvested!) * 100 : 0;
                          // See HOLDING_ROW_STYLE for the grid these two rows form. The price row is
                          // top-aligned: the price can carry a source note under it (manual / estimate),
                          // and the average opposite should line up with the price, not float mid-note.
                          return (
                            <>
                              {(acc.marketSymbol || commodityAvgPerGram !== null) && (
                                <div className="flex justify-between align-start row-with-action" style={{ ...HOLDING_ROW_STYLE, flexWrap: 'nowrap', gap: '0.75rem' }}>
                                  <div className="flex align-center" style={{ gap: '0.75rem', minWidth: 0 }}>
                                    {acc.marketSymbol && ((commodityPricePerGram !== null || isRefreshing) ? (
                                      <>
                                        <HoldingStat label="PRICE / GRAM">
                                          {isRefreshing
                                            ? <span className="skeleton-bar" style={{ width: '4rem', height: '1.1rem', marginTop: '0.2rem' }} />
                                            : <span style={holdingValueStyle('var(--accent)')}>
                                              {commodityPriceSource === 'estimate' ? '≈ ' : ''}₹{fmtPrice(commodityPricePerGram!)}
                                            </span>
                                          }
                                          {!isRefreshing && commodityPriceSource && (
                                            <span className="text-mono text-muted" style={{ fontSize: '0.6rem', marginTop: '0.1rem', fontStyle: 'italic', wordBreak: 'break-word', ...(commodityVendorMissing ? { color: 'var(--warning)' } : {}) }}>
                                              {commodityPriceSource === 'manual'
                                                ? 'manual price'
                                                : commodityVendorMissing
                                                  ? `couldn't find “${commodityVendorName}” · market estimate`
                                                  : 'approx · AI estimate'}
                                            </span>
                                          )}
                                        </HoldingStat>
                                        {commodityPriceSource === 'estimate' && (!isFresh || isRefreshing) && (
                                          <PriceRefreshButton title="Refresh estimate" isRefreshing={isRefreshing} isFailed={isFailed} isFresh={isFresh} onClick={refreshPrice} />
                                        )}
                                      </>
                                    ) : (
                                      <PriceNotLoaded label="PRICE / GRAM" failedText="Fetch failed" fetchText="Fetch" isFailed={isFailed} isRefreshing={isRefreshing} onFetch={refreshPrice} />
                                    ))}
                                  </div>
                                  {commodityAvgPerGram !== null && (
                                    <HoldingStat label="AVG / GRAM" end>
                                      <span style={holdingValueStyle('var(--text-primary)')}>₹{fmtPrice(commodityAvgPerGram)}</span>
                                    </HoldingStat>
                                  )}
                                </div>
                              )}
                              {(commodityTotalGrams > 0 || pnl !== null) && (
                                <div className="flex justify-between align-center row-with-action" style={HOLDING_ROW_STYLE}>
                                  {commodityTotalGrams > 0
                                    ? (
                                      <HoldingStat label="TOTAL GRAMS">
                                        <span style={holdingValueStyle('var(--accent)')}>{commodityTotalGrams.toLocaleString('en-IN', { maximumFractionDigits: 4 })} g</span>
                                      </HoldingStat>
                                    )
                                    : <div />}
                                  {pnl !== null && <PnlStat pnl={pnl} pct={pnlPct} />}
                                </div>
                              )}
                            </>
                          );
                        })()}
                      </div>
                    );
                  })}
                </AccountRail>}
              </div>
            );
          });
        })()}

        {/* Archived (soft-deleted) accounts — kept so their transaction history still resolves a
            name. Restorable; hidden from pickers/totals everywhere else. */}
        {data.accounts.some(a => a.archived) && (
          <div className="flex-col gap-4" style={{ marginTop: '2.5rem' }}>
            <div
              className="flex align-center gap-3"
              style={{ padding: '0 0.5rem', marginBottom: archivedCollapsed ? '0' : '0.5rem', cursor: 'pointer', userSelect: 'none' }}
              onClick={() => setArchivedCollapsed(prev => !prev)}
            >
              <span className="text-mono" style={{ fontSize: '0.75rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '2px', color: 'var(--text-muted)', opacity: 0.8, flexShrink: 0 }}>
                Archived
              </span>
              <div style={{ flex: 1, height: '1px', background: 'linear-gradient(to right, var(--text-muted), transparent)', opacity: 0.2, minWidth: '0.5rem' }}></div>
              {archivedCollapsed && (
                <span className="text-mono" style={{ fontSize: '0.65rem', color: 'var(--text-muted)', opacity: 0.6, whiteSpace: 'nowrap', flexShrink: 0 }}>
                  {data.accounts.filter(a => a.archived).length} {data.accounts.filter(a => a.archived).length === 1 ? 'account' : 'accounts'}
                </span>
              )}
              <ChevronDown size={14} style={{ color: 'var(--text-muted)', opacity: 0.6, flexShrink: 0, transition: 'transform 0.2s ease', transform: archivedCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)' }} />
            </div>
            {!archivedCollapsed && <div className="flex-col gap-3">
              {data.accounts.filter(a => a.archived).map(acc => (
                <div key={acc.id} className="card flex justify-between align-center row-with-action" style={{ padding: '0.9rem 1rem', opacity: 0.7 }}>
                  <div className="flex-col" style={{ gap: '0.15rem' }}>
                    <span className="text-mono" style={{ fontSize: '0.9rem', fontWeight: 700 }}>{acc.name}</span>
                    <span className="text-mono text-muted text-xs" style={{ textTransform: 'capitalize' }}>{acc.type.replace(/_/g, ' ')} · deleted</span>
                  </div>
                  <button
                    className="btn btn-secondary"
                    style={{ fontSize: '0.72rem', padding: '0.4rem 0.9rem' }}
                    onClick={() => restoreAccount(acc.id)}
                  >
                    Restore
                  </button>
                </div>
              ))}
            </div>}
          </div>
        )}
      </div>

      {isModalOpen && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>{editId ? 'Edit Account' : 'Add New Account'}</h3>
              <button onClick={() => setIsModalOpen(false)}><X /></button>
            </div>
            <div className="modal-body" ref={modalBodyRef}>
              <div className="input-group">
                <label>Account Name{newAccount.type === 'gift_card' && <ScanTag mark={giftMarks.name} />}</label>
                <input
                  className={`input-field ${errors.name ? 'border-danger' : ''}`}
                  value={newAccount.name}
                  onChange={e => {
                    setNewAccount({ ...newAccount, name: e.target.value });
                    if (giftMarks.name) setGiftMarks(m => ({ ...m, name: undefined }));
                    if (errors.name) setErrors(prev => ({ ...prev, name: '' }));
                  }}
                  placeholder={ACCOUNT_NAME_PLACEHOLDER[newAccount.type || ''] || 'Name this account'}
                />
                {errors.name && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.name}</span>}
              </div>
              <CustomPicker
                label="Account Type"
                value={newAccount.type || ''}
                options={accountTypeOptions}
                onChange={val => {
                  setNewAccount({ ...newAccount, type: val as AccountType });
                  if (errors.type) setErrors(prev => ({ ...prev, type: '' }));
                  setSymbolInput('');
                  setSymbolResults([]);
                  setSymbolDropdownOpen(false);
                }}
                error={errors.type}
                iconGetter={id => getAccountEmoji(id)}
              />
              {newAccount.type === 'debit_card' && (() => {
                const bankOptions = data.accounts.filter(a =>
                  a.type === 'bank_account' && (!a.archived || a.id === newAccount.linkedBankAccountId));
                const linkedBank = linkedBankOf(newAccount, data.accounts);
                return (
                  <>
                    <CustomPicker
                      label="Linked Bank Account"
                      value={newAccount.linkedBankAccountId || ''}
                      options={[
                        { id: '', name: 'None (standalone card)', subtext: 'Prepaid, forex or wallet card with its own balance' },
                        ...bankOptions.map(a => ({
                          id: a.id,
                          name: a.archived ? `${a.name} (deleted)` : a.name,
                          subtext: formatCurrency(calculateBalance(a, data.transactions, getCurrentMonthStr())),
                        })),
                      ]}
                      onChange={val => {
                        setNewAccount({ ...newAccount, linkedBankAccountId: val || undefined });
                        if (errors.openingBalance) setErrors(prev => ({ ...prev, openingBalance: '' }));
                        if (issuerQuery === issuerSeedLabel) {
                          const nextMark = resolveIssuerMark(newAccount.name, newAccount.cardDetails, bankOptions.find(a => a.id === val)?.name);
                          setIssuerQuery(nextMark ? issuerMarkLabel(nextMark) : '');
                        }
                      }}
                      iconGetter={id => getAccountEmoji(id ? 'bank_account' : 'debit_card')}
                    />
                    {linkedBank && (
                      <p className="text-xs text-muted" style={{ margin: '-0.25rem 0 1rem' }}>
                        Spends on this card come out of {linkedBank.name}. The card has no balance of its own.
                      </p>
                    )}
                  </>
                );
              })()}
              {newAccount.type !== 'mutual_funds' && newAccount.type !== 'stocks' && newAccount.type !== 'commodity' && newAccount.type !== 'credit_card' && !linkedBankOf(newAccount, data.accounts) && (
                <div className="input-group">
                  {/* Named in the unit it is actually typed in, for a wallet that has one — the
                      field means 500 Chips, not ₹500, and nothing else on the form would say so. */}
                  <label>
                    {editId ? 'Current Balance' : newAccount.type === 'gift_card' ? 'Card Value' : 'Opening Balance'}
                    {' '}({newAccount.type === 'gift_card' ? '₹' : newAccount.type === 'rewards' && newAccount.rewardUnit?.trim() && (newAccount.pointsConversionRate || 0) > 0
                      ? newAccount.rewardUnit.trim()
                      : 'Current Month'})
                    {newAccount.type === 'gift_card' && <ScanTag mark={giftMarks.value} />}
                  </label>
                  <NumericInput
                    allowNegative={balanceMayBeNegative || !!editId}
                    className={`input-field ${errors.openingBalance ? 'border-danger' : ''}`}
                    value={openingBalanceInput}
                    onValueChange={(text) => {
                      setOpeningBalanceInput(text);
                      if (giftMarks.value) setGiftMarks(m => ({ ...m, value: undefined }));
                      if (errors.openingBalance) setErrors(prev => ({ ...prev, openingBalance: '' }));
                    }}
                    placeholder="0.00"
                  />
                  {errors.openingBalance && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.openingBalance}</span>}
                </div>
              )}

              {newAccount.type === 'gift_card' && !editId && (
                <>
                  <CustomPicker
                    label="Paid From"
                    value={gcPaidFrom}
                    placeholder="None (No Payment Logged)"
                    options={[
                      { id: '', name: 'None (No Payment Logged)' },
                      ...[...data.accounts].sort(sortByAccountType)
                        .filter(a => !a.archived && !linkedBankOf(a, data.accounts)?.archived
                          && ['bank_account', 'credit_card', 'debit_card', 'cash', 'e_wallet', 'gift_card'].includes(a.type))
                        .map(a => ({ id: a.id, name: a.name, group: getAccountGroupLabel(a.type, a.archived) })),
                    ]}
                    onChange={val => {
                      setGcPaidFrom(val);
                      setGcCashbackLevel('');
                      if (errors.gcAmountPaid) setErrors(prev => ({ ...prev, gcAmountPaid: '' }));
                    }}
                    iconGetter={id => {
                      const acc = data.accounts.find(a => a.id === id);
                      return acc ? getAccountIcon(acc) : '🚫';
                    }}
                  />
                  {gcPurchaseSource && (
                    <div className="input-group gc-amount-paid">
                      <label>Amount Paid</label>
                      <div className="flex" style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
                        {([false, true] as const).map(custom => (
                          <button
                            key={String(custom)}
                            type="button"
                            className="text-mono text-xs font-bold"
                            style={{
                              flex: 1,
                              padding: '0.6rem 0.5rem',
                              background: custom === gcCustomPaid ? 'var(--accent)' : 'transparent',
                              color: custom === gcCustomPaid ? 'var(--btn-text)' : 'var(--text-secondary)',
                              border: 'none',
                              cursor: 'pointer',
                              letterSpacing: '0.5px',
                            }}
                            onClick={() => {
                              setGcCustomPaid(custom);
                              if (custom && !gcPaidInput.trim() && gcCardValue > 0) setGcPaidInput(String(gcCardValue));
                              if (errors.gcAmountPaid) setErrors(prev => ({ ...prev, gcAmountPaid: '' }));
                            }}
                          >
                            {custom ? 'CUSTOM AMOUNT' : 'SAME AMOUNT'}
                          </button>
                        ))}
                      </div>
                      {gcCustomPaid && (
                        <NumericInput
                          className={`input-field ${errors.gcAmountPaid ? 'border-danger' : ''}`}
                          style={{ marginTop: '0.75rem' }}
                          value={gcPaidInput}
                          onValueChange={text => {
                            setGcPaidInput(text);
                            if (errors.gcAmountPaid) setErrors(prev => ({ ...prev, gcAmountPaid: '' }));
                          }}
                          placeholder="0.00"
                        />
                      )}
                      {errors.gcAmountPaid && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.gcAmountPaid}</span>}
                      <span className="text-xs text-muted" style={{ marginTop: '0.35rem', lineHeight: 1.45 }}>
                        {gcCardValue > 0 && gcAmountPaid > 0 && gcAmountPaid < gcCardValue
                          ? `${formatCurrency(gcCardValue)} card for ${formatCurrency(gcAmountPaid)} · ${((1 - gcAmountPaid / gcCardValue) * 100).toFixed(1)}% off. `
                          : ''}
                        Logged as a transfer from {gcPurchaseSource.name} today, so no separate entry is needed.
                      </span>
                    </div>
                  )}
                  {gcPurchaseSource && cardEarnsCashback(gcPurchaseSource) && (() => {
                    const unit = getDestAccountUnit(gcPurchaseSource).toLowerCase();
                    const rateLabel = (rate: number) => `${rate}%${unit ? ` ${unit}` : ''}`;
                    const earned = gcCashbackLevel && gcAmountPaid > 0 ? cardRewardOn(gcPurchaseSource, gcCashbackLevel, gcAmountPaid) : 0;
                    return (
                      <div className="gc-cashback-mode" style={{ display: 'flex', flexDirection: 'column', marginBottom: '1rem' }}>
                        <CustomPicker
                          label="Cashback Mode"
                          value={gcCashbackLevel || 'none'}
                          options={[
                            { id: 'none', name: 'None' },
                            { id: 'default', name: `Default (${rateLabel(gcPurchaseSource.defaultCashbackRate || 0)})` },
                            ...(gcPurchaseSource.cashbackRates || []).map(r => ({ id: r.id, name: `${r.name} (${rateLabel(r.rate)})` })),
                          ]}
                          onChange={val => setGcCashbackLevel(val === 'none' ? '' : val)}
                          iconGetter={() => '✨'}
                          style={{ marginBottom: '0.35rem' }}
                        />
                        <span className="text-xs text-muted" style={{ lineHeight: 1.45 }}>
                          {gcCashbackLevel
                            ? `${unit ? `${Math.round(earned * 100) / 100} ${unit}` : formatCurrency(earned)} on ${formatCurrency(gcAmountPaid)} paid. Will show in Cashback Vault for verification.`
                            : 'No cashback logged for this purchase.'}
                        </span>
                      </div>
                    );
                  })()}
                </>
              )}

              {newAccount.type === 'gift_card' && (
                <GiftCardFields
                  account={newAccount}
                  setAccount={setNewAccount}
                  // Only on add: when editing, the field is the CURRENT balance, and a voucher's face
                  // value would wipe out what has been spent from it.
                  onValueScanned={(value, previous) => {
                    const current = openingBalanceRef.current;
                    if (editId || (current.trim() && current !== previous)) return false;
                    openingBalanceRef.current = String(value);
                    setOpeningBalanceInput(String(value));
                    if (errors.openingBalance) setErrors(prev => ({ ...prev, openingBalance: '' }));
                    return true;
                  }}
                  onPickExpiry={() => setDatePickerTarget({ type: 'giftExpiry' })}
                  appLocked={!!(data.user?.pinHash || data.user?.pin)}
                  onBusyChange={setGiftScanBusy}
                  onFormMarks={setGiftMarks}
                />
              )}

              {newAccount.type === 'bank_account' && (
                <BankDetailsFields
                  account={newAccount}
                  setAccount={setNewAccount}
                  errors={errors}
                  clearError={key => setErrors(prev => ({ ...prev, [key]: '' }))}
                  profileName={data.user?.name}
                  appLocked={!!(data.user?.pinHash || data.user?.pin)}
                />
              )}

              {newAccount.type === 'credit_card' && (
                <div className="input-group">
                  <label>Card Limit — ₹</label>
                  <NumericInput
                    className={`input-field ${errors.creditLimit ? 'border-danger' : ''}`}
                    placeholder="e.g. 100000"
                    value={newAccount.creditLimit ?? ''}
                    onValueChange={(_text, num) => {
                      const val = num;
                      setNewAccount({ ...newAccount, creditLimit: val });
                      if (errors.creditLimit) setErrors(prev => ({ ...prev, creditLimit: '' }));
                    }}
                  />
                  {errors.creditLimit && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.creditLimit}</span>}
                </div>
              )}

              {/* ── What the card costs to hold ──────────────────────────────────────────────────
                  A MODE, then only the amounts that mode implies. No section heading and no
                  explanatory line: the picker's own options spell out what each shape means, and a
                  form that captions its own controls is a form that does not trust them. */}
              {newAccount.type === 'credit_card' && (
                <>
                  {/* The anchor for the membership year, which is the window a fee waiver is measured
                      over and the year the card summary totals spend and cashback across. Optional —
                      without it that screen falls back to the calendar year and says so. */}
                  <div className="input-group">
                    <label>Card Opened On</label>
                    <button
                      type="button"
                      className="input-field flex align-center justify-between row-with-action"
                      style={{ textAlign: 'left', cursor: 'pointer' }}
                      onClick={() => setDatePickerTarget({ type: 'cardOpened' })}
                    >
                      <span style={{ color: newAccount.cardOpenedOn ? 'var(--text-primary)' : 'var(--text-muted)' }}>
                        {newAccount.cardOpenedOn ? format(parseISO(newAccount.cardOpenedOn), 'd MMM yyyy') : 'Not set'}
                      </span>
                      <CalendarDays size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                    </button>
                    {/* The one card fact the bank and card apps rarely show — but every credit report
                        does, per card, and the common ones are free. Only while it is still unset:
                        once a date is in, the pointer is noise. */}
                    {!newAccount.cardOpenedOn && (
                      <span className="text-xs text-muted" style={{ marginTop: '0.35rem', lineHeight: 1.45 }}>
                        Not sure? Check your credit report: CIBIL or Experian list each card's "Date Opened", free in apps like CRED or OneScore.
                      </span>
                    )}
                  </div>

                  {/* Not wrapped in an .input-group — CustomPicker renders its own, and nesting the
                      two stacks their bottom margins into a visible gap. */}
                  <CustomPicker
                    label="Card Fees"
                    value={feeMode}
                    options={FEE_MODE_OPTIONS}
                    onChange={val => {
                      const next = val as FeeMode;
                      setFeeMode(next);
                      // The draft is trimmed to the new shape as the mode changes rather than at
                      // save time, so the fields on screen and the value behind them never
                      // disagree — switching away from a joining fee visibly drops it.
                      setNewAccount(prev => ({ ...prev, cardFees: buildCardFees(next, prev.cardFees) }));
                      if (errors.annualFee) setErrors(e => ({ ...e, annualFee: '' }));
                      if (errors.joiningFee) setErrors(e => ({ ...e, joiningFee: '' }));
                    }}
                    iconGetter={id => id === 'ltf' ? '🎁' : id === 'annual' ? '🔁' : '🧾'}
                  />

                  {feeMode === 'joining_annual' && (
                    <div className="input-group">
                      <label>Joining Fee — ₹</label>
                      <NumericInput
                        className={`input-field ${errors.joiningFee ? 'border-danger' : ''}`}
                        placeholder="e.g. 500"
                        value={newAccount.cardFees?.joiningFee ?? ''}
                        onValueChange={(_text, num) => {
                          setNewAccount({
                            ...newAccount,
                            cardFees: { ...newAccount.cardFees, joiningFee: num },
                          });
                          if (errors.joiningFee) setErrors(prev => ({ ...prev, joiningFee: '' }));
                        }}
                      />
                      {errors.joiningFee && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.joiningFee}</span>}
                    </div>
                  )}

                  {feeMode !== 'ltf' && (
                    <>
                      <div className="input-group">
                        <label>Annual Fee — ₹</label>
                        <NumericInput
                          className={`input-field ${errors.annualFee ? 'border-danger' : ''}`}
                          placeholder="e.g. 1000"
                          value={newAccount.cardFees?.annualFee ?? ''}
                          onValueChange={(_text, num) => {
                            setNewAccount({
                              ...newAccount,
                              cardFees: { ...newAccount.cardFees, annualFee: num },
                            });
                            if (errors.annualFee) setErrors(prev => ({ ...prev, annualFee: '' }));
                          }}
                        />
                        {errors.annualFee && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.annualFee}</span>}
                      </div>

                      <div className="input-group">
                        <label>Annual Fee Waived On Yearly Spend — ₹</label>
                        <NumericInput
                          className="input-field"
                          placeholder="Blank = never waived"
                          value={newAccount.cardFees?.waiverSpend ?? ''}
                          onValueChange={(_text, num) => {
                            setNewAccount({
                              ...newAccount,
                              cardFees: { ...newAccount.cardFees, waiverSpend: num },
                            });
                            if (errors.waiverSpend) setErrors(prev => ({ ...prev, waiverSpend: '' }));
                          }}
                        />
                        {errors.waiverSpend && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.waiverSpend}</span>}
                      </div>

                      <div className="input-group" style={{ margin: '1.25rem 0' }}>
                        <label className="flex align-center" style={{ cursor: 'pointer', margin: 0, fontWeight: 500, color: 'var(--text-primary)', gap: '10px' }}>
                          <input
                            type="checkbox"
                            style={{ margin: 0, width: '16px', height: '16px' }}
                            checked={newAccount.cardFees?.firstYearFree || false}
                            onChange={e => setNewAccount({
                              ...newAccount,
                              cardFees: { ...newAccount.cardFees, firstYearFree: e.target.checked || undefined },
                            })}
                          />
                          <span style={{ display: 'inline-flex', alignItems: 'center', transform: 'translateY(1px)' }}>First year free?</span>
                        </label>
                      </div>
                    </>
                  )}
                </>
              )}

              {newAccount.type === 'debit_card' && (
                <>
                  <div className="input-group" style={{ margin: '1.25rem 0' }}>
                    <label className="flex align-center" style={{ cursor: 'pointer', margin: 0, fontWeight: 500, color: 'var(--text-primary)', gap: '10px' }}>
                      <input
                        type="checkbox"
                        style={{ margin: 0, width: '16px', height: '16px' }}
                        checked={newAccount.isNcmcEnabled || false}
                        onChange={e => setNewAccount({ ...newAccount, isNcmcEnabled: e.target.checked })}
                      />
                      <span style={{ display: 'inline-flex', alignItems: 'center', transform: 'translateY(1px)' }}>Enable NCMC Travel Wallet?</span>
                    </label>
                  </div>

                  {newAccount.isNcmcEnabled && (
                    <div className="input-group">
                      <label>{editId ? 'Travel Wallet Current Balance' : 'Travel Wallet Opening Balance'}</label>
                      <NumericInput
                        allowNegative={!!editId}
                        className={`input-field ${errors.travelOpeningBalance ? 'border-danger' : ''}`}
                        value={travelOpeningBalanceInput}
                        onValueChange={(text) => {
                          setTravelOpeningBalanceInput(text);
                          if (errors.travelOpeningBalance) setErrors(prev => ({ ...prev, travelOpeningBalance: '' }));
                        }}
                        placeholder="0.00"
                      />
                      {errors.travelOpeningBalance && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.travelOpeningBalance}</span>}
                    </div>
                  )}

                  <div className="input-group" style={{ margin: '1.5rem 0' }}>
                    <label className="flex align-center" style={{ cursor: 'pointer', margin: 0, fontWeight: 500, color: 'var(--text-primary)', gap: '10px' }}>
                      <input
                        type="checkbox"
                        style={{ margin: 0, width: '16px', height: '16px' }}
                        checked={newAccount.isCashbackEnabled || false}
                        onChange={e => {
                          const checked = e.target.checked;
                          setNewAccount({
                            ...newAccount,
                            isCashbackEnabled: checked,
                            defaultCashbackRate: checked ? newAccount.defaultCashbackRate : undefined,
                            cashbackRates: checked ? newAccount.cashbackRates : [],
                            roundOffCashback: checked ? newAccount.roundOffCashback : false
                          });
                        }}
                      />
                      <span style={{ display: 'inline-flex', alignItems: 'center', transform: 'translateY(1px)' }}>Enable Cashback?</span>
                    </label>
                  </div>
                </>
              )}

              {newAccount.type === 'rewards' && (
                <>
                  <div className="input-group">
                    <label>Reward Unit Name (Optional)</label>
                    <input
                      className="input-field"
                      value={newAccount.rewardUnit || ''}
                      onChange={e => setNewAccount({ ...newAccount, rewardUnit: e.target.value })}
                      placeholder="e.g. Jewels, Points, Miles"
                    />
                  </div>
                  {newAccount.rewardUnit && (
                    <div className="input-group">
                      <label>Points to ₹1 Conversion Rate (Optional)</label>
                      <NumericInput
                        className="input-field"
                        value={newAccount.pointsConversionRate || ''}
                        onValueChange={(_text, num) => setNewAccount({ ...newAccount, pointsConversionRate: num || undefined })}
                        placeholder="e.g. 5 (means 5 Jewels = ₹1)"
                      />
                      <p className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>
                        This wallet's balance is counted in {newAccount.rewardUnit?.trim() || 'points'} at this rate, and converted
                        wherever it meets rupees — redemptions, cashback deposits, totals.
                        {(newAccount.pointsConversionRate || 0) > 0 && (parseFloat(openingBalanceInput) || 0) > 0 && (
                          <> {parseFloat(openingBalanceInput)} {newAccount.rewardUnit?.trim() || 'points'} ={' '}
                            {formatCurrency(rewardPointsToRupees(parseFloat(openingBalanceInput) || 0, { ...newAccount, rewardType: 'points' } as Account))}.
                          </>
                        )}
                      </p>
                    </div>
                  )}
                </>
              )}

              {newAccount.type === 'epf' && (
                <>
                  <div className="input-group">
                    <label>Pension (EPS) share of this balance — ₹</label>
                    <NumericInput
                      className={`input-field ${errors.basePensionBalance ? 'border-danger' : ''}`}
                      placeholder="0"
                      value={newAccount.basePensionBalance ?? ''}
                      onValueChange={(_text, num) => {
                        setNewAccount({ ...newAccount, basePensionBalance: num });
                        if (errors.basePensionBalance) setErrors(prev => ({ ...prev, basePensionBalance: '' }));
                      }}
                    />
                    {errors.basePensionBalance
                      ? <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.basePensionBalance}</span>
                      : <span className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>The Pension column of your EPFO passbook, if the balance above includes it. It earns no interest. Leave empty if the balance is only your Employee + Employer share.</span>}
                  </div>

                  {/* Current Employer */}
                  <div className="input-group">
                    <label>Current Employer</label>
                    <input
                      type="text"
                      className={`input-field ${errors.currentEmployer ? 'border-danger' : ''}`}
                      placeholder="e.g. TCS, Infosys, Wipro"
                      value={newAccount.currentEmployer || ''}
                      onChange={e => {
                        setNewAccount({ ...newAccount, currentEmployer: e.target.value });
                        if (errors.currentEmployer) setErrors(prev => ({ ...prev, currentEmployer: '' }));
                      }}
                    />
                    {errors.currentEmployer && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.currentEmployer}</span>}
                  </div>

                  {/* Contribution Basis */}
                  <div style={{ marginBottom: '1rem' }}>
                    <CustomPicker
                      label="Contribution Basis"
                      value={newAccount.epfContributionBasis || 'statutory_ceiling'}
                      options={[
                        { id: 'payslip', name: 'From my payslip', subtext: 'Enter the monthly PF deduction shown on your payslip' },
                        { id: 'statutory_ceiling', name: 'Statutory Wage Ceiling', subtext: '12% capped at ₹25,000 · Effective 17 September 2026' },
                        { id: 'actual_basic', name: 'Actual Basic + DA', subtext: '12% Calculated on Full Actual Basic Salary' }
                      ]}
                      onChange={val => setNewAccount({ ...newAccount, epfContributionBasis: val as EPFContributionBasis })}
                      iconGetter={id => (id === 'payslip' ? '🧾' : id === 'statutory_ceiling' ? '📜' : '💸')}
                    />
                  </div>

                  {(() => {
                    const revision = newAccount.salaryRevisions?.[0];
                    const isPayslipBasis = newAccount.epfContributionBasis === 'payslip';
                    const setRevision = (patch: Partial<EPFSalaryRevision>) => setNewAccount({
                      ...newAccount,
                      salaryRevisions: [{
                        ...revision,
                        id: revision?.id || generateId(),
                        effectiveDate: newAccount.joiningDate || `${getCurrentMonthStr()}-01`,
                        basicSalary: revision?.basicSalary || 0,
                        employeeContributionPct: 12,
                        employerContributionPct: 12,
                        ...patch,
                      }]
                    });
                    const preview = revision ? calculateEPFProjection(newAccount as Account, getCurrentMonthStr()) : undefined;
                    return (
                      <div className="input-group">
                        <label>{isPayslipBasis ? 'Monthly PF deduction (from payslip) — ₹' : 'Monthly Basic Salary (+ DA, if any) — ₹'}</label>
                        <NumericInput
                          className="input-field"
                          placeholder={isPayslipBasis ? 'e.g. 1800' : 'e.g. 25000'}
                          value={(isPayslipBasis ? revision?.employeeContribution : revision?.basicSalary) || ''}
                          onValueChange={(_text, num) => {
                            const value = num ?? 0;
                            setRevision(isPayslipBasis ? { employeeContribution: value } : { basicSalary: value });
                          }}
                        />
                        {preview && preview.employeeContribution > 0 && (
                          <span className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>
                            Each month: you {formatCurrency(preview.employeeContribution)} · employer {formatCurrency(preview.employerEPFContribution)} to EPF + {formatCurrency(preview.employerEPSContribution)} to pension
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </>
              )}

              {(newAccount.type === 'stocks' || newAccount.type === 'mutual_funds') && (
                <>
                  <div className="input-group">
                    <label>Total Invested Value — ₹</label>
                    <NumericInput
                      className={`input-field ${errors.investedValue ? 'border-danger' : ''}`}
                      value={newAccount.investedValue ?? ''}
                      onValueChange={(_text, num) => {
                        setNewAccount({ ...newAccount, investedValue: num });
                        if (errors.investedValue) setErrors(prev => ({ ...prev, investedValue: '' }));
                      }}
                      placeholder="e.g. 15000"
                    />
                    {errors.investedValue
                      ? <span className="text-xs text-danger" style={{ marginTop: '0.25rem', display: 'block' }}>{errors.investedValue}</span>
                      : <span className="text-xs text-muted" style={{ marginTop: '0.25rem', display: 'block' }}>Total amount you have put in — used to calculate P&amp;L</span>
                    }
                  </div>
                  <div className="input-group">
                    <label>{newAccount.type === 'mutual_funds' ? 'Opening Units' : 'Opening Shares'}</label>
                    <NumericInput
                      className={`input-field ${errors.openingUnits ? 'border-danger' : ''}`}
                      value={newAccount.numberOfShares ?? ''}
                      onValueChange={(_text, num) => {
                        setNewAccount({ ...newAccount, numberOfShares: num });
                        if (errors.openingUnits) setErrors(prev => ({ ...prev, openingUnits: '' }));
                      }}
                      placeholder={newAccount.type === 'mutual_funds' ? 'e.g. 484.775' : 'e.g. 100'}
                    />
                    {errors.openingUnits && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.openingUnits}</span>}
                  </div>
                  <div className="input-group">
                    <label>{newAccount.type === 'mutual_funds' ? 'MF Scheme Code — Search by Name' : 'Market Symbol — Search by Name'}</label>
                    <div style={{ position: 'relative', width: '100%' }}>
                      <input
                        type="text"
                        className="input-field"
                        value={symbolInput}
                        style={{ width: '100%', boxSizing: 'border-box' }}
                        onChange={e => {
                          const val = e.target.value;
                          setSymbolInput(val);
                          setNewAccount({ ...newAccount, marketSymbol: val.trim() || undefined });
                          if (symbolTimerRef.current) clearTimeout(symbolTimerRef.current);
                          if (val.trim().length >= 2) {
                            setSymbolSearching(true);
                            setSymbolDropdownOpen(false);
                            symbolTimerRef.current = setTimeout(async () => {
                              const results = newAccount.type === 'mutual_funds'
                                ? await searchMFByName(val.trim())
                                : await searchStockByName(val.trim());
                              setSymbolResults(results);
                              setSymbolSearching(false);
                              if (results.length > 0) setSymbolDropdownOpen(true);
                            }, 420);
                          } else {
                            setSymbolResults([]);
                            setSymbolSearching(false);
                            setSymbolDropdownOpen(false);
                          }
                        }}
                        placeholder={newAccount.type === 'mutual_funds' ? 'Type fund name or scheme code…' : 'Type company name or symbol…'}
                        autoComplete="off"
                      />
                      {symbolSearching && (
                        <span style={{
                          position: 'absolute', right: '0.875rem', top: '50%', transform: 'translateY(-50%)',
                          fontSize: '0.7rem', color: 'rgba(255,255,255,0.4)', pointerEvents: 'none',
                        }}>
                          Searching…
                        </span>
                      )}
                      {symbolDropdownOpen && symbolResults.length > 0 && (
                        <div style={{
                          position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0,
                          background: '#1c1f26', border: '1px solid rgba(255,255,255,0.1)',
                          borderRadius: '0.625rem', zIndex: 200,
                          maxHeight: '13rem', overflowY: 'auto',
                          boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
                        }}>
                          {symbolResults.map((r, idx) => {
                            const isMF = newAccount.type === 'mutual_funds';
                            const label = isMF ? (r as MFSearchResult).schemeName : (r as StockSearchResult).name;
                            const code = isMF ? (r as MFSearchResult).schemeCode : (r as StockSearchResult).symbol;
                            const sub = isMF ? `Code: ${code}` : `${code}${(r as StockSearchResult).exchange ? ' · ' + (r as StockSearchResult).exchange : ''}`;
                            return (
                              <div
                                key={idx}
                                onClick={() => {
                                  setSymbolInput(code);
                                  setNewAccount({ ...newAccount, marketSymbol: code });
                                  setSymbolDropdownOpen(false);
                                  setSymbolResults([]);
                                }}
                                style={{
                                  padding: '0.65rem 1rem',
                                  borderBottom: idx < symbolResults.length - 1 ? '1px solid rgba(255,255,255,0.06)' : 'none',
                                  cursor: 'pointer',
                                }}
                              >
                                <div style={{ fontSize: '0.82rem', color: 'rgba(255,255,255,0.9)', lineHeight: 1.3 }}>{label}</div>
                                <div style={{ fontSize: '0.72rem', color: 'rgba(255,255,255,0.4)', marginTop: '0.15rem', fontFamily: 'monospace' }}>{sub}</div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                    <span className="text-xs text-muted" style={{ marginTop: '0.25rem', display: 'block' }}>
                      {newAccount.type === 'mutual_funds'
                        ? 'Search by fund name — tap a result to auto-fill the scheme code'
                        : 'Search by company name — tap a result to auto-fill the NSE/BSE symbol'}
                    </span>
                  </div>
                  {newAccount.type === 'mutual_funds' && (
                    <div className="input-group">
                      <label>Average NAV — ₹/unit (Optional)</label>
                      <NumericInput
                        className="input-field"
                        value={newAccount.avgNav ?? ''}
                        onValueChange={(_text, num) => setNewAccount({ ...newAccount, avgNav: num })}
                        placeholder="e.g. 32.50"
                      />
                      <span className="text-xs text-muted" style={{ marginTop: '0.25rem', display: 'block' }}>Only a fallback for invested value if you leave it blank — the AVG shown on the card is derived from invested ÷ units</span>
                    </div>
                  )}
                </>
              )}

              {newAccount.type === 'commodity' && (
                <>
                  <CustomPicker
                    label="Metal"
                    value={newAccount.commodityMetal || ''}
                    options={[
                      { id: 'gold', name: 'Gold', subtext: 'Digital Gold · ₹/g' },
                      { id: 'silver', name: 'Silver', subtext: 'Digital Silver · ₹/g' },
                    ]}
                    onChange={val => {
                      const ticker = val === 'gold' ? 'GC=F' : 'SI=F';
                      setNewAccount({ ...newAccount, commodityMetal: val as 'gold' | 'silver', marketSymbol: ticker });
                    }}
                    error={errors.commodityMetal}
                    iconGetter={id => id === 'gold' ? '🥇' : '🥈'}
                  />
                  <div className="input-group">
                    <label>Total Invested Value — ₹</label>
                    <NumericInput
                      className={`input-field ${errors.investedValue ? 'border-danger' : ''}`}
                      value={newAccount.investedValue ?? ''}
                      onValueChange={(_text, num) => {
                        setNewAccount({ ...newAccount, investedValue: num });
                        if (errors.investedValue) setErrors(prev => ({ ...prev, investedValue: '' }));
                      }}
                      placeholder="e.g. 50000"
                    />
                    {errors.investedValue
                      ? <span className="text-xs text-danger" style={{ marginTop: '0.25rem', display: 'block' }}>{errors.investedValue}</span>
                      : <span className="text-xs text-muted" style={{ marginTop: '0.25rem', display: 'block' }}>Total amount you have put in — used to calculate P&amp;L</span>
                    }
                  </div>
                  <div className="input-group">
                    <label>Opening Weight — grams</label>
                    <NumericInput
                      className={`input-field ${errors.openingUnits ? 'border-danger' : ''}`}
                      value={newAccount.numberOfShares ?? ''}
                      onValueChange={(_text, num) => {
                        setNewAccount({ ...newAccount, numberOfShares: num });
                        if (errors.openingUnits) setErrors(prev => ({ ...prev, openingUnits: '' }));
                      }}
                      placeholder="e.g. 10.5"
                    />
                    {errors.openingUnits && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.openingUnits}</span>}
                  </div>
                  <div className="input-group">
                    <label>Manual Price Override — ₹/gram (optional)</label>
                    <NumericInput
                      className="input-field"
                      value={newAccount.manualPricePerGram ?? ''}
                      onValueChange={(_text, num) => setNewAccount({ ...newAccount, manualPricePerGram: num })}
                      placeholder="Leave blank to use the AI estimate"
                    />
                    <span className="text-xs text-muted" style={{ marginTop: '0.25rem', display: 'block' }}>
                      Set this to the exact ₹/g from your vendor for precise valuation. Blank = use the auto AI estimate.
                    </span>
                  </div>
                  <p className="text-xs text-muted" style={{ marginTop: '-0.5rem', marginBottom: '0.5rem' }}>
                    Live price is an approximate AI estimate of your vendor's per-gram buy price (incl. GST). For exactness, set the manual override above.
                  </p>
                </>
              )}

              {newAccount.type === 'credit_card' && (
                <>
                  <div className="input-group">
                    <label>Statement Generation Day (1-31)</label>
                    <NumericInput
                      integer maxDigits={2}
                      className={`input-field ${errors.statementDay ? 'border-danger' : ''}`}
                      value={newAccount.statementDay || ''}
                      onValueChange={(_text, num) => {
                        setNewAccount({ ...newAccount, statementDay: num });
                        if (errors.statementDay) setErrors(prev => ({ ...prev, statementDay: '' }));
                      }}
                      placeholder="e.g. 5"
                    />
                    {errors.statementDay && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.statementDay}</span>}
                  </div>
                  <div className="input-group">
                    <label>Payment Due Day (1-31)</label>
                    <NumericInput
                      integer maxDigits={2}
                      className={`input-field ${errors.dueDay ? 'border-danger' : ''}`}
                      value={newAccount.dueDay || ''}
                      onValueChange={(_text, num) => {
                        setNewAccount({ ...newAccount, dueDay: num });
                        if (errors.dueDay) setErrors(prev => ({ ...prev, dueDay: '' }));
                      }}
                      placeholder="e.g. 25"
                    />
                    {errors.dueDay && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.dueDay}</span>}
                  </div>
                  {(() => {
                    /* WHERE THE CARD STANDS TODAY — asked only when adding it; see CardStartService for
                       where each answer lands. Placed after the two days because the questions are
                       ABOUT them: "the last bill" is the one cut on the statement day, and naming its
                       date is what stops "billed" and "unbilled" being two words for the same thing. */
                    const day = newAccount.statementDay && newAccount.statementDay >= 1 && newAccount.statementDay <= 31 ? newAccount.statementDay : undefined;
                    const cutLabel = day ? format(lastBillOf(day).cutOn, 'd MMM') : undefined;
                    const billedN = parseFloat(startBilledInput) || 0;
                    const unbilledN = parseFloat(startUnbilledInput) || 0;
                    const spentN = parseFloat(spentThisYearInput) || 0;
                    const year = getCardYear({ ...newAccount, cardOpenedOn: newAccount.cardOpenedOn } as Account);
                    const sinceLabel = format(parseISO(year.start), 'd MMM yyyy');
                    const owedSoFar = billedN + unbilledN;
                    const editedCard = editId ? data.accounts.find(a => a.id === editId) : undefined;
                    const before = editedCard?.spendBeforeTracking;
                    const addedOn = editedCard?.trackedFrom ? format(parseISO(editedCard.trackedFrom), 'd MMM') : undefined;
                    return (
                      <>
                        {!editId && (
                          <>
                            <div className="input-group">
                              <label>{cutLabel ? `Last bill (cut ${cutLabel}) — still due` : 'Last bill — still due'}</label>
                              <NumericInput
                                className={`input-field ${errors.startBilled ? 'border-danger' : ''}`}
                                value={startBilledInput}
                                onValueChange={(text) => {
                                  setStartBilledInput(text);
                                  if (errors.startBilled) setErrors(prev => ({ ...prev, startBilled: '' }));
                                }}
                                placeholder="0 if already paid"
                              />
                              {errors.startBilled && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.startBilled}</span>}
                            </div>
                            <div className="input-group">
                              <label>{cutLabel ? `Unbilled spends since ${cutLabel}` : 'Unbilled spends since the last bill'}</label>
                              <NumericInput
                                className={`input-field ${errors.startUnbilled ? 'border-danger' : ''}`}
                                value={startUnbilledInput}
                                onValueChange={(text) => {
                                  setStartUnbilledInput(text);
                                  if (errors.startUnbilled) setErrors(prev => ({ ...prev, startUnbilled: '' }));
                                }}
                                placeholder="0 if none"
                              />
                              {errors.startUnbilled && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.startUnbilled}</span>}
                            </div>
                          </>
                        )}
                        {showSpentThisYear && (
                          <div className="input-group">
                            <label>
                              {editId && before
                                ? `Spent before tracking (added ${format(parseISO(before.asOf), 'd MMM')})`
                                : editId && addedOn
                                  ? `Spent before tracking (before ${addedOn})`
                                  : `Total spent since ${sinceLabel}`}
                            </label>
                            <NumericInput
                              className={`input-field ${errors.spentThisYear ? 'border-danger' : ''}`}
                              value={spentThisYearInput}
                              onValueChange={(text) => {
                                setSpentThisYearInput(text);
                                if (errors.spentThisYear) setErrors(prev => ({ ...prev, spentThisYear: '' }));
                              }}
                              placeholder={editId && !before ? 'Blank = count only what is logged' : 'e.g. 50000'}
                            />
                            {errors.spentThisYear && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.spentThisYear}</span>}
                            {/* "Spent" vs "billed" is the easy mistake here: the bill and the unbilled
                                spends above ARE spending, and leaving them out would short the waiver
                                by exactly their sum. So the line under the box does the arithmetic out
                                loud with the user's own figures, and says plainly when the total is
                                smaller than the two parts it has to contain. A warning, not a block: a
                                bill straddling the card's renewal can hold spends from the year before. */}
                            <span
                              className="text-xs"
                              style={{
                                marginTop: '0.35rem', lineHeight: 1.45,
                                color: !editId && spentN > 0 && spentN + 0.005 < owedSoFar ? 'var(--accent)' : 'var(--text-muted)',
                              }}
                            >
                              {editId
                                ? (before
                                  ? `Everything spent this card year up to ${format(parseISO(before.asOf), 'd MMM')}. Spends logged after that are added to it for the fee waiver.`
                                  : addedOn
                                    ? `Everything spent since ${sinceLabel} before the card was added on ${addedOn}, its bill and unbilled spends included. Spends logged from ${addedOn} are added to it for the fee waiver.`
                                    : 'Total spent this card year before you started logging it, for the fee waiver. Counted from today.')
                                : !spentThisYearInput.trim()
                                  ? `Everything spent on the card since ${sinceLabel}${year.isAnniversary ? '' : ' (calendar year — set Card Opened On to use the card\'s own year)'} — including the bill and unbilled above. Counts toward the fee waiver.`
                                  : spentN + 0.005 < owedSoFar
                                    ? `Less than the bill + unbilled above (${formatCurrency(owedSoFar)}). Enter the TOTAL spent, including them.`
                                    : owedSoFar > 0
                                      ? `Includes ${[billedN > 0 && `the ${formatCurrency(billedN)} bill`, unbilledN > 0 && `${formatCurrency(unbilledN)} unbilled`].filter(Boolean).join(' and ')} above${spentN - owedSoFar >= 0.005 ? `, plus ${formatCurrency(spentN - owedSoFar)} of earlier spends` : ''}.`
                                      : 'Spends you log from now on are added to this.'}
                            </span>
                          </div>
                        )}
                      </>
                    );
                  })()}
                  <div style={{ marginTop: '0.5rem' }}>
                    <CustomPicker
                      label="Statement Bill Rounding"
                      value={newAccount.statementRounding || 'none'}
                      options={[
                        { id: 'none', name: 'No Rounding', subtext: 'Keep Exact Decimals (e.g. 1538.92)' },
                        { id: 'floor', name: 'Round Down (Floor)', subtext: 'Drop Decimals (e.g. 1538.00)' },
                        { id: 'round', name: 'Nearest Integer', subtext: 'Round to Closest (e.g. 1539.00)' },
                        { id: 'ceil', name: 'Round Up (Ceil)', subtext: 'Always Round Up (e.g. 1539.00)' }
                      ]}
                      onChange={val => setNewAccount({ ...newAccount, statementRounding: val as RoundingRule })}
                      iconGetter={id => {
                        if (id === 'none') return '🔢';
                        if (id === 'floor') return '⬇️';
                        if (id === 'round') return '🎯';
                        return '⬆️';
                      }}
                    />
                  </div>
                  <div className="input-group" style={{ margin: '1.5rem 0' }}>
                    <label className="flex align-center" style={{ cursor: 'pointer', margin: 0, fontWeight: 500, color: 'var(--text-primary)', gap: '10px' }}>
                      <input
                        type="checkbox"
                        style={{ margin: 0, width: '16px', height: '16px' }}
                        checked={newAccount.isCashbackEnabled || false}
                        onChange={e => {
                          const checked = e.target.checked;
                          setNewAccount({
                            ...newAccount,
                            isCashbackEnabled: checked,
                            defaultCashbackRate: checked ? newAccount.defaultCashbackRate : undefined,
                            cashbackRates: checked ? newAccount.cashbackRates : [],
                            roundOffCashback: checked ? newAccount.roundOffCashback : false
                          });
                        }}
                      />
                      <span style={{ display: 'inline-flex', alignItems: 'center', transform: 'translateY(1px)' }}>Enable Cashback / Rewards?</span>
                    </label>
                  </div>
                </>
              )}

              {((newAccount.type === 'credit_card' && newAccount.isCashbackEnabled) || (newAccount.type === 'debit_card' && newAccount.isCashbackEnabled)) && (
                <>
                  <div style={{ marginTop: '0.5rem', marginBottom: '0.5rem' }}>
                    <CustomPicker
                      label="Reward Type"
                      value={newAccount.rewardType || 'rupee'}
                      options={[
                        { id: 'rupee', name: 'Rupee (Statement Credit)', subtext: 'Cashback in Form of Rupees Credited Directly to Card' },
                        { id: 'points', name: 'Custom Reward Points', subtext: 'Cashback in Custom Reward Unit Tracked Internally' }
                      ]}
                      onChange={val => setNewAccount({
                        ...newAccount,
                        rewardType: val as 'rupee' | 'points',
                        rewardUnit: val === 'rupee' ? undefined : newAccount.rewardUnit,
                        pointsConversionRate: val === 'rupee' ? undefined : newAccount.pointsConversionRate
                      })}
                      iconGetter={id => id === 'rupee' ? '💵' : '🎁'}
                    />
                  </div>

                  {(newAccount.rewardType || 'rupee') === 'rupee' && newAccount.type === 'credit_card' && (
                    <div style={{ marginTop: '0.5rem', marginBottom: '0.5rem' }}>
                      <CustomPicker
                        label="Apply Statement Credits To"
                        value={newAccount.cashbackCreditCycle || 'next_cycle'}
                        options={[
                          { id: 'next_cycle', name: 'Next Cycle', subtext: 'Reduces the Upcoming Statement (Default)' },
                          { id: 'same_cycle', name: 'Same Cycle', subtext: 'Reduces the Current Statement' }
                        ]}
                        onChange={val => setNewAccount({ ...newAccount, cashbackCreditCycle: val as 'same_cycle' | 'next_cycle' })}
                        iconGetter={id => id === 'next_cycle' ? '➡️' : '🔄'}
                      />
                    </div>
                  )}

                  {newAccount.rewardType === 'points' && (
                    <>
                      <div className="input-group">
                        <label>Reward Unit Name</label>
                        <input
                          className={`input-field ${errors.rewardUnit ? 'border-danger' : ''}`}
                          value={newAccount.rewardUnit || ''}
                          onChange={e => {
                            setNewAccount({ ...newAccount, rewardUnit: e.target.value });
                            if (errors.rewardUnit) setErrors(prev => ({ ...prev, rewardUnit: '' }));
                          }}
                          placeholder="e.g. Jewels, Points, Miles"
                        />
                        {errors.rewardUnit && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.rewardUnit}</span>}
                      </div>
                      <div className="input-group">
                        <label>Points to ₹1 Conversion Rate (Optional)</label>
                        <NumericInput
                          className="input-field"
                          value={newAccount.pointsConversionRate || ''}
                          onValueChange={(_text, num) => setNewAccount({ ...newAccount, pointsConversionRate: num || undefined })}
                          placeholder="e.g. 5 (means 5 Jewels = ₹1)"
                        />
                        <p className="text-xs text-muted" style={{ marginTop: '0.25rem' }}>
                          Used to automatically convert cashback rupees to points.
                        </p>
                      </div>
                      <div className="input-group">
                        <label>{editId ? 'Reward Points Current Balance' : 'Reward Points Opening Balance'}</label>
                        <NumericInput
                          allowNegative={!!editId}
                          className={`input-field ${errors.rewardOpeningBalance ? 'border-danger' : ''}`}
                          value={rewardOpeningBalanceInput}
                          onValueChange={(text) => {
                            setRewardOpeningBalanceInput(text);
                            if (errors.rewardOpeningBalance) setErrors(prev => ({ ...prev, rewardOpeningBalance: '' }));
                          }}
                          placeholder="0"
                        />
                        {errors.rewardOpeningBalance && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.rewardOpeningBalance}</span>}
                      </div>
                    </>
                  )}



                  <div className="input-group">
                    <label>
                      Default Cashback Rate (%{(() => {
                        const unit = getDestAccountUnit(newAccount);
                        return unit ? ` in ${unit.toLowerCase()}` : '';
                      })()})
                    </label>
                    <NumericInput
                      className={`input-field ${errors.defaultCashbackRate ? 'border-danger' : ''}`}
                      value={newAccount.defaultCashbackRate || ''}
                      onValueChange={(_text, num) => {
                        setNewAccount({ ...newAccount, defaultCashbackRate: num });
                        if (errors.defaultCashbackRate) setErrors(prev => ({ ...prev, defaultCashbackRate: '' }));
                      }}
                      placeholder="e.g. 1.5"
                    />
                    {errors.defaultCashbackRate && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.defaultCashbackRate}</span>}
                  </div>
                  <div className="input-group" style={{ margin: '1.25rem 0' }}>
                    <label className="flex align-center" style={{ cursor: 'pointer', margin: 0, fontWeight: 500, color: 'var(--text-primary)', gap: '10px' }}>
                      <input
                        type="checkbox"
                        style={{ margin: 0, width: '16px', height: '16px' }}
                        checked={newAccount.roundOffCashback || false}
                        onChange={e => setNewAccount({ ...newAccount, roundOffCashback: e.target.checked })}
                      />
                      <span style={{ display: 'inline-flex', alignItems: 'center', transform: 'translateY(1px)' }}>Round off cashback?</span>
                    </label>
                  </div>

                  <div className="flex-col gap-3" style={{ marginTop: '1.25rem' }}>
                    <label className="text-sm" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>Custom Cashback Levels (Optional)</label>

                    {newAccount.cashbackRates && newAccount.cashbackRates.length > 0 && (
                      <div className="flex-col gap-2" style={{ marginBottom: '0.5rem' }}>
                        {newAccount.cashbackRates.map((cr, idx) => (
                          <div key={cr.id} className="flex-col gap-2" style={{ padding: '0.75rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
                            <div className="flex justify-between row-with-action align-center">
                              <span className="text-sm" style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{cr.name} <span className="text-muted">({cr.rate}%)</span></span>
                              <div className="flex gap-3">
                                <button
                                  className="btn btn-secondary"
                                  style={{
                                    width: '30px',
                                    height: '30px',
                                    padding: 0,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: 'var(--text-muted)',
                                    minHeight: 'auto',
                                    boxShadow: '2px 2px 0 #000'
                                  }}
                                  onClick={() => {
                                    setEditingCashbackRateId(cr.id);
                                    setNewCbName(cr.name);
                                    setNewCbRate(cr.rate.toString());
                                    setNewCbRoundOff(cr.roundOffCashback || false);
                                  }}
                                  title="Edit"
                                >
                                  <Pencil size={14} />
                                </button>
                                <button
                                  className="btn btn-secondary"
                                  style={{
                                    width: '30px',
                                    height: '30px',
                                    padding: 0,
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: 'var(--danger)',
                                    minHeight: 'auto',
                                    boxShadow: '2px 2px 0 #000'
                                  }}
                                  onClick={() => removeCashbackRate(cr.id)}
                                  title="Remove"
                                >
                                  <Trash2 size={14} />
                                </button>
                              </div>
                            </div>
                            <label className="flex align-center text-sm text-secondary" style={{ cursor: 'pointer', fontWeight: 500, gap: '10px' }}>
                              <input
                                type="checkbox"
                                style={{ margin: 0, width: '16px', height: '16px' }}
                                checked={cr.roundOffCashback || false}
                                onChange={e => {
                                  if (!newAccount.cashbackRates) return;
                                  const updated = [...newAccount.cashbackRates];
                                  updated[idx] = { ...updated[idx], roundOffCashback: e.target.checked };
                                  setNewAccount({ ...newAccount, cashbackRates: updated });
                                }}
                              />
                              <span style={{ display: 'inline-flex', alignItems: 'center', transform: 'translateY(1px)' }}>Round off cashback?</span>
                            </label>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="flex-col gap-2">
                      <div className="flex gap-2" style={{ alignItems: 'stretch' }}>
                        <input className="input-field" style={{ flex: 1, minWidth: '100px' }} placeholder="Label (e.g. UPI)" value={newCbName} onChange={e => setNewCbName(e.target.value)} />
                        <NumericInput
                          className="input-field"
                          style={{ width: '70px', flexShrink: 0, textAlign: 'center' }}
                          placeholder={(() => {
                            const unit = getDestAccountUnit(newAccount);
                            return unit ? `% ${unit.slice(0, 3).toLowerCase()}` : "%";
                          })()}
                          value={newCbRate}
                          onValueChange={(text) => { setNewCbRate(text); if (errors.cbRate) setErrors(prev => ({ ...prev, cbRate: '' })); }}
                        />
                        {editingCashbackRateId ? (
                          <div className="flex gap-2">
                            <button className="btn btn-secondary" style={{ padding: '0.75rem', minWidth: '54px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--success)', boxShadow: 'none' }} onClick={addCashbackRate} aria-label="Save Cashback Rate"><Check size={18} /></button>
                            <button className="btn btn-secondary" style={{ padding: '0.75rem', minWidth: '54px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--danger)', boxShadow: 'none' }} onClick={() => { setEditingCashbackRateId(null); setNewCbName(''); setNewCbRate(''); setNewCbRoundOff(false); }} aria-label="Cancel Edit"><X size={18} /></button>
                          </div>
                        ) : (
                          <button className="btn btn-secondary" style={{ padding: '0.75rem', minWidth: '54px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: 'none' }} onClick={addCashbackRate} aria-label="Add Cashback Rate"><Plus size={18} /></button>
                        )}
                      </div>
                      {errors.cbRate && <span className="text-xs text-danger">{errors.cbRate}</span>}
                    </div>
                  </div>
                </>
              )}
              {(newAccount.type === 'credit_card' || newAccount.type === 'debit_card') && (
                <>
                  {/* ── Card Details (Optional) ───────────────────────────── */}
                  <div
                    ref={cardDetailsRef}
                    className="flex-col gap-3"
                    style={{ marginTop: '1.5rem', padding: '1rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '12px' }}
                  >
                    <div className="flex justify-between row-with-action align-center" style={{ flexWrap: 'nowrap', gap: '0.75rem' }}>
                      <span className="text-sm font-bold" style={{ color: 'var(--text-primary)', minWidth: 0 }}>💳 Card Details{!newAccount.cardDetails && <span className="text-muted" style={{ fontWeight: 400 }}> (Optional)</span>}</span>
                      {newAccount.cardDetails ? (
                        <div className="flex gap-3" style={{ flexShrink: 0 }}>
                          {cameraScanSupported && isEditingCardDetails && cameraScanButton}
                          {nfcSupported && isEditingCardDetails && nfcTapButton}
                          {isEditingCardDetails ? (
                            <button
                              className="btn btn-secondary"
                              // Dimmed and off until a field holds a value: with nothing typed there
                              // is nothing to save, and a live ✓ beside × offered two buttons that did
                              // the same thing. Disabled rather than hidden, so × doesn't jump into its
                              // place under the thumb as soon as the first character goes in. "A
                              // value" is what's stored: a bank only once picked from the list, an
                              // expiry only once it's a whole MM/YY.
                              disabled={!cardDetailsFilled}
                              style={{
                                width: '30px',
                                height: '30px',
                                padding: 0,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'var(--success)',
                                minHeight: 'auto',
                                boxShadow: '2px 2px 0 #000',
                                opacity: cardDetailsFilled ? 1 : 0.35,
                                cursor: cardDetailsFilled ? 'pointer' : 'default'
                              }}
                              onClick={() => {
                                if (!cardDetailsFilled) return;
                                setIsEditingCardDetails(false);
                                setCardDetailsDraftIsNew(false);
                              }}
                              title="Save Details"
                            >
                              <Check size={14} />
                            </button>
                          ) : (
                            <button
                              className="btn btn-secondary"
                              style={{
                                width: '30px',
                                height: '30px',
                                padding: 0,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: 'var(--text-muted)',
                                minHeight: 'auto',
                                boxShadow: '2px 2px 0 #000'
                              }}
                              onClick={() => {
                                setIsEditingCardDetails(true);
                                if (newAccount.cardDetails?.expiryMonth && newAccount.cardDetails?.expiryYear) {
                                  setExpiryInput(`${newAccount.cardDetails.expiryMonth.toString().padStart(2, '0')}/${newAccount.cardDetails.expiryYear.toString().padStart(2, '0')}`);
                                } else {
                                  setExpiryInput('');
                                }
                                // Effective, not explicit — see the note at the other seed site.
                                setIssuerQuery(issuerSeedLabel);
                                setIssuerDropdownOpen(false);
                              }}
                              title="Edit Details"
                            >
                              <Pencil size={14} />
                            </button>
                          )}
                          <button
                            className="btn btn-secondary"
                            style={{
                              width: '30px',
                              height: '30px',
                              padding: 0,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: cardDetailsDraftIsNew ? 'var(--text-muted)' : 'var(--danger)',
                              minHeight: 'auto',
                              boxShadow: '2px 2px 0 #000'
                            }}
                            onClick={() => {
                              setNewAccount({ ...newAccount, cardDetails: undefined });
                              setIsEditingCardDetails(false);
                              setCardDetailsDraftIsNew(false);
                            }}
                            title={cardDetailsDraftIsNew ? 'Cancel' : 'Remove Details'}
                            aria-label={cardDetailsDraftIsNew ? 'Cancel' : 'Remove Details'}
                          >
                            {cardDetailsDraftIsNew ? <X size={14} /> : <Trash2 size={14} />}
                          </button>
                        </div>
                      ) : (
                        <div className="flex gap-3" style={{ flexShrink: 0 }}>
                          {cameraScanSupported && cameraScanButton}
                          {nfcSupported && nfcTapButton}
                          <button
                            className="btn btn-secondary"
                            style={{
                              width: '30px',
                              height: '30px',
                              padding: 0,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              color: 'var(--text-muted)',
                              minHeight: 'auto',
                              boxShadow: '2px 2px 0 #000'
                            }}
                            onClick={() => {
                              setNewAccount({ ...newAccount, cardDetails: {} });
                              setIsEditingCardDetails(true);
                              setCardDetailsDraftIsNew(true);
                              setExpiryInput('');
                              setIssuerQuery(issuerSeedLabel);
                              setIssuerDropdownOpen(false);
                              setTimeout(() => {
                                cardDetailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                              }, 100);
                            }}
                            title="Add Details"
                          >
                            <Plus size={14} />
                          </button>
                        </div>
                      )}
                    </div>

                    {(nfcState || nfcError) && (
                      <div className="flex-col gap-2" style={{ padding: '0.85rem', border: '1px dashed var(--border-color)', borderRadius: '8px', background: 'var(--bg-card)' }}>
                        {nfcState === 'off' ? (
                          <span className="text-sm" style={{ color: 'var(--text-primary)' }}>NFC is turned off. Turn it on in your phone's settings, then tap the card button again.</span>
                        ) : nfcState === 'scanning' ? (
                          <>
                            <span className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>{'📶\u2002Hold your card flat against the back of your phone'}</span>
                            <span className="text-xs text-muted">Fills in the number, expiry and network. Read on this phone; nothing is sent anywhere.</span>
                          </>
                        ) : null}
                        {nfcError && <span className="text-xs text-danger">{nfcError}</span>}
                        <button className="btn btn-secondary" style={{ alignSelf: 'flex-start', minHeight: 'auto', padding: '0.35rem 0.85rem' }} onClick={stopNfcScan}>
                          {nfcState === 'scanning' ? 'Cancel' : 'Dismiss'}
                        </button>
                      </div>
                    )}

                    {newAccount.cardDetails && (
                      <div className="flex-col gap-3">
                        <p className="text-xs text-muted" style={{ margin: 0 }}>
                          {data.user?.pinHash || data.user?.pin
                            ? 'Stored encrypted on your device, protected by your app PIN.'
                            : 'Stored encrypted on your device. Anyone who can open this app can see them — set an app PIN in Settings to lock it.'}
                        </p>
                        <p className="text-xs" style={{ margin: 0, color: 'var(--warning, #f59e0b)' }}>
                          The CVV stays on this device only. It is left out of backups and shared files, so after moving to another phone or restoring a backup, type it in again.
                        </p>

                        <div className="flex-col gap-1">
                          <label className="text-xs text-muted font-bold">CARDHOLDER NAME</label>
                          {isEditingCardDetails ? (
                            <input
                              className="input-field"
                              placeholder="e.g. TRIBHUVAN K"
                              value={newAccount.cardDetails.cardholderName || ''}
                              // A name, as embossed: letters, spaces and the punctuation names carry
                              // (K. S., D'Souza, Anne-Marie). Digits and symbols are dropped as typed
                              // rather than refused at save — nothing on a card's name line is a number.
                              onChange={e => setNewAccount({ ...newAccount, cardDetails: { ...newAccount.cardDetails, cardholderName: e.target.value.replace(/[^\p{L}\s.'-]/gu, '').toUpperCase() } as CardDetails })}
                              enterKeyHint="next"
                              onKeyDown={focusOnEnter(cardNumberInputRef)}
                              style={{ textTransform: 'uppercase', height: '48px', fontWeight: 'normal' }}
                            />
                          ) : (
                            <div style={{ padding: '0.85rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '4px', textTransform: 'uppercase', fontFamily: "'Overpass Mono', monospace", fontSize: '1rem', lineHeight: '1.5', color: 'var(--text-primary)', boxShadow: 'inset 3px 3px 0 rgba(0, 0, 0, 0.4)', height: '48px', display: 'flex', alignItems: 'center' }}>
                              {newAccount.cardDetails.cardholderName || 'N/A'}
                            </div>
                          )}
                        </div>

                        <div className="flex-col gap-1">
                          <label className="text-xs text-muted font-bold">CARD NUMBER</label>
                          {isEditingCardDetails ? (
                            <>
                              <input
                                ref={cardNumberInputRef}
                                className={`input-field ${errors.cardNumber ? 'border-danger' : ''}`}
                                placeholder="1234 5678 9012 3456"
                                inputMode="numeric"
                                enterKeyHint="next"
                                onKeyDown={focusOnEnter(expiryInputRef)}
                                maxLength={19}
                                value={newAccount.cardDetails.cardNumber
                                  ? newAccount.cardDetails.cardNumber.replace(/\D/g, '').replace(/(\d{4})/g, '$1 ').trim()
                                  : ''}
                                onChange={e => {
                                  const digits = e.target.value.replace(/\D/g, '').slice(0, 16);
                                  const prevLen = (newAccount.cardDetails?.cardNumber || '').replace(/\D/g, '').length;
                                  setNewAccount({ ...newAccount, cardDetails: { ...newAccount.cardDetails, cardNumber: digits } as CardDetails });
                                  if (errors.cardNumber) setErrors(prev => ({ ...prev, cardNumber: '' }));
                                  // Amex numbers (34/37) are 15 digits; only move on as the last digit goes in,
                                  // not when the user deletes back to a full number to fix one.
                                  const network = newAccount.cardDetails?.network;
                                  const fullLen = network === 'amex' || (!network && /^3[47]/.test(digits)) ? 15 : 16;
                                  if (digits.length === fullLen && prevLen < fullLen) expiryInputRef.current?.focus();
                                }}
                                style={{ fontFamily: "'Overpass Mono', monospace", letterSpacing: '3px', height: '48px', fontWeight: 'normal' }}
                              />
                              {errors.cardNumber && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.cardNumber}</span>}
                            </>
                          ) : (
                            <div style={{ padding: '0.85rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '4px', fontFamily: "'Overpass Mono', monospace", letterSpacing: '3px', fontSize: '1rem', lineHeight: '1.5', color: 'var(--text-primary)', boxShadow: 'inset 3px 3px 0 rgba(0, 0, 0, 0.4)', height: '48px', display: 'flex', alignItems: 'center' }}>
                              {newAccount.cardDetails.cardNumber
                                ? newAccount.cardDetails.cardNumber.replace(/\D/g, '').replace(/(\d{4})/g, '$1 ').trim()
                                : '•••• •••• •••• ••••'}
                            </div>
                          )}
                        </div>

                        <div className="flex-col gap-1">
                          <div className="flex gap-2">
                            <div className="flex-col gap-1" style={{ flex: '1 1 0', minWidth: 0 }}>
                              <label className="text-xs text-muted font-bold">EXPIRY</label>
                              {isEditingCardDetails ? (
                                <input
                                  ref={expiryInputRef}
                                  className={`input-field ${errors.expiry ? 'border-danger' : ''}`}
                                  placeholder="MM/YY"
                                  inputMode="numeric"
                                  enterKeyHint="next"
                                  onKeyDown={focusOnEnter(cvvInputRef)}
                                  maxLength={5}
                                  value={expiryInput}
                                  onChange={e => {
                                    if (errors.expiry) setErrors(prev => ({ ...prev, expiry: '' }));
                                    const val = e.target.value;
                                    const digits = val.replace(/\D/g, '');
                                    let formatted = digits.slice(0, 4);
                                    if (formatted.length > 2) {
                                      formatted = formatted.slice(0, 2) + '/' + formatted.slice(2);
                                    }
                                    setExpiryInput(formatted);
                                    const mm = digits.length >= 2 ? parseInt(digits.slice(0, 2)) || undefined : undefined;
                                    const yy = digits.length >= 4 ? parseInt(digits.slice(2, 4)) || undefined : undefined;
                                    setNewAccount(prev => ({ ...prev, cardDetails: { ...prev.cardDetails, expiryMonth: mm, expiryYear: yy } as CardDetails }));
                                    // Stay put on a bad month so the error shows where it can be fixed.
                                    if (digits.length === 4 && expiryInput.replace(/\D/g, '').length < 4 && mm !== undefined && mm <= 12) {
                                      cvvInputRef.current?.focus();
                                    }
                                  }}
                                  style={{ fontFamily: "'Overpass Mono', monospace", letterSpacing: '2px', height: '48px', fontWeight: 'normal' }}
                                />
                              ) : (
                                <div style={{ padding: '0.85rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '4px', fontFamily: "'Overpass Mono', monospace", letterSpacing: '2px', fontSize: '1rem', lineHeight: '1.5', color: 'var(--text-primary)', boxShadow: 'inset 3px 3px 0 rgba(0, 0, 0, 0.4)', height: '48px', display: 'flex', alignItems: 'center' }}>
                                  {newAccount.cardDetails.expiryMonth && newAccount.cardDetails.expiryYear
                                    ? `${newAccount.cardDetails.expiryMonth.toString().padStart(2, '0')}/${newAccount.cardDetails.expiryYear.toString().padStart(2, '0')}`
                                    : 'MM/YY'}
                                </div>
                              )}
                            </div>
                            <div className="flex-col gap-1" style={{ flex: '1 1 0', minWidth: 0, position: 'relative' }}>
                              <label className="text-xs text-muted font-bold">CVV</label>
                              {isEditingCardDetails ? (
                                <div style={{ position: 'relative' }}>
                                  <input
                                    ref={cvvInputRef}
                                    className={`input-field ${errors.cvv ? 'border-danger' : ''}`}
                                    placeholder="•••"
                                    type={showCvv ? 'text' : 'password'}
                                    inputMode="numeric"
                                    maxLength={4}
                                    value={newAccount.cardDetails.cvv || ''}
                                    onChange={e => {
                                      setNewAccount({ ...newAccount, cardDetails: { ...newAccount.cardDetails, cvv: e.target.value.replace(/\D/g, '') } as CardDetails });
                                      if (errors.cvv) setErrors(prev => ({ ...prev, cvv: '' }));
                                    }}
                                    style={{ fontFamily: "'Overpass Mono', monospace", letterSpacing: '4px', width: '100%', paddingRight: '2.5rem', height: '48px', fontWeight: 'normal' }}
                                  />
                                  <button
                                    onClick={() => setShowCvv(v => !v)}
                                    style={{ position: 'absolute', right: '0.6rem', top: '50%', transform: 'translateY(-50%)', opacity: 0.5, fontSize: '0.75rem', cursor: 'pointer' }}
                                    title={showCvv ? 'Hide CVV' : 'Show CVV'}
                                  >
                                    {showCvv ? '🙈' : '👁️'}
                                  </button>
                                </div>
                              ) : (
                                <div style={{ position: 'relative' }}>
                                  <div style={{ padding: '0.85rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '4px', fontFamily: "'Overpass Mono', monospace", letterSpacing: '4px', fontSize: '1rem', lineHeight: '1.5', color: 'var(--text-primary)', width: '100%', boxShadow: 'inset 3px 3px 0 rgba(0, 0, 0, 0.4)', paddingRight: '2.5rem', height: '48px', display: 'flex', alignItems: 'center' }}>
                                    {newAccount.cardDetails.cvv ? (showCvv ? newAccount.cardDetails.cvv : '•••') : 'N/A'}
                                  </div>
                                  {newAccount.cardDetails.cvv && (
                                    <button
                                      onClick={() => setShowCvv(v => !v)}
                                      style={{ position: 'absolute', right: '0.6rem', top: '50%', transform: 'translateY(-50%)', opacity: 0.5, fontSize: '0.75rem', cursor: 'pointer' }}
                                      title={showCvv ? 'Hide CVV' : 'Show CVV'}
                                    >
                                      {showCvv ? '🙈' : '👁️'}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                          {(errors.expiry || errors.cvv) && (
                            <span className="text-xs text-danger">{[errors.expiry, errors.cvv].filter(Boolean).join(" · ")}</span>
                          )}
                        </div>

                        <div className="flex-col gap-1">
                          <label className="text-xs text-muted font-bold">NETWORK</label>
                          {isEditingCardDetails ? (
                            // Five equal columns, always one row: the whole set fits the narrowest
                            // phone, so choosing never means reading across a wrap.
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.4rem' }}>
                              {(['visa', 'mastercard', 'rupay', 'amex', 'diners'] as CardNetwork[]).map(net => {
                                const isSelected = newAccount.cardDetails?.network === net;
                                return (
                                  <button
                                    key={net}
                                    title={NETWORK_LABELS[net]}
                                    aria-label={NETWORK_LABELS[net]}
                                    onClick={() => setNewAccount({ ...newAccount, cardDetails: { ...newAccount.cardDetails, network: isSelected ? undefined : net } as CardDetails })}
                                    style={{
                                      height: '48px',
                                      padding: '0.35rem',
                                      borderRadius: '10px',
                                      border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border-color)'}`,
                                      background: isSelected ? 'rgba(var(--accent-rgb, 20,184,166), 0.12)' : 'var(--bg-color)',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center',
                                      cursor: 'pointer',
                                      transition: 'all 0.2s',
                                      boxShadow: isSelected ? '0 0 0 1px var(--accent)' : 'none',
                                      color: isSelected ? 'var(--accent)' : 'var(--text-muted)',
                                    }}
                                  >
                                    <CardNetworkLogo network={net} size="fit" />
                                  </button>
                                );
                              })}
                            </div>
                          ) : (
                            <div style={{ display: 'flex' }}>
                              <div
                                title={newAccount.cardDetails.network ? NETWORK_LABELS[newAccount.cardDetails.network] : undefined}
                                style={{
                                  width: '72px',
                                  height: '48px',
                                  padding: '0.35rem',
                                  borderRadius: '10px',
                                  border: '1px solid var(--border-color)',
                                  background: 'var(--bg-color)',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  color: 'var(--text-muted)',
                                }}
                              >
                                {newAccount.cardDetails.network ? (
                                  <CardNetworkLogo network={newAccount.cardDetails.network} size="fit" />
                                ) : (
                                  <span style={{ fontSize: '0.8rem' }}>N/A</span>
                                )}
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="flex-col gap-1">
                          <label className="text-xs text-muted font-bold">ISSUING BANK</label>
                          {isEditingCardDetails ? (
                            <>
                              {/* A search field rather than a wall of chips: the list of banks
                                  only grows, and every one added would cost another row of the
                                  form for an option almost nobody picks. */}
                              <div style={{ position: 'relative' }}>
                                <div style={{ position: 'relative' }}>
                                  {shownIssuer && (
                                    <span
                                      style={{
                                        ...issuerPlate(shownIssuer),
                                        position: 'absolute',
                                        left: '0.5rem',
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        width: '72px',
                                        height: '28px',
                                        pointerEvents: 'none',
                                      }}
                                    >
                                      <CardBrandLogo brand={shownIssuer} fit />
                                    </span>
                                  )}
                                  <input
                                    ref={issuerInputRef}
                                    className="input-field"
                                    placeholder="Search bank — e.g. HDFC"
                                    value={issuerQuery}
                                    autoComplete="off"
                                    onChange={e => {
                                      setIssuerQuery(e.target.value);
                                      setIssuerDropdownOpen(true);
                                      // The field and the stored issuer can't be allowed to
                                      // disagree — typing over a pick unmakes it.
                                      if (selectedIssuer || selectedIssuerName) {
                                        setNewAccount({ ...newAccount, cardDetails: { ...newAccount.cardDetails, issuer: undefined, issuerName: undefined } as CardDetails });
                                      }
                                    }}
                                    onFocus={() => setIssuerDropdownOpen(true)}
                                    onBlur={() => setIssuerDropdownOpen(false)}
                                    onKeyDown={e => {
                                      if (e.key === 'Enter' && issuerDropdownOpen && issuerSuggestions.length > 0 && !customIssuerFirst) {
                                        e.preventDefault();
                                        chooseIssuer(issuerSuggestions[0]);
                                      } else if (e.key === 'Enter' && issuerDropdownOpen && offerCustomIssuer) {
                                        e.preventDefault();
                                        chooseIssuerName(customIssuerName);
                                      } else if (e.key === 'Escape') {
                                        setIssuerDropdownOpen(false);
                                      }
                                    }}
                                    style={{
                                      width: '100%',
                                      boxSizing: 'border-box',
                                      height: '48px',
                                      fontWeight: 'normal',
                                      paddingLeft: shownIssuer ? 'calc(72px + 1.1rem)' : undefined,
                                      paddingRight: issuerQuery ? '2.3rem' : undefined,
                                    }}
                                  />
                                  {issuerQuery && (
                                    <button
                                      onMouseDown={e => e.preventDefault()}
                                      onClick={() => {
                                        setIssuerQuery('');
                                        setNewAccount({ ...newAccount, cardDetails: { ...newAccount.cardDetails, issuer: undefined, issuerName: undefined } as CardDetails });
                                        // And REOPEN it, focusing the input as we do.
                                        //
                                        // Both halves are needed. The mousedown above preventDefaults
                                        // so a click here cannot move focus — which is what makes
                                        // picking from the list work, but it also means onFocus will
                                        // not fire to reopen the list, and choosing a bank had closed
                                        // it. Hence the explicit open.
                                        //
                                        // And the focus(): the field can be cleared without ever
                                        // having been focused, in which case opening the list leaves
                                        // one with nothing to close it — blur is the only thing that
                                        // does, and blur cannot fire on an element that was never
                                        // focused. Clicking away then left the list hanging. Focusing
                                        // also matches what clearing means: you are about to type.
                                        //
                                        // Backspacing to empty never had either problem — every
                                        // keystroke goes through onChange, and the input is focused
                                        // by definition.
                                        setIssuerDropdownOpen(true);
                                        issuerInputRef.current?.focus();
                                      }}
                                      style={{ position: 'absolute', right: '0.5rem', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', padding: '0.35rem', opacity: 0.5, cursor: 'pointer', color: 'var(--text-muted)' }}
                                      title="Clear issuing bank"
                                    >
                                      <X size={14} />
                                    </button>
                                  )}
                                </div>
                                {issuerDropdownOpen && (
                                  // Opens upward: this is the last field in the form, so a list
                                  // hung below it is clipped by the modal no matter how far you scroll.
                                  <div style={{
                                    position: 'absolute', bottom: 'calc(100% + 4px)', left: 0, right: 0,
                                    background: '#1c1f26', border: '1px solid rgba(255,255,255,0.1)',
                                    borderRadius: '0.625rem', zIndex: 200,
                                    maxHeight: '13rem', overflowY: 'auto',
                                    boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
                                    display: 'flex', flexDirection: 'column',
                                  }}>
                                    {issuerSuggestions.length === 0 && !offerCustomIssuer && (
                                      <div style={{ padding: '0.7rem 0.85rem', fontSize: '0.78rem', color: 'rgba(255,255,255,0.45)' }}>
                                        No bank matches “{issuerQuery.trim()}”.
                                      </div>
                                    )}
                                    {issuerSuggestions.map((bank, idx) => (
                                      <div
                                        key={bank}
                                        // Selecting has to survive the input's blur, which fires first.
                                        onMouseDown={e => e.preventDefault()}
                                        onClick={() => chooseIssuer(bank)}
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'space-between',
                                          gap: '0.75rem',
                                          padding: '0.5rem 0.75rem',
                                          borderBottom: idx < issuerSuggestions.length - 1 || (offerCustomIssuer && !customIssuerFirst) ? '1px solid rgba(255,255,255,0.06)' : 'none',
                                          cursor: 'pointer',
                                        }}
                                      >
                                        <span style={{ fontSize: '0.82rem', color: 'rgba(255,255,255,0.9)' }}>{brandLabel(bank)}</span>
                                        <span style={{ ...issuerPlate(bank), width: '92px', height: '30px' }}>
                                          <CardBrandLogo brand={bank} fit />
                                        </span>
                                      </div>
                                    ))}
                                    {offerCustomIssuer && (
                                      <div
                                        onMouseDown={e => e.preventDefault()}
                                        onClick={() => chooseIssuerName(customIssuerName)}
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          justifyContent: 'space-between',
                                          gap: '0.75rem',
                                          padding: '0.5rem 0.75rem',
                                          cursor: 'pointer',
                                          order: customIssuerFirst ? -1 : 1,
                                          flexShrink: 0,
                                          borderBottom: customIssuerFirst && issuerSuggestions.length > 0 ? '1px solid rgba(255,255,255,0.06)' : 'none',
                                        }}
                                      >
                                        <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                                          <span style={{ fontSize: '0.82rem', color: 'rgba(255,255,255,0.9)' }}>Use “{customIssuerName}”</span>
                                          <span style={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.45)' }}>No logo yet — the name is printed on the card</span>
                                        </span>
                                        <span style={{ ...issuerPlate(), width: '92px', height: '30px' }}>
                                          <CardIssuerMark mark={{ name: customIssuerName }} fit />
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                              <span className="text-xs text-muted" style={{ opacity: 0.65, marginTop: '0.35rem' }}>
                                {selectedIssuer
                                  ? 'Set explicitly.'
                                  : selectedIssuerName
                                    ? 'Set explicitly. No logo for this bank yet, so its name is printed on the card.'
                                    : detectedIssuer
                                      ? 'Detected from the card name. Search to override.'
                                      : effectiveIssuerMark && formLinkedBankName
                                        ? `From the linked bank account, ${formLinkedBankName}. Search to override.`
                                        : "Not set — the card's name doesn't say which bank issued it. Type the bank's name to use it even if it isn't listed."}
                              </span>
                            </>
                          ) : (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                              {effectiveIssuerMark ? (
                                <div
                                  title={issuerMarkLabel(effectiveIssuerMark)}
                                  style={{ ...issuerPlate(effectiveIssuer), width: '92px', height: '32px' }}
                                >
                                  <CardIssuerMark mark={effectiveIssuerMark} fit />
                                </div>
                              ) : (
                                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>N/A</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn btn-secondary" onClick={() => setIsModalOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={handleSave} disabled={giftScanBusy} style={giftScanBusy ? { display: 'inline-flex', alignItems: 'center', gap: '0.4rem', opacity: 0.7 } : undefined}>
                {giftScanBusy ? <><Loader2 size={14} className="icon-spin" /><span>Reading…</span></> : <span>Save Account</span>}
              </button>
            </div>
          </div>
        </div>
      )}

      {viewingCard && (
        <ViewCardOverlay
          account={viewingCard}
          onClose={() => setViewingCard(null)}
        />
      )}
      {viewingBankDetails && (
        <BankDetailsSheet
          account={viewingBankDetails}
          profileName={data.user?.name}
          onClose={() => setViewingBankDetails(null)}
        />
      )}
      {viewingGiftCard && (
        <GiftCardSheet
          account={viewingGiftCard}
          balance={formatCurrency(calculateBalance(viewingGiftCard, data.transactions, currentMonth))}
          onClose={() => setViewingGiftCard(null)}
        />
      )}

      {/* Custom Confirmation Dialog */}
      <ConfirmDialog
        isOpen={!!deleteConfirmId}
        title="Delete Account?"
        message="This account will be removed from your accounts list and won't appear when adding new transactions. Its past transactions are kept and will show its name marked as deleted. You can restore it anytime from the Archived section."
        confirmLabel="Delete"
        cancelLabel="Cancel"
        onConfirm={() => {
          if (deleteConfirmId) {
            archiveAccount(deleteConfirmId);
            setDeleteConfirmId(null);
          }
        }}
        onCancel={() => setDeleteConfirmId(null)}
      />

      <ConfirmDialog
        isOpen={!!linkConfirm}
        title={`Link to ${linkConfirm?.bankName}?`}
        message={linkConfirm
          ? [
              linkConfirm.moving > 0
                ? `${linkConfirm.moving} ${linkConfirm.moving === 1 ? 'transaction' : 'transactions'} logged on ${linkConfirm.cardName} will move to ${linkConfirm.bankName}, marked "via ${linkConfirm.cardName}". If you also logged any of them on ${linkConfirm.bankName}, delete those duplicates afterwards.`
                : '',
              `The card's own balance of ${formatCurrency(linkConfirm.ownBalance)} will be dropped. From now on its money is ${linkConfirm.bankName}'s balance.`,
            ].filter(Boolean).join(' ')
          : ''}
        confirmLabel="Link"
        cancelLabel="Cancel"
        isDanger={false}
        onConfirm={() => handleSave()}
        onCancel={() => setLinkConfirm(null)}
      />

      <ConfirmDialog
        isOpen={!!cardPromptBank}
        title={`Add a debit card for ${cardPromptBank?.name}?`}
        message="It will be linked to this account, so spends made with the card come out of this balance. You can also add one later from the account's tile."
        confirmLabel="Add card"
        cancelLabel="Not now"
        isDanger={false}
        onConfirm={() => {
          if (cardPromptBank) openAddDebitCard(cardPromptBank);
          setCardPromptBank(null);
        }}
        onCancel={() => setCardPromptBank(null)}
      />

      {/* Custom Date Picker Modal */}
      {datePickerTarget && (
        <CustomDatePicker
          isOpen={!!datePickerTarget}
          onClose={() => setDatePickerTarget(null)}
          label={
            datePickerTarget.type === 'joining' ? 'Select Date of Joining'
              : datePickerTarget.type === 'cardOpened' ? 'Select Card Opening Date'
              : datePickerTarget.type === 'giftExpiry' ? 'Gift Card Valid Till'
                : 'Select Revision Effective Date'
          }
          value={
            datePickerTarget.type === 'joining'
              ? (newAccount.joiningDate || newAccount.baseBalanceDate || format(new Date(), 'yyyy-MM-dd'))
              : datePickerTarget.type === 'cardOpened'
                ? (newAccount.cardOpenedOn || format(new Date(), 'yyyy-MM-dd'))
              : datePickerTarget.type === 'giftExpiry'
                ? (newAccount.giftCardExpiry || format(new Date(), 'yyyy-MM-dd'))
                : (() => {
                  const rev = newAccount.salaryRevisions?.[datePickerTarget.index || 0];
                  if (!rev || !rev.effectiveDate) return format(new Date(), 'yyyy-MM-dd');
                  return rev.effectiveDate.length === 7 ? `${rev.effectiveDate}-01` : rev.effectiveDate;
                })()
          }
          onChange={selectedDate => {
            if (datePickerTarget.type === 'joining') {
              setNewAccount({ ...newAccount, joiningDate: selectedDate, baseBalanceDate: selectedDate });
            } else if (datePickerTarget.type === 'cardOpened') {
              setNewAccount({ ...newAccount, cardOpenedOn: selectedDate });
            } else if (datePickerTarget.type === 'giftExpiry') {
              setNewAccount({ ...newAccount, giftCardExpiry: selectedDate });
            } else if (datePickerTarget.type === 'revision' && datePickerTarget.index !== undefined) {
              const nextRevs = [...(newAccount.salaryRevisions || [])];
              if (nextRevs[datePickerTarget.index]) {
                nextRevs[datePickerTarget.index] = { ...nextRevs[datePickerTarget.index], effectiveDate: selectedDate };
                setNewAccount({ ...newAccount, salaryRevisions: nextRevs });
              }
            }
            setDatePickerTarget(null);
          }}
        />
      )}
      <ScrollToTopButton />
    </div>
  );
}
