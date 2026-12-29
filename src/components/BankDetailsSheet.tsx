import { useRef } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { Share2, X } from 'lucide-react';
import type { Account } from '../types';
import { copyToClipboard, showToast } from './ViewCardOverlay';
import { DetailRow, inFours } from './DetailRow';
import { bankShareText } from '../services/bankDetails';
import { useSecureScreen } from '../hooks/useSecureScreen';
import { useBackClose } from '../hooks/useBackClose';

/** A bank account's saved details, each copyable, with the MPIN behind an eye. "Share details" sends
 *  only what a payer needs: the name, account number and IFSC. */
export function BankDetailsSheet({ account, profileName, onClose }: { account: Account; profileName?: string; onClose: () => void }) {
  useSecureScreen();
  useBackClose(onClose);
  const sharingRef = useRef(false);
  const bd = account.bankDetails || {};
  const shareText = bankShareText(account, profileName);
  const holder = bd.holderName || profileName;

  const share = async () => {
    if (!shareText || sharingRef.current) return;
    sharingRef.current = true;
    try {
      const copied = await copyToClipboard(shareText);
      if (copied) showToast('Account details copied');
      if (Capacitor.isNativePlatform()) {
        await Share.share({ title: 'Bank account details', text: shareText, dialogTitle: 'Share account details' });
      } else if (navigator.share) {
        await navigator.share({ title: 'Bank account details', text: shareText });
      } else if (!copied) {
        showToast('Could not share or copy the details');
      }
    } catch (err) {
      // Closing the share sheet without picking an app isn't a failure.
      const error = err as Error;
      const msg = String(error?.message ?? err).toLowerCase();
      if (error?.name === 'AbortError' || msg.includes('cancel') || msg.includes('abort')) return;
      console.error('Share bank details failed', err);
    } finally {
      sharingRef.current = false;
    }
  };

  return createPortal(
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 9999 }}>
      <div className="modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '420px' }}>
        <div className="modal-header">
          <h3 style={{ margin: 0 }}>{`🏦\u2002${account.name}`}</h3>
          <button className="btn btn-secondary" style={{ minHeight: 'auto', padding: '0.35rem', display: 'flex' }} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body flex-col gap-4" style={{ padding: '1rem 1.5rem 1.5rem' }}>
          {holder && <DetailRow label="ACCOUNT HOLDER" toastLabel="Name" value={holder} mono={false} />}
          {bd.accountNumber && <DetailRow label="ACCOUNT NUMBER" toastLabel="Account number" value={bd.accountNumber} shown={inFours(bd.accountNumber)} />}
          {bd.ifsc && <DetailRow label="IFSC" value={bd.ifsc} />}
          {bd.customerId && <DetailRow label="CUSTOMER ID" toastLabel="Customer ID" value={bd.customerId} />}
          {bd.mpin && <DetailRow label="MPIN" value={bd.mpin} secret />}
          {bd.notes && <DetailRow label="OTHER DETAILS" toastLabel="Details" value={bd.notes} mono={false} />}
          {shareText && (
            <div className="flex-col gap-2">
              <button
                className="btn btn-primary flex align-center justify-center gap-2"
                style={{ fontSize: '0.75rem', padding: '0.6rem 1rem', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700 }}
                onClick={share}
              >
                <Share2 size={14} />
                <span>Share details</span>
              </button>
              <span className="text-xs text-muted" style={{ textAlign: 'center' }}>Shares the name, account number and IFSC only.</span>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
