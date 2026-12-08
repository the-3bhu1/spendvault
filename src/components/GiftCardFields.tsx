import { useState, useRef, type Dispatch, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { format, parseISO } from 'date-fns';
import { Camera, Calendar, Sparkles } from 'lucide-react';
import type { Account } from '../types';
import { fileToGeminiPart } from '../utils/imagePart';
import type { VoucherField, VoucherFields } from '../services/giftCardParse';
import { mergeVoucherReadings } from '../services/giftCardParse';
import {
  readVoucherOnDevice, reviewGiftCardWithGemini, canReviewWithGemini,
  askedGiftCardGeminiConsent, hasGiftCardGeminiConsent, setGiftCardGeminiConsent,
} from '../services/GiftCardScanService';
import ConfirmDialog from './ConfirmDialog';

interface Props {
  account: Partial<Account>;
  /** The form's own setter. Updates are functional: a Gemini answer lands seconds later, and must
   *  not undo what the user typed meanwhile. */
  setAccount: Dispatch<SetStateAction<Partial<Account>>>;
  /** A value read off the voucher, for the form's Card Value field (which the form owns). */
  onValueScanned: (value: number, previous: string | undefined) => void;
  onPickExpiry: () => void;
  appLocked: boolean;
}

type ScanState = null | 'reading' | 'checking';

/* The gift card part of the account form: number, PIN, expiry and balance page, and a voucher scan
   that fills them from a photo. The card's VALUE is the form's own Opening Balance field, so the
   balance logic is the one every other account uses. */
export default function GiftCardFields({ account, setAccount, onValueScanned, onPickExpiry, appLocked }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [showPin, setShowPin] = useState(false);
  const [scan, setScan] = useState<ScanState>(null);
  const [scanNote, setScanNote] = useState('');
  const [corrected, setCorrected] = useState<VoucherField[]>([]);
  const [consentFor, setConsentFor] = useState<null | { image: { base64: string; mimeType: string }; onDevice: VoucherFields | null }>(null);
  const scannedName = useRef<string | undefined>(undefined);
  const scannedValue = useRef<string | undefined>(undefined);
  const cd = account.cardDetails || {};

  const apply = (f: VoucherFields) => {
    setAccount(a => {
      const nameFree = !a.name?.trim() || a.name === scannedName.current;
      if (f.brand && nameFree) scannedName.current = f.brand;
      return {
        ...a,
        ...(f.cardNumber || f.pin ? { cardDetails: { ...a.cardDetails, ...(f.cardNumber ? { cardNumber: f.cardNumber } : {}), ...(f.pin ? { pin: f.pin } : {}) } } : {}),
        ...(f.expiry ? { giftCardExpiry: f.expiry } : {}),
        // The brand names the account, but never over a name the user already typed.
        ...(f.brand && nameFree ? { name: f.brand } : {}),
      };
    });
    if (f.value !== undefined) {
      onValueScanned(f.value, scannedValue.current);
      scannedValue.current = String(f.value);
    }
  };

  const runGemini = async (image: { base64: string; mimeType: string }, onDevice: VoucherFields | null) => {
    setScan('checking');
    try {
      const gemini = await reviewGiftCardWithGemini(image, onDevice);
      const { fields, corrected: changed } = mergeVoucherReadings(onDevice ?? {}, gemini);
      apply(fields);
      setCorrected(onDevice ? changed : []);
      const filled = Object.keys(fields).length;
      setScanNote(!filled ? "Couldn't read this photo. Type the details in."
        : onDevice && changed.length ? 'Gemini corrected the marked fields. Check them against the card.'
          : onDevice ? 'Gemini checked the scan and agreed. Check the details against the card.'
            : 'Read by Gemini. Check the details against the card.');
    } catch {
      setScanNote(onDevice ? "Gemini couldn't check the scan this time. Check the details against the card."
        : "Couldn't read this photo. Type the details in.");
    } finally {
      setScan(null);
    }
  };

  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    setCorrected([]);
    setScanNote('');
    setScan('reading');
    let image: { base64: string; mimeType: string };
    try {
      image = await fileToGeminiPart(file);
    } catch {
      setScan(null);
      setScanNote("Couldn't open that photo. Try another one.");
      return;
    }
    const onDevice = await readVoucherOnDevice(image.base64);
    const found = onDevice && Object.keys(onDevice).length ? onDevice : null;
    if (found) apply(found);

    if (!(await canReviewWithGemini())) {
      setScan(null);
      setScanNote(found ? 'Read on this phone. Check the details against the card.'
        : "Couldn't read this photo. Type the details in, or add a Gemini key in Settings for a second look.");
      return;
    }
    if (!askedGiftCardGeminiConsent()) {
      setScan(null);
      setConsentFor({ image, onDevice: found });
      return;
    }
    if (hasGiftCardGeminiConsent()) await runGemini(image, found);
    else {
      setScan(null);
      setScanNote(found ? 'Read on this phone. Check the details against the card.' : "Couldn't read this photo. Type the details in.");
    }
  };

  const mark = (f: VoucherField) => corrected.includes(f) && (
    <span className="text-xs" style={{ color: 'var(--accent-primary, #8b5cf6)', display: 'inline-flex', alignItems: 'center', gap: '0.2rem' }}>
      <Sparkles size={11} /> corrected
    </span>
  );

  const setDetail = (key: 'cardNumber' | 'pin', value: string) => {
    setCorrected(prev => prev.filter(f => f !== key));
    setAccount(a => ({ ...a, cardDetails: { ...a.cardDetails, [key]: value || undefined } }));
  };

  return (
    <div className="flex-col gap-3" style={{ marginTop: '1.5rem', padding: '1rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '12px' }}>
      <div className="flex justify-between row-with-action align-center" style={{ flexWrap: 'nowrap', gap: '0.75rem' }}>
        <span className="text-sm font-bold" style={{ color: 'var(--text-primary)', minWidth: 0 }}>{'🎟️ Gift Card Details'}</span>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={!!scan}
          onClick={() => fileRef.current?.click()}
          title="Scan voucher"
          aria-label="Scan voucher"
          style={{ flexShrink: 0, width: '30px', height: '30px', padding: 0, minHeight: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', color: scan ? 'var(--accent)' : 'var(--text-muted)', boxShadow: '2px 2px 0 #000' }}
        >
          <Camera size={14} />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; onPhoto(f); }}
        />
      </div>
      <p className="text-xs text-muted" style={{ margin: 0 }}>
        Take a photo of the card, or pick a screenshot of the e-voucher. It's read on this phone and not kept.
      </p>
      {scan
        ? <p className="text-xs" style={{ margin: 0, color: 'var(--text-primary)' }}>{scan === 'reading' ? 'Reading the photo…' : 'Checking the scan with Gemini…'}</p>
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
            <button type="button" className="btn btn-secondary" style={{ minHeight: 'auto', padding: '0.4rem 0.7rem' }}
              onClick={() => { setCorrected(prev => prev.filter(f => f !== 'expiry')); setAccount(a => ({ ...a, giftCardExpiry: undefined })); }}>
              Clear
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
          message="Gemini can look at the photo and correct anything the phone misread. The photo, including the card number and PIN, is sent to Google. You're asked once; change it any time in Settings → AI Features."
          confirmLabel="Use Gemini"
          cancelLabel="Phone only"
          isDanger={false}
          onConfirm={() => {
            const pending = consentFor;
            setConsentFor(null);
            setGiftCardGeminiConsent(true);
            runGemini(pending.image, pending.onDevice);
          }}
          onCancel={() => {
            const pending = consentFor;
            setConsentFor(null);
            setGiftCardGeminiConsent(false);
            setScanNote(pending.onDevice ? 'Read on this phone. Check the details against the card.' : "Couldn't read this photo. Type the details in.");
          }}
        />,
        document.body,
      )}
    </div>
  );
}
