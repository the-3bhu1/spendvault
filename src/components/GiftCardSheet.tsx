import { createPortal } from 'react-dom';
import { format, parseISO } from 'date-fns';
import { ExternalLink, X } from 'lucide-react';
import type { Account } from '../types';
import { copyToClipboard, showToast } from './ViewCardOverlay';
import { DetailRow, inFours } from './DetailRow';
import { giftCardBalanceHref, giftCardDaysLeft, giftCardNumberLabel } from '../services/GiftCardService';
import { useBackClose } from '../hooks/useBackClose';

/** "Check balance": an ordinary link, so the phone opens it in the browser. The number goes to the
 *  clipboard on the way out, to paste into the brand's form. */
export function CheckBalanceLink({ account, style }: { account: Account; style?: React.CSSProperties }) {
  return (
    <a
      href={giftCardBalanceHref(account)}
      target="_blank"
      rel="noopener noreferrer"
      className="btn btn-secondary flex align-center gap-2"
      style={{ fontSize: '0.7rem', padding: '0.4rem 0.8rem', textTransform: 'uppercase', letterSpacing: '1px', fontWeight: 700, textDecoration: 'none', ...style }}
      onClick={() => {
        const number = account.cardDetails?.cardNumber;
        if (number) {
          void copyToClipboard(number);
          showToast(`${giftCardNumberLabel(number)} copied`);
        }
      }}
    >
      <ExternalLink size={14} />
      <span>Check balance</span>
    </a>
  );
}

/** A gift card at the till: its number and PIN, large, each copyable. */
export function GiftCardSheet({ account, balance, onClose }: { account: Account; balance: string; onClose: () => void }) {
  useBackClose(onClose);
  const cd = account.cardDetails || {};
  const days = giftCardDaysLeft(account);

  return createPortal(
    <div className="modal-overlay" onClick={onClose} style={{ zIndex: 9999 }}>
      <div className="modal-content" onClick={e => e.stopPropagation()} style={{ maxWidth: '420px' }}>
        <div className="modal-header">
          <h3 style={{ margin: 0 }}>{`🎟️ ${account.name}`}</h3>
          <button className="btn btn-secondary" style={{ minHeight: 'auto', padding: '0.35rem', display: 'flex' }} onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body flex-col gap-4" style={{ padding: '1rem 1.5rem 1.5rem' }}>
          <div className="flex justify-between row-with-action align-center">
            <span className="text-mono text-muted" style={{ fontSize: '10px', letterSpacing: '1px' }}>BALANCE</span>
            <span className="text-serif" style={{ fontSize: '1.4rem', color: 'var(--accent)' }}>{balance}</span>
          </div>
          {cd.cardNumber && (
            <DetailRow
              label={giftCardNumberLabel(cd.cardNumber).toUpperCase()}
              toastLabel={giftCardNumberLabel(cd.cardNumber)}
              value={cd.cardNumber}
              shown={inFours(cd.cardNumber)}
            />
          )}
          {cd.pin && <DetailRow label="PIN" value={cd.pin} secret />}
          {account.giftCardExpiry && (
            <div className="flex justify-between row-with-action align-center">
              <span className="text-mono text-muted" style={{ fontSize: '10px', letterSpacing: '1px' }}>VALID TILL</span>
              <span style={{ color: days !== null && days < 0 ? 'var(--danger)' : 'var(--text-primary)' }}>
                {format(parseISO(account.giftCardExpiry), 'd MMM yyyy')}{days !== null && days < 0 ? ' (expired)' : ''}
              </span>
            </div>
          )}
          <CheckBalanceLink account={account} style={{ alignSelf: 'flex-start' }} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
