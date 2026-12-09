import { useState, useRef, useEffect, type Dispatch, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { format, parseISO } from 'date-fns';
import { Camera, Calendar, Sparkles, Loader2, X } from 'lucide-react';
import type { Account } from '../types';
import { fileToGeminiPart } from '../utils/imagePart';
import type { VoucherField, VoucherFields, ScanMark } from '../services/giftCardParse';
import { mergeVoucherReadings, captureDate } from '../services/giftCardParse';
import {
  readVoucherOnDevice, reviewGiftCardWithGemini, canReviewWithGemini, canReadVoucherOnDevice,
  askedGiftCardGeminiConsent, hasGiftCardGeminiConsent, setGiftCardGeminiConsent,
} from '../services/GiftCardScanService';
import ConfirmDialog from './ConfirmDialog';
import { scanDebugLog } from '../services/CardScanService';

interface Props {
  account: Partial<Account>;
  /** The form's own setter. Updates are functional: a Gemini answer lands seconds later, and must
   *  not undo what the user typed meanwhile. */
  setAccount: Dispatch<SetStateAction<Partial<Account>>>;
  /** A value read off the voucher, for the form's Card Value field (which the form owns). */
  onValueScanned: (value: number, previous: string | undefined) => boolean;
  onPickExpiry: () => void;
  appLocked: boolean;
  onBusyChange: (busy: boolean) => void;
  onFormMarks: (marks: { name?: ScanMark; value?: ScanMark }) => void;
}

type ScanState = null | 'reading' | 'checking';

const READ_ON_PHONE = 'Read on this phone. Check the details against the card.';
const NOT_READ = "Couldn't read this photo. Type the details in.";
const NO_READER_HERE = "Photos can't be read here: that needs the Android app, or a Gemini key in Settings. Type the details in.";
const GEMINI_DECLINED_HERE = "Photos can't be read here without Gemini, and it's off for gift cards (Settings → AI Features). Type the details in.";
const CUT_NUMBER = 'The card number is cut off in this screenshot. Copy the full number from the app and paste it in.';

export function ScanTag({ mark }: { mark?: ScanMark }) {
  if (!mark) return null;
  return (
    <span className="text-xs" style={{ color: 'var(--accent-primary, #8b5cf6)', display: 'inline-flex', alignItems: 'center', gap: '0.2rem', textTransform: 'none', letterSpacing: 'normal', marginLeft: '0.4rem' }}>
      <Sparkles size={11} /><span className="scan-tag-text">{mark}</span>
    </span>
  );
}

/* The gift card part of the account form: number, PIN, expiry and balance page, and a voucher scan
   that fills them from a photo. The card's VALUE is the form's own Opening Balance field, so the
   balance logic is the one every other account uses. */
export default function GiftCardFields({ account, setAccount, onValueScanned, onPickExpiry, appLocked, onBusyChange, onFormMarks }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [showPin, setShowPin] = useState(false);
  const [scan, setScan] = useState<ScanState>(null);
  const [scanNote, setScanNote] = useState('');
  const [marks, setMarks] = useState<Partial<Record<VoucherField, ScanMark>>>({});
  const [consentFor, setConsentFor] = useState<null | { image: { base64: string; mimeType: string }; onDevice: VoucherFields | null }>(null);
  const scannedName = useRef<string | undefined>(undefined);
  const scannedValue = useRef<string | undefined>(undefined);
  const accountRef = useRef(account);
  accountRef.current = account;
  const runRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const asOfRef = useRef(captureDate('', undefined));
  const foundRef = useRef<VoucherFields | null>(null);
  const callbacks = useRef({ onBusyChange, onFormMarks });
  callbacks.current = { onBusyChange, onFormMarks };
  const cd = account.cardDetails || {};
  const onDeviceReader = canReadVoucherOnDevice();
  const [geminiKey, setGeminiKey] = useState<boolean | null>(null);
  useEffect(() => { canReviewWithGemini().then(setGeminiKey, () => setGeminiKey(false)); }, []);
  useEffect(() => { callbacks.current.onBusyChange(!!scan); }, [scan]);
  useEffect(() => () => {
    runRef.current++;
    abortRef.current?.abort();
    callbacks.current.onBusyChange(false);
    callbacks.current.onFormMarks({});
  }, []);
  const geminiDeclined = askedGiftCardGeminiConsent() && !hasGiftCardGeminiConsent();
  const canScan = onDeviceReader || (geminiKey !== false && !geminiDeclined);
  const withExtras = (note: string, f: VoucherFields | null) => [
    note,
    f?.cardNumberCut && !accountRef.current.cardDetails?.cardNumber ? CUT_NUMBER : '',
    f?.expiryInDays ? `Valid Till is ${f.expiryInDays} days from ${format(parseISO(asOfRef.current.date), 'd MMM yyyy')}, ${asOfRef.current.fromImage ? 'when the screenshot was taken' : 'today'}. Check it.` : '',
  ].filter(Boolean).join(' ');
  const phoneOnlyNote = (found: VoucherFields | null) => withExtras(found ? READ_ON_PHONE : onDeviceReader ? NOT_READ : GEMINI_DECLINED_HERE, found);

  const apply = (f: VoucherFields, fieldMarks: Partial<Record<VoucherField, ScanMark>> = {}) => {
    const a = accountRef.current;
    // The brand names the account, but never over a name the user already typed.
    const nameFree = !a.name?.trim() || a.name === scannedName.current;
    const nameApplied = !!f.brand && nameFree;
    if (nameApplied) scannedName.current = f.brand;
    setAccount(prev => ({
      ...prev,
      ...(f.cardNumber || f.pin ? { cardDetails: { ...prev.cardDetails, ...(f.cardNumber ? { cardNumber: f.cardNumber } : {}), ...(f.pin ? { pin: f.pin } : {}) } } : {}),
      ...(f.expiry ? { giftCardExpiry: f.expiry } : {}),
      ...(nameApplied ? { name: f.brand } : {}),
    }));
    let valueApplied = false;
    if (f.value !== undefined) {
      valueApplied = onValueScanned(f.value, scannedValue.current);
      if (valueApplied) scannedValue.current = String(f.value);
    }
    setMarks({ cardNumber: fieldMarks.cardNumber, pin: fieldMarks.pin, expiry: fieldMarks.expiry });
    onFormMarks({ name: nameApplied ? fieldMarks.brand : undefined, value: valueApplied ? fieldMarks.value : undefined });
    return !!(fieldMarks.cardNumber || fieldMarks.pin || fieldMarks.expiry || (nameApplied && fieldMarks.brand) || (valueApplied && fieldMarks.value));
  };

  const runGemini = async (image: { base64: string; mimeType: string }, onDevice: VoucherFields | null) => {
    const run = runRef.current;
    const abort = new AbortController();
    abortRef.current = abort;
    setScan('checking');
    try {
      const gemini = await reviewGiftCardWithGemini(image, asOfRef.current.date, abort.signal);
      if (run !== runRef.current) return;
      const { fields, marks: geminiMarks } = mergeVoucherReadings(onDevice ?? {}, gemini);
      scanDebugLog('merged', { fields, marks: geminiMarks });
      const marked = apply(fields, onDevice ? geminiMarks : {});
      const filled = Object.keys(fields).length;
      setScanNote(withExtras(!filled ? NOT_READ
        : marked ? 'Gemini filled in or corrected the marked fields. Check them against the card.'
          : onDevice ? 'Gemini checked the scan and agreed. Check the details against the card.'
            : 'Read by Gemini. Check the details against the card.', fields));
    } catch {
      if (run !== runRef.current) return;
      setScanNote(onDevice ? withExtras("Gemini couldn't check the scan this time. Check the details against the card.", onDevice)
        : onDeviceReader ? NOT_READ : "Gemini couldn't read this photo this time. Type the details in, or try again.");
    } finally {
      if (run === runRef.current) setScan(null);
    }
  };

  const skipGemini = () => {
    runRef.current++;
    abortRef.current?.abort();
    setScan(null);
    setScanNote(phoneOnlyNote(foundRef.current));
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    const run = ++runRef.current;
    abortRef.current?.abort();
    asOfRef.current = captureDate(file.name, file.lastModified);
    foundRef.current = null;
    setMarks({});
    onFormMarks({});
    setScanNote('');
    setScan('reading');
    let image: { base64: string; mimeType: string };
    try {
      image = await fileToGeminiPart(file);
    } catch {
      if (run !== runRef.current) return;
      setScan(null);
      setScanNote("Couldn't open that photo. Try another one.");
      return;
    }
    const onDevice = await readVoucherOnDevice(image.base64, asOfRef.current.date);
    if (run !== runRef.current) return;
    const found = onDevice && Object.keys(onDevice).length ? onDevice : null;
    foundRef.current = found;
    if (found) apply(found);

    if (!(await canReviewWithGemini())) {
      if (run !== runRef.current) return;
      setScan(null);
      setScanNote(found ? phoneOnlyNote(found)
        : onDeviceReader ? "Couldn't read this photo. Type the details in, or add a Gemini key in Settings for a second look."
          : NO_READER_HERE);
      return;
    }
    if (run !== runRef.current) return;
    if (!askedGiftCardGeminiConsent()) {
      setScan(null);
      setConsentFor({ image, onDevice: found });
      return;
    }
    if (hasGiftCardGeminiConsent()) await runGemini(image, found);
    else {
      setScan(null);
      setScanNote(phoneOnlyNote(found));
    }
  };

  const mark = (f: VoucherField) => <ScanTag mark={marks[f]} />;

  const setDetail = (key: 'cardNumber' | 'pin', value: string) => {
    setMarks(prev => ({ ...prev, [key]: undefined }));
    setAccount(a => ({ ...a, cardDetails: { ...a.cardDetails, [key]: value || undefined } }));
  };

  return (
    <div className="flex-col gap-3" style={{ marginTop: '1.5rem', padding: '1rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '12px' }}>
      <div className="flex justify-between row-with-action align-center" style={{ flexWrap: 'nowrap', gap: '0.75rem' }}>
        <span className="text-sm font-bold" style={{ color: 'var(--text-primary)', minWidth: 0 }}>{'🎟️ Gift Card Details'}</span>
        {canScan && <button
          type="button"
          className="btn btn-secondary"
          disabled={!!scan}
          onClick={() => fileRef.current?.click()}
          title="Scan voucher"
          aria-label="Scan voucher"
          style={{ flexShrink: 0, width: '30px', height: '30px', padding: 0, minHeight: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', color: scan ? 'var(--accent)' : 'var(--text-muted)', boxShadow: '2px 2px 0 #000' }}
        >
          <Camera size={14} />
        </button>}
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; onPhoto(f); }}
        />
      </div>
      <p className="text-xs text-muted" style={{ margin: 0 }}>
        {onDeviceReader ? (geminiKey && hasGiftCardGeminiConsent()
          ? "Take a photo of the card, or pick a screenshot of the e-voucher. It's read on this phone, then sent to Gemini for a second look. It isn't kept."
          : "Take a photo of the card, or pick a screenshot of the e-voucher. It's read on this phone and not kept.")
          : geminiKey === false ? 'Filling these in from a photo needs the Android app, or a Gemini key in Settings.'
            : geminiDeclined ? 'Filling these in from a photo needs Gemini here, and it is off for gift cards (Settings → AI Features).'
              : "Take a photo of the card, or pick a screenshot of the e-voucher. Gemini reads it, and it isn't kept here."}
      </p>
      {scan
        ? (
          <p className="text-xs flex align-center" style={{ margin: 0, color: 'var(--text-primary)', gap: '0.4rem' }}>
            <Loader2 size={13} className="icon-spin" style={{ flexShrink: 0 }} />
            <span style={{ flex: 1, minWidth: 0 }}>{scan === 'reading' ? 'Reading the photo…' : 'Checking the scan with Gemini…'}</span>
            {scan === 'checking' && (
              <button type="button" onClick={skipGemini} className="text-xs" style={{ color: 'var(--accent-primary, #8b5cf6)', textDecoration: 'underline', padding: 0, flexShrink: 0 }}>
                Skip
              </button>
            )}
          </p>
        )
        : scanNote && <p className="text-xs" style={{ margin: 0, color: 'var(--text-primary)' }}>{scanNote}</p>}

      <div className="flex-col gap-1">
        <label className="text-xs text-muted font-bold flex align-center gap-2">CARD NUMBER / CODE {mark('cardNumber')}</label>
        <input
          className="input-field"
          placeholder="e.g. 6001 2200 1234 5678"
          value={cd.cardNumber || ''}
          onChange={e => setDetail('cardNumber', e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase())}
          autoComplete="off"
          style={{ height: '48px', fontFamily: "'Overpass Mono', monospace", letterSpacing: '0.05em' }}
        />
      </div>

      <div className="flex-col gap-1">
        <label className="text-xs text-muted font-bold flex align-center gap-2">PIN {mark('pin')}</label>
        <div style={{ position: 'relative' }}>
          <input
            className="input-field"
            placeholder="If printed"
            type={showPin ? 'text' : 'password'}
            value={cd.pin || ''}
            onChange={e => setDetail('pin', e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase())}
            autoComplete="off"
            style={{ width: '100%', boxSizing: 'border-box', height: '48px', paddingRight: '3rem', fontFamily: "'Overpass Mono', monospace", letterSpacing: '0.1em' }}
          />
          {/* Same 👁️ / 🙈 as a bank card's CVV. */}
          <button
            type="button"
            onClick={() => setShowPin(v => !v)}
            title={showPin ? 'Hide PIN' : 'Show PIN'}
            aria-label={showPin ? 'Hide PIN' : 'Show PIN'}
            style={{ position: 'absolute', right: '0.6rem', top: '50%', transform: 'translateY(-50%)', padding: '2px', opacity: 0.5, fontSize: '0.75rem', cursor: 'pointer' }}
          >
            {showPin ? '🙈' : '👁️'}
          </button>
        </div>
      </div>

      <div className="flex-col gap-1">
        <label className="text-xs text-muted font-bold flex align-center gap-2">VALID TILL {mark('expiry')}</label>
        <div className="flex align-center" style={{ gap: '0.5rem' }}>
          <button
            type="button"
            className="input-field flex align-center justify-between row-with-action gap-3 clickable"
            onClick={onPickExpiry}
            style={{ height: '48px', flex: 1, minWidth: 0, textAlign: 'left' }}
          >
            <span className="text-mono" style={{ color: account.giftCardExpiry ? 'var(--text-primary)' : 'var(--text-muted)' }}>
              {account.giftCardExpiry ? format(parseISO(account.giftCardExpiry), 'EEE, d MMM yyyy') : 'No expiry date'}
            </span>
            <Calendar size={18} className="text-muted" style={{ flexShrink: 0 }} />
          </button>
          {account.giftCardExpiry && (
            <button type="button" className="btn btn-secondary" title="Clear expiry date" aria-label="Clear expiry date"
              style={{ width: '48px', height: '48px', minHeight: 'auto', padding: 0, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              onClick={() => { setMarks(prev => ({ ...prev, expiry: undefined })); setAccount(a => ({ ...a, giftCardExpiry: undefined })); }}>
              <X size={18} />
            </button>
          )}
        </div>
      </div>

      <div className="flex-col gap-1">
        <label className="text-xs text-muted font-bold">BALANCE CHECK PAGE (OPTIONAL)</label>
        <input
          className="input-field"
          type="url"
          inputMode="url"
          placeholder="The brand's balance check link"
          value={account.giftCardBalanceUrl || ''}
          onChange={e => { const url = e.target.value.trim() || undefined; setAccount(a => ({ ...a, giftCardBalanceUrl: url })); }}
          autoComplete="off"
          style={{ height: '48px' }}
        />
        <span className="text-xs text-muted">"Check balance" copies the card number and opens this page. Left empty, it searches the web for the brand's page.</span>
      </div>

      <p className="text-xs text-muted" style={{ margin: 0 }}>
        {appLocked
          ? 'The number and PIN are stored encrypted on your device, protected by your app PIN. Backups include them, so a restored card can still be spent.'
          : 'The number and PIN are stored encrypted on your device. Anyone who can open this app can see them, so set an app PIN in Settings to lock it. Backups include them, so a restored card can still be spent.'}
      </p>

      {consentFor && createPortal(
        <ConfirmDialog
          isOpen
          title="Check the scan with Gemini?"
          message={`${onDeviceReader ? 'Gemini can look at the photo and correct anything the phone misread.' : 'Gemini reads the photo and fills the details in.'} The photo, including the card number and PIN, is sent to Google. You're asked once; change it any time in Settings → AI Features.`}
          confirmLabel="Use Gemini"
          cancelLabel={onDeviceReader ? 'Phone only' : "Don't send"}
          isDanger={false}
          onConfirm={() => {
            const pending = consentFor;
            setConsentFor(null);
            setGiftCardGeminiConsent(true);
            setGeminiKey(true);
            runGemini(pending.image, pending.onDevice);
          }}
          onCancel={() => {
            const pending = consentFor;
            setConsentFor(null);
            setGiftCardGeminiConsent(false);
            setScanNote(phoneOnlyNote(pending.onDevice));
          }}
        />,
        document.body,
      )}
    </div>
  );
}
