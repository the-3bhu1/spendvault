import { addMonths, differenceInCalendarDays, format, getDaysInMonth, isSameDay, parseISO, setDate, subDays, subMonths } from 'date-fns';
import type { Account, BankStatementRecord, Transaction } from '../types';
import { resolveCardIssuer } from '../utils';
import type { CardCycleFigures } from './CardDuesService';
import { getCardCycleFigures } from './CardDuesService';
import { decryptSecret, encryptSecret } from './cardSecrets';
import { dropGmailToken, getGmailToken, GmailConsentNeeded } from './GmailAuth';
import { extractPdfText, PdfPasswordError } from './pdfText';
import {
  htmlToText, parseAxisEmail, parseHdfcPdf, parseJupiterPdf,
  type ParsedStatement, type StatementIssuer,
} from './statementParsers';

// ── Credit card statements from Gmail ─────────────────────────────────────────────────────────────
//
// For each credit card whose bank we can read (HDFC, Axis, Jupiter/CSB), find its statement email,
// read the figures (from the body, or from the password-protected PDF), and keep them on the account
// per cycle (Account.bankStatements). The statement screen then compares them with what was logged:
//   - logs agree (within ₹1 of rounding): nothing to do
//   - logs come to less: some spends are missing, and it offers to log the gap
//   - logs come to more: something is logged twice, or a refund/cashback is missing
//   - nothing logged at all for the cycle: the bank's figure becomes the statement amount
//     (statementAdjustments, the same store as the long-press correction), done here at fetch time.
//
// When: a card with a statement day is checked on that day, then retried (every few hours, at most
// RETRY_DAYS days) until its email turns up, since banks can send it a day or two late. A card
// without one is checked once a day. "Fetch now" in Settings checks every card, ~70 days back.
//
// Everything happens on the phone: the app talks to Gmail directly with a read-only token, and the
// statement PDF is opened in memory with a password kept encrypted on this device.

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const STATE_KEY = 'sv_gmail_state';
const PASSWORD_KEY = 'sv_statement_pw';
/** How many days after the statement day to keep looking for a late email. */
export const RETRY_DAYS = 4;
const RETRY_GAP_MS = 6 * 60 * 60 * 1000;
const MANUAL_LOOKBACK_DAYS = 70;

interface BankProfile {
  label: string;
  query: string;
  source: 'pdf' | 'body';
  parse: (text: string) => ParsedStatement | null;
}

export const BANK_PROFILES: Record<StatementIssuer, BankProfile> = {
  hdfc: {
    label: 'HDFC Bank',
    query: 'from:(hdfcbank.bank.in OR hdfcbank.net) subject:"Credit Card Statement"',
    source: 'pdf',
    parse: parseHdfcPdf,
  },
  axis: {
    label: 'Axis Bank',
    query: 'from:(axis.bank.in OR axisbank.com) subject:"Credit Card"',
    source: 'body',
    parse: parseAxisEmail,
  },
  csb: {
    label: 'Jupiter (CSB Edge)',
    query: 'from:jupiter.money subject:"Credit Card Statement"',
    source: 'pdf',
    parse: parseJupiterPdf,
  },
};

const isSupportedIssuer = (k: string | undefined): k is StatementIssuer => !!k && k in BANK_PROFILES;

export const statementIssuerOf = (acc: Account): StatementIssuer | undefined => {
  const k = resolveCardIssuer(acc.name, acc.cardDetails);
  return isSupportedIssuer(k) ? k : undefined;
};

export const statementCards = (accounts: Account[]) =>
  accounts.filter(a => a.type === 'credit_card' && !a.archived && statementIssuerOf(a));

// ---- persisted state (this device only) ----------------------------------------------------------

export interface SyncOutcome {
  accountId: string;
  accountName: string;
  cycle?: string;
  status: 'saved' | 'unchanged' | 'none' | 'error';
  message?: string;
}

export interface GmailState {
  connected: boolean;
  email?: string;
  /** Google wants the user to sign in again (Testing-mode grants lapse after 7 days). */
  needsReconnect?: boolean;
  lastRun?: number;
  /** Last time each card was looked for, by account id. */
  attempts: Record<string, number>;
  lastOutcomes?: SyncOutcome[];
}

