import React, { useEffect, useMemo, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import type { Account, Transaction } from '../types';
import { formatCurrency } from '../utils';
import { SectionHeading } from './TreeUi';
import { LedgerRow } from './CycleMove';

// A debit card's own transactions, on its screen in Cards → Debit Cards, newest first and headed by
// month.
//
// What counts as the card's: a LINKED card holds no money, so its purchases sit on the bank and are
// tagged with the card (paidViaCardId); those, and nothing else the bank did. A STANDALONE card
// (TIDE) is its own account, so everything on it: spends, top-ups, travel-wallet rides. Reward-ledger
// entries are left out: they are points moving, not the card being used.

/** Rows shown at first, and added each time the list's end scrolls near. */
const PAGE = 10;

export const DebitCardTransactions: React.FC<{
  card: Account;
  linked: boolean;
  transactions: Transaction[];
}> = ({ card, linked, transactions }) => {
  const [count, setCount] = useState(PAGE);

  const rows = useMemo(() =>
    transactions
      .filter(t => (linked ? t.paidViaCardId === card.id : t.accountId === card.id) && !t.isRewardTransaction)
      .sort((a, b) => b.date.localeCompare(a.date) || (a.order ?? 0) - (b.order ?? 0)),
  [transactions, card.id, linked]);

  const shown = rows.slice(0, count);
  const hasMore = count < rows.length;

  // Loads the next page as the end of the list comes near, so a card with years of rows opens as fast
  // as one with a handful. The viewport is the observer's root: the page scrolls inside .app-root,
  // and an element clipped by that is out of the viewport too. The margin starts the next page a
  // little before the end shows, so steady scrolling never hits the bottom.
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const end = endRef.current;
    if (!end || !hasMore) return;
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) setCount(c => c + PAGE);
    }, { rootMargin: '0px 0px 300px 0px' });
    io.observe(end);
    return () => io.disconnect();
  }, [hasMore, count]);

  // Month headings carry the month's net through the card, so a scroll down reads like statements.
  const monthNet = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of rows) {
      const key = t.date.slice(0, 7);
      m.set(key, (m.get(key) ?? 0) + (t.type === 'debit' ? t.amount : -t.amount));
    }
    return m;
  }, [rows]);

  return (
    <div style={{ marginTop: '1.75rem' }}>
      <SectionHeading label="Transactions" count={rows.length} marginBottom="0.4rem" />
      {rows.length === 0 ? (
        <div className="text-mono uppercase" style={{ fontSize: '0.6rem', letterSpacing: '1px', color: 'var(--text-secondary)' }}>
          {linked ? 'Nothing logged with this card yet' : 'Nothing logged on this card yet'}
        </div>
      ) : (
        <>
          {shown.map((tx, i) => {
            const month = tx.date.slice(0, 7);
            const newMonth = i === 0 || shown[i - 1].date.slice(0, 7) !== month;
            return (
              <React.Fragment key={tx.id}>
                {newMonth && (
                  <div
                    className="flex justify-between align-center text-mono uppercase"
                    style={{ fontSize: '0.6rem', letterSpacing: '1px', color: 'var(--text-secondary)', marginTop: i === 0 ? '0.4rem' : '1.1rem' }}
                  >
                    <span>{format(parseISO(`${month}-01`), 'MMMM yyyy')}</span>
                    <span>{formatCurrency(monthNet.get(month) ?? 0)}</span>
                  </div>
                )}
                {/* Staggered per page, so each newly loaded ten fades in from its own first row. */}
                <LedgerRow tx={tx} index={i % PAGE} />
              </React.Fragment>
            );
          })}
          {hasMore ? (
            <div ref={endRef} aria-hidden style={{ height: 1 }} />
          ) : rows.length > PAGE && (
            <div className="text-mono uppercase" style={{ fontSize: '0.58rem', letterSpacing: '1px', color: 'var(--text-secondary)', textAlign: 'center', marginTop: '1rem', opacity: 0.7 }}>
              All {rows.length} transactions
            </div>
          )}
        </>
      )}
    </div>
  );
};
