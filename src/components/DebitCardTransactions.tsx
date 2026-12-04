import React, { useLayoutEffect, useMemo, useRef } from 'react';
import type { Account, Transaction } from '../types';
import { SectionHeading } from './TreeUi';
import { LedgerRow } from './CycleMove';

// A debit card's latest transactions, on its screen in Cards → Debit Cards: the five newest, then a
// link to the whole history in the Transactions tab, the way an asset screen ends in five rows of
// Recent Activity. The full list used to page in here, but this screen is the card's summary, and
// the ledger is where the history can be searched, filtered and edited (these rows are read-only).
//
// What counts as the card's: a LINKED card holds no money, so its purchases sit on the bank and are
// tagged with the card (paidViaCardId); those, and nothing else the bank did. A STANDALONE card
// (TIDE) is its own account, so everything on it: spends, top-ups, travel-wallet rides. Reward-ledger
// entries are left out: they are points moving, not the card being used.

/** Rows shown here; the rest are a tap away in Transactions. */
const RECENT = 5;

/** Gap kept between the empty state's box and the top of the floating nav. */
const NAV_GAP = 16;

// Stretches the empty state over the whole space between its heading and the floating nav, so its
// message sits in the middle of that space. CSS can't do it: the room left for the nav is padding
// split across three nested containers (the app's, the Cards screen's, this card screen's), none
// of them a flex column with a height to fill. So it is measured: the box grows down to just above
// the nav, and a negative bottom margin hands the padding it now covers back, so the screen's
// scroll height is unchanged and the page doesn't start to scroll.
function useFillToNav(active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const root = el?.closest('.app-root') as HTMLElement | null;
    if (!active || !el || !root) return;
    const fit = () => {
      el.style.minHeight = '';
      el.style.marginBottom = '';
      const rootTop = root.getBoundingClientRect().top;
      const top = el.getBoundingClientRect().top - rootTop + root.scrollTop;
      const natural = el.offsetHeight;
      // Everything the screen lays out below the box: padding, mostly.
      const trailing = root.scrollHeight - (top + natural);
      const navTop = (document.querySelector('.nav-links')?.getBoundingClientRect().top ?? window.innerHeight) - rootTop;
      const height = Math.max(natural, navTop - NAV_GAP - top);
      // The lowest the box can end without adding scroll, given what follows it.
      const overflow = Math.max(0, top + height + trailing - root.clientHeight);
      el.style.minHeight = `${height}px`;
      el.style.marginBottom = `${-Math.min(overflow, trailing)}px`;
    };
    fit();
    // The scroller for its own size (rotation, keyboard), and the content inside it for anything
    // above the box changing height (the card art loading, the validity block). The box's own
    // resize inside fit() lands back on the same size, so this doesn't loop.
    const ro = new ResizeObserver(fit);
    ro.observe(root);
    const content = el.closest('.main-content');
    if (content) ro.observe(content);
    window.addEventListener('resize', fit);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [active]);
  return ref;
}

export const DebitCardTransactions: React.FC<{
  card: Account;
  linked: boolean;
  transactions: Transaction[];
  /** Opens the Transactions tab filtered to this card. */
  onViewAll?: () => void;
}> = ({ card, linked, transactions, onViewAll }) => {
  const rows = useMemo(() =>
    transactions
      .filter(t => (linked ? t.paidViaCardId === card.id : t.accountId === card.id) && !t.isRewardTransaction)
      .sort((a, b) => b.date.localeCompare(a.date) || (a.order ?? 0) - (b.order ?? 0)),
  [transactions, card.id, linked]);

  // What the link will open, counted the way the Transactions filter counts it: the account filter
  // matches the card as an account or as the card a purchase was paid with, and the ledger skips
  // zero-amount rows. It keeps a standalone card's reward entries, which this list leaves out, so the
  // number has to come from there rather than from `rows`, or the link would promise the wrong count.
  const ledgerCount = useMemo(() =>
    transactions.filter(t => (t.accountId === card.id || t.paidViaCardId === card.id) && t.amount > 0).length,
  [transactions, card.id]);

  const emptyRef = useFillToNav(rows.length === 0);
  const shown = rows.slice(0, RECENT);

  return (
    <div style={{ marginTop: '1.75rem' }}>
      {/* No count: it only restated the rows below it, and the link carries the full number. */}
      <SectionHeading label="Recent Activity" count={null} marginBottom="0.4rem" />
      {rows.length === 0 ? (
        <div
          ref={emptyRef}
          className="text-mono uppercase"
          style={{ fontSize: '0.6rem', letterSpacing: '1px', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}
        >
          {linked ? 'Nothing logged with this card yet' : 'Nothing logged on this card yet'}
        </div>
      ) : (
        <>
          {shown.map((tx, i) => <LedgerRow key={tx.id} tx={tx} index={i} />)}
          {/* Only when the ledger holds more than what is shown here. */}
          {onViewAll && ledgerCount > shown.length && (
            <div className="flex justify-center" style={{ paddingTop: '0.75rem' }}>
              <button
                onClick={onViewAll}
                // No bottom padding: the link is the screen's last line, and the page's own bottom gap
                // is what should separate it from the nav.
                style={{ color: 'var(--accent)', fontSize: '0.85rem', fontWeight: 600, textDecoration: 'underline', opacity: 0.9, cursor: 'pointer', padding: '0.5rem 1rem 0' }}
              >
                View all {ledgerCount} in Transactions
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