const EMPTY_STATE: GmailState = { connected: false, attempts: {} };
export const GMAIL_STATE_EVENT = 'sv:gmail-state';

export const readGmailState = (): GmailState => {
  try {
    const raw = localStorage.getItem(STATE_KEY);
    return raw ? { ...EMPTY_STATE, ...JSON.parse(raw) } : EMPTY_STATE;
  } catch {
    return EMPTY_STATE;
  }
};
export const writeGmailState = (patch: Partial<GmailState>) => {
  const next = { ...readGmailState(), ...patch };
  try { localStorage.setItem(STATE_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
  window.dispatchEvent(new Event(GMAIL_STATE_EVENT));
  return next;
};
export const clearGmailState = () => {
  try { localStorage.removeItem(STATE_KEY); } catch { /* storage unavailable */ }
  window.dispatchEvent(new Event(GMAIL_STATE_EVENT));
};

/** The statement PDF password (first four letters of the name + DDMM, the same for all three
 *  banks), encrypted with the same device-bound key as card CVVs. Never in a backup. */
export const saveStatementPassword = async (password: string) => {
  localStorage.setItem(PASSWORD_KEY, await encryptSecret(password));
  window.dispatchEvent(new Event(GMAIL_STATE_EVENT));
};
export const clearStatementPassword = () => {
  localStorage.removeItem(PASSWORD_KEY);
  window.dispatchEvent(new Event(GMAIL_STATE_EVENT));
};
export const hasStatementPassword = () => {
  try { return !!localStorage.getItem(PASSWORD_KEY); } catch { return false; }
};
const readStatementPassword = async (): Promise<string | undefined> => {
  const sealed = localStorage.getItem(PASSWORD_KEY);
  return sealed ? (await decryptSecret(sealed)) ?? undefined : undefined;
};

// ---- when to look --------------------------------------------------------------------------------

/** The most recent statement day on or before `now` (a 31st becomes the month's last day). */
export const latestStatementDate = (statementDay: number, now: Date): Date => {
  const inMonth = (d: Date) => setDate(d, Math.min(statementDay, getDaysInMonth(d)));
  const thisMonth = inMonth(now);
  return thisMonth <= now ? thisMonth : inMonth(subMonths(now, 1));
};

/** Cards the background check should look for now, with how far back to search for each. */
export const cardsDueForAutoCheck = (
  cards: Account[],
  now: Date,
  attempts: Record<string, number>
): { account: Account; since: Date }[] => {
  const due: { account: Account; since: Date }[] = [];
  for (const account of cards) {
    const last = attempts[account.id];
    if (account.statementDay) {
      const stmt = latestStatementDate(account.statementDay, now);
      if (account.bankStatements?.[format(stmt, 'yyyy-MM')]) continue;
      if (differenceInCalendarDays(now, stmt) > RETRY_DAYS) continue;
      if (last && now.getTime() - last < RETRY_GAP_MS) continue;
      due.push({ account, since: subDays(stmt, 2) });
    } else {
      if (last && isSameDay(new Date(last), now)) continue;
      due.push({ account, since: subDays(now, 40) });
    }
  }
  return due;
};

/** The app's cycle ('YYYY-MM') a bank statement dated `statementDate` belongs to: the cycle whose
 *  own statement day is nearest, so a statement cut a day early or late still lands right. */
export const cycleForStatement = (statementDate: string, statementDay?: number): string => {
  const d = parseISO(statementDate);
  if (!statementDay) return format(d, 'yyyy-MM');
  let best = format(d, 'yyyy-MM');
  let bestGap = Infinity;
  for (const m of [subMonths(d, 1), d, addMonths(d, 1)]) {
    const cut = setDate(m, Math.min(statementDay, getDaysInMonth(m)));
    const gap = Math.abs(differenceInCalendarDays(cut, d));
    if (gap < bestGap) { bestGap = gap; best = format(m, 'yyyy-MM'); }
  }
  return best;
};

// ---- comparing with the logs ---------------------------------------------------------------------

export type Reconciliation =
  | { kind: 'match'; bank: number; logged: number }
  | { kind: 'missing' | 'extra'; bank: number; logged: number; diff: number }
  | { kind: 'noLogs'; bank: number; applied: boolean };

/** Within this, the two figures agree: statements are rounded to the rupee, logs are not. */
const MATCH_TOLERANCE = 1;

export const reconcileStatement = (rec: BankStatementRecord, figures: CardCycleFigures): Reconciliation => {
  const bank = rec.billed;
  if (figures.spend === 0 && figures.credits === 0) {
    return { kind: 'noLogs', bank, applied: figures.adjusted && Math.abs(figures.charged - bank) < 0.005 };
  }
  // `computed`: the statement the LOGS add up to, ignoring any hand-entered figure.
  const logged = figures.computed;
  const diff = Math.round((bank - logged) * 100) / 100;
  if (Math.abs(diff) <= MATCH_TOLERANCE) return { kind: 'match', bank, logged };
  return diff > 0 ? { kind: 'missing', bank, logged, diff } : { kind: 'extra', bank, logged, diff: -diff };
};

// ---- which card an email is about -----------------------------------------------------------------

const GENERIC_WORDS = new Set(['x', 'card', 'credit', 'bank', 'rupay', 'visa', 'mastercard', 'hdfc', 'axis', 'csb', 'jupiter', 'edge']);

export const matchCard = (cards: Account[], text: string, digits?: string): Account | undefined => {
  if (cards.length === 1) return cards[0];
  if (digits) {
    const byDigits = cards.filter(c => c.cardDetails?.cardNumber?.replace(/\D/g, '').endsWith(digits));
    if (byDigits.length === 1) return byDigits[0];
  }
  const hay = text.toLowerCase();
  const byName = cards.filter(c =>
    c.name.toLowerCase().split(/[^a-z0-9]+/).some(w => w.length > 2 && !GENERIC_WORDS.has(w) && hay.includes(w)));
  return byName.length === 1 ? byName[0] : undefined;
};

// ---- Gmail API -----------------------------------------------------------------------------------

interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; attachmentId?: string; size?: number };
  parts?: GmailPart[];
}
interface GmailMessage { id: string; internalDate?: string; payload?: GmailPart }

