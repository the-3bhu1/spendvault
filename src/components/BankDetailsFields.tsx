import { useState, useRef, useEffect, type Dispatch, type SetStateAction } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import type { Account, BankDetails } from '../types';

interface Props {
  account: Partial<Account>;
  setAccount: Dispatch<SetStateAction<Partial<Account>>>;
  errors: Record<string, string>;
  clearError: (key: string) => void;
  /** Shown as the holder name's placeholder: the name "Share details" falls back to. */
  profileName?: string;
  appLocked: boolean;
}

const MONO = "'Overpass Mono', monospace";
const ICON_BTN: React.CSSProperties = {
  width: '30px', height: '30px', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
  color: 'var(--text-muted)', minHeight: 'auto', boxShadow: '2px 2px 0 #000', flexShrink: 0,
};

/* A bank account's details: what someone needs to pay into it, what the bank's app asks for, and
   anything else worth keeping. Every field is optional. The MPIN is kept like a card's CVV: on this
   phone only, never in a backup.
   Like a card's Card Details, the block starts closed with a "+" when the account has none: "+"
   opens an empty draft that × walks away from, and an account with details saved opens with them
   showing and a bin to remove them. */
export default function BankDetailsFields({ account, setAccount, errors, clearError, profileName, appLocked }: Props) {
  const [showMpin, setShowMpin] = useState(false);
  /* Opened from "+" this session: × then cancels a draft rather than deleting saved details. */
  const [draftIsNew, setDraftIsNew] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const open = !!account.bankDetails;
  const bd = account.bankDetails || {};
  // Nothing typed yet is a draft whichever way it was opened (here, or "+ Details" on the tile):
  // there's nothing to delete, so its button cancels.
  const isDraft = draftIsNew || !Object.values(bd).some(Boolean);

  // Opened from the tile's "+ Details": bring the block into view rather than leave it below the fold.
  useEffect(() => {
    if (account.bankDetails && isDraft) setTimeout(() => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = () => {
    (['accountNumber', 'ifsc', 'mpin'] as const).forEach(k => { if (errors[k]) clearError(k); });
    setAccount(a => ({ ...a, bankDetails: undefined }));
    setDraftIsNew(false);
    setShowMpin(false);
  };

  const set = (key: keyof BankDetails, value: string) => {
    if (errors[key]) clearError(key);
    setAccount(a => ({ ...a, bankDetails: { ...a.bankDetails, [key]: value || undefined } }));
  };

  const field = (key: keyof BankDetails, label: string, input: React.ReactNode, hint?: string) => (
    <div className="flex-col gap-1">
      <label className="text-xs text-muted font-bold">{label}</label>
      {input}
      {errors[key] && <span className="text-xs text-danger">{errors[key]}</span>}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </div>
  );

  const inputStyle = (mono = false): React.CSSProperties => ({
    width: '100%', boxSizing: 'border-box', height: '48px',
    ...(mono ? { fontFamily: MONO, letterSpacing: '0.05em' } : {}),
  });

  return (
    <div ref={panelRef} className="flex-col gap-3" style={{ marginTop: '1.5rem', padding: '1rem', background: 'var(--bg-hover)', border: '1px solid var(--border-color)', borderRadius: '12px' }}>
      <div className="flex justify-between row-with-action align-center" style={{ flexWrap: 'nowrap', gap: '0.75rem' }}>
        <span className="text-sm font-bold" style={{ color: 'var(--text-primary)', minWidth: 0 }}>
          {'🏦\u2002Bank Details'}{!open && <span className="text-muted" style={{ fontWeight: 400 }}> (Optional)</span>}
        </span>
        {open ? (
          <button
            type="button"
            className="btn btn-secondary"
            style={{ ...ICON_BTN, color: isDraft ? 'var(--text-muted)' : 'var(--danger)' }}
            onClick={close}
            title={isDraft ? 'Cancel' : 'Remove Details'}
            aria-label={isDraft ? 'Cancel' : 'Remove Details'}
          >
            {isDraft ? <X size={14} /> : <Trash2 size={14} />}
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-secondary"
            style={ICON_BTN}
            onClick={() => {
              setAccount(a => ({ ...a, bankDetails: {} }));
              setDraftIsNew(true);
              setTimeout(() => panelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
            }}
            title="Add Details"
            aria-label="Add Details"
          >
            <Plus size={14} />
          </button>
        )}
      </div>

      {open && <>
      <p className="text-xs text-muted" style={{ margin: 0 }}>
        Fill in what you want to keep. Bank SMS that end in this account number's last digits are matched to this account.
      </p>

      {field('accountNumber', 'ACCOUNT NUMBER', (
        <input
          className={`input-field${errors.accountNumber ? ' border-danger' : ''}`}
          inputMode="numeric"
          placeholder="e.g. 50100123456789"
          value={bd.accountNumber || ''}
          onChange={e => set('accountNumber', e.target.value.replace(/\D/g, '').slice(0, 18))}
          autoComplete="off"
          style={inputStyle(true)}
        />
      ))}

      {field('ifsc', 'IFSC', (
        <input
          className={`input-field${errors.ifsc ? ' border-danger' : ''}`}
          placeholder="e.g. HDFC0001234"
          value={bd.ifsc || ''}
          onChange={e => set('ifsc', e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 11))}
          autoComplete="off"
          autoCapitalize="characters"
          style={inputStyle(true)}
        />
      ))}

      {field('customerId', 'CUSTOMER ID', (
        <input
          className="input-field"
          placeholder="Your net banking login ID"
          value={bd.customerId || ''}
          onChange={e => set('customerId', e.target.value.trim())}
          autoComplete="off"
          style={inputStyle(true)}
        />
      ))}

      {field('mpin', 'MPIN', (
        <div style={{ position: 'relative' }}>
          <input
            className={`input-field${errors.mpin ? ' border-danger' : ''}`}
            inputMode="numeric"
            placeholder="4 or 6 digits"
            type={showMpin ? 'text' : 'password'}
            value={bd.mpin || ''}
            onChange={e => set('mpin', e.target.value.replace(/\D/g, '').slice(0, 6))}
            autoComplete="off"
            style={{ ...inputStyle(true), paddingRight: '3rem', letterSpacing: '0.1em' }}
          />
          {/* Same 👁️ / 🙈 as a card's CVV. */}
          <button
            type="button"
            onClick={() => setShowMpin(v => !v)}
            title={showMpin ? 'Hide MPIN' : 'Show MPIN'}
            aria-label={showMpin ? 'Hide MPIN' : 'Show MPIN'}
            style={{ position: 'absolute', right: '0.6rem', top: '50%', transform: 'translateY(-50%)', padding: '2px', opacity: 0.5, fontSize: '0.75rem', cursor: 'pointer' }}
          >
            {showMpin ? '🙈' : '👁️'}
          </button>
        </div>
      ), "Like a card's CVV, it stays on this phone and is never put in a backup.")}

      {field('holderName', 'ACCOUNT HOLDER NAME', (
        <input
          className="input-field"
          placeholder={profileName || 'As the bank has it'}
          value={bd.holderName || ''}
          onChange={e => set('holderName', e.target.value)}
          autoComplete="off"
          style={inputStyle()}
        />
      ), profileName ? 'Left blank, your profile name is used when sharing.' : undefined)}

      {field('notes', 'OTHER DETAILS', (
        <textarea
          className="input-field"
          placeholder="Branch, UPI ID, nominee, debit card limits… anything else worth keeping"
          value={bd.notes || ''}
          onChange={e => set('notes', e.target.value)}
          rows={3}
          style={{ width: '100%', boxSizing: 'border-box', minHeight: '84px', padding: '0.75rem', resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.4 }}
        />
      ))}

      <p className="text-xs text-muted" style={{ margin: 0 }}>
        {appLocked
          ? 'Stored encrypted on your device, protected by your app PIN. Backups include everything but the MPIN. "Share details" sends only the name, account number and IFSC.'
          : 'Stored encrypted on your device. Anyone who can open this app can see them, so set an app PIN in Settings to lock it. Backups include everything but the MPIN. "Share details" sends only the name, account number and IFSC.'}
      </p>
      </>}
    </div>
  );
}