const fromBase64Url = (s: string): Uint8Array => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
};

class Gmail {
  private token: string;
  private readonly interactive: boolean;
  constructor(token: string, interactive: boolean) {
    this.token = token;
    this.interactive = interactive;
  }

  private async get<T>(path: string, retried = false): Promise<T> {
    const res = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${this.token}` } });
    if (res.status === 401 && !retried) {
      await dropGmailToken(this.token);
      this.token = await getGmailToken(this.interactive);
      return this.get(path, true);
    }
    if (!res.ok) throw new Error(`Gmail answered ${res.status}`);
    return res.json() as Promise<T>;
  }

  profile() { return this.get<{ emailAddress: string }>('/profile'); }

  async search(query: string, max = 6): Promise<string[]> {
    const r = await this.get<{ messages?: { id: string }[] }>(`/messages?maxResults=${max}&q=${encodeURIComponent(query)}`);
    return (r.messages ?? []).map(m => m.id);
  }

  message(id: string) { return this.get<GmailMessage>(`/messages/${id}?format=full`); }

  async attachment(messageId: string, part: GmailPart): Promise<Uint8Array> {
    if (part.body?.data) return fromBase64Url(part.body.data);
    const r = await this.get<{ data: string }>(`/messages/${messageId}/attachments/${part.body!.attachmentId}`);
    return fromBase64Url(r.data);
  }
}

const walkParts = (p: GmailPart | undefined, out: GmailPart[] = []): GmailPart[] => {
  if (!p) return out;
  out.push(p);
  p.parts?.forEach(c => walkParts(c, out));
  return out;
};

const header = (m: GmailMessage, name: string) =>
  m.payload?.headers?.find(h => h.name.toLowerCase() === name)?.value ?? '';

const bodyText = (parts: GmailPart[]): string => {
  const html = parts.find(p => p.mimeType === 'text/html' && p.body?.data);
  const plain = parts.find(p => p.mimeType === 'text/plain' && p.body?.data);
  const pick = html ?? plain;
  if (!pick?.body?.data) return '';
  const text = new TextDecoder().decode(fromBase64Url(pick.body.data));
  return pick === html ? htmlToText(text) : text;
};

// ---- reading one email ---------------------------------------------------------------------------

class StatementReadError extends Error {}

const readStatement = async (
  gmail: Gmail,
  issuer: StatementIssuer,
  msg: GmailMessage,
  password: string | undefined
): Promise<{ parsed: ParsedStatement; context: string }> => {
  const profile = BANK_PROFILES[issuer];
  const parts = walkParts(msg.payload);
  const subject = header(msg, 'subject');
  if (profile.source === 'body') {
    const parsed = profile.parse(`${subject} ${bodyText(parts)}`);
    if (!parsed) throw new StatementReadError(`Couldn't read the figures in ${profile.label}'s email.`);
    return { parsed, context: subject };
  }
  const pdf = parts.find(p => p.filename?.toLowerCase().endsWith('.pdf') && (p.body?.attachmentId || p.body?.data));
  if (!pdf) throw new StatementReadError(`${profile.label}'s email had no statement PDF.`);
  if (!password) throw new StatementReadError('Add the statement password in Settings → Gmail Statements to read the PDF.');
  let text: string;
  try {
    text = await extractPdfText(await gmail.attachment(msg.id, pdf), password);
  } catch (e) {
    if (e instanceof PdfPasswordError) throw new StatementReadError(`The statement password didn't open ${profile.label}'s PDF.`);
    throw e;
  }
  const parsed = profile.parse(text);
  if (!parsed) throw new StatementReadError(`Couldn't read the figures in ${profile.label}'s statement PDF.`);
  // The attachment name can carry the card's last digits (HDFC: 5268XXXXXXXXXX55_…).
  const fileDigits = /X{4,}(\d{2,4})/i.exec(pdf.filename ?? '')?.[1];
  return { parsed: { ...parsed, cardDigits: parsed.cardDigits ?? fileDigits }, context: `${subject} ${pdf.filename ?? ''}` };
};

// ---- the sync ------------------------------------------------------------------------------------

/** Connects (showing Google's consent screen if needed) and remembers which address it is. */
export const connectGmail = async (): Promise<string> => {
  const token = await getGmailToken(true);
  const { emailAddress } = await new Gmail(token, true).profile();
  writeGmailState({ connected: true, email: emailAddress, needsReconnect: false });
  return emailAddress;
};

export interface FoundStatements {
  statements: Record<string, BankStatementRecord>;
  applied: Record<string, number>;
}

/** Merges a run's findings onto the live account. An auto-applied amount never replaces a figure
 *  the user typed in meanwhile. */
export const mergeFound = (live: Account, found: FoundStatements): Account => {
  const adjustments = { ...(live.statementAdjustments ?? {}) };
  for (const [cycle, value] of Object.entries(found.applied)) if (adjustments[cycle] === undefined) adjustments[cycle] = value;
  return {
    ...live,
    bankStatements: { ...(live.bankStatements ?? {}), ...found.statements },
    statementAdjustments: Object.keys(adjustments).length ? adjustments : undefined,
  };
};

export interface SyncInput {
  accounts: Account[];
  transactions: Transaction[];
  /** 'auto': only cards whose statement is due, without UI. 'manual': every card, ~70 days back,
   *  and may show Google's consent screen. */
  mode: 'auto' | 'manual';
  /** Stores what a run found for one card: new statement records, and the statement amounts set
   *  for cycles with nothing logged. Only the changes, so the caller merges them onto the LIVE
   *  account: the run spans network round trips, and the user may edit the card meanwhile. */
  saveFound: (accountId: string, found: FoundStatements) => void;
  now?: Date;
}

export const syncStatements = async ({ accounts, transactions, mode, saveFound, now = new Date() }: SyncInput): Promise<SyncOutcome[]> => {
  const state = readGmailState();
  if (!state.connected) return [];
  const cards = statementCards(accounts);
  const targets = mode === 'manual'
    ? cards.map(account => ({ account, since: subDays(now, MANUAL_LOOKBACK_DAYS) }))
    : cardsDueForAutoCheck(cards, now, state.attempts);
  if (targets.length === 0) return [];

  let token: string;
  try {
    token = await getGmailToken(mode === 'manual');
  } catch (e) {
    if (e instanceof GmailConsentNeeded) writeGmailState({ needsReconnect: true });
    throw e;
  }
  if (state.needsReconnect) writeGmailState({ needsReconnect: false });
  const gmail = new Gmail(token, mode === 'manual');
  const password = await readStatementPassword();

  // New records per account, gathered first so each account is saved once.
  const found = new Map<string, Record<string, BankStatementRecord>>();
  const outcomes: SyncOutcome[] = [];
  const attempts = { ...state.attempts };
  const issuers = [...new Set(targets.map(t => statementIssuerOf(t.account)!))];

  for (const issuer of issuers) {
    const forIssuer = targets.filter(t => statementIssuerOf(t.account) === issuer);
    const issuerCards = cards.filter(c => statementIssuerOf(c) === issuer);
    const since = forIssuer.reduce((min, t) => (t.since < min ? t.since : min), forIssuer[0].since);
    const errors = new Map<string, string>();
    try {
      const ids = await gmail.search(`${BANK_PROFILES[issuer].query} after:${format(since, 'yyyy/MM/dd')}`);
      for (const id of ids) {
        // An email read on an earlier run: keep its record without downloading it again.
        const known = issuerCards
          .flatMap(c => Object.entries(c.bankStatements ?? {}).map(([cycle, rec]) => ({ c, cycle, rec })))
          .find(k => k.rec.messageId === id);
        if (known) {
          const mine = found.get(known.c.id) ?? {};
          mine[known.cycle] ??= known.rec;
          found.set(known.c.id, mine);
          continue;
        }
        const msg = await gmail.message(id);
        let read: { parsed: ParsedStatement; context: string };
        try {
          read = await readStatement(gmail, issuer, msg, password);
        } catch (e) {
          if (!(e instanceof StatementReadError)) throw e;
          errors.set(issuer, e.message);
          continue;
        }
        const card = matchCard(issuerCards, read.context, read.parsed.cardDigits);
        if (!card || !forIssuer.some(t => t.account.id === card.id)) continue;
        const received = msg.internalDate ? new Date(Number(msg.internalDate)) : now;
        // Axis doesn't print the statement date in its email: take the card's statement day on or
        // before the day the email arrived, or the arrival day itself.
        const statementDate = read.parsed.statementDate
          ?? format(card.statementDay ? latestStatementDate(card.statementDay, received) : received, 'yyyy-MM-dd');
        const cycle = cycleForStatement(statementDate, card.statementDay);
        const mine = found.get(card.id) ?? {};
        if (mine[cycle]) continue; // newest first: an older copy of the same cycle loses
        const { cardDigits: _digits, statementDate: _sd, ...figures } = read.parsed;
        mine[cycle] = { ...figures, statementDate, source: 'gmail', messageId: msg.id, fetchedAt: now.toISOString() };
        found.set(card.id, mine);
      }
    } catch (e) {
      if (e instanceof GmailConsentNeeded) { writeGmailState({ needsReconnect: true }); throw e; }
      errors.set(issuer, e instanceof Error ? e.message : String(e));
    }

    for (const { account } of forIssuer) {
      attempts[account.id] = now.getTime();
      const records = found.get(account.id);
      if (!records) {
        outcomes.push({ accountId: account.id, accountName: account.name, status: errors.has(issuer) ? 'error' : 'none', message: errors.get(issuer) });
        continue;
      }
      const latest = Object.keys(records).sort().pop()!;
      const changed = Object.entries(records).filter(([cycle, r]) => account.bankStatements?.[cycle]?.messageId !== r.messageId);
      if (changed.length === 0) {
        outcomes.push({ accountId: account.id, accountName: account.name, cycle: latest, status: 'unchanged' });
        continue;
      }
      const out: FoundStatements = { statements: {}, applied: {} };
      for (const [cycle, rec] of changed) {
        const figures = getCardCycleFigures(account, transactions, cycle);
        // Nothing logged for the cycle: the bank's figure becomes its statement amount, unless the
        // user already typed one in.
        if (figures.spend === 0 && figures.credits === 0 && account.statementAdjustments?.[cycle] === undefined && rec.billed > 0) {
          out.applied[cycle] = rec.billed;
          rec.autoApplied = true;
        }
        out.statements[cycle] = rec;
      }
      saveFound(account.id, out);
      outcomes.push({ accountId: account.id, accountName: account.name, cycle: latest, status: 'saved' });
    }
  }

  writeGmailState({ attempts, lastRun: now.getTime(), lastOutcomes: outcomes });
  return outcomes;
};
