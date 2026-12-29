import { useState } from 'react';
import { format, addMonths } from 'date-fns';
import { useFinance } from '../FinanceContext';
import { formatCurrency, generateId, formatDateString, getAppliedBillingCycle, getBillingCycleDates, formatBillingCycleRange, linkedBankOf } from '../utils';
import type { Account, CashbackStatement, Transaction } from '../types';
import { buildRewardRows, getRewardUnit, type RewardRow as StatementRow } from '../services/RewardsService';
import { Info, Pencil, Check, X, ChevronDown, RotateCcw, Calendar } from 'lucide-react';
import { CustomPicker } from './CustomPicker';
import { NumericInput } from './NumericInput';
import { useBackClose } from '../hooks/useBackClose';

/**
 * `showAll` / `onShowAllChange` make the credited-cycles filter a CONTROLLED value. The Rewards hero
 * in the Cards tree leads with a different figure depending on which way it is set, so the state has
 * to live above both — but this screen still stands alone, and there it owns the state itself. Hence
 * the pair being optional rather than required: pass both to drive it, pass neither to let it drive
 * itself.
 */
export default function Cashback({ embedded = false, showAll, onShowAllChange }: {
  embedded?: boolean;
  showAll?: boolean;
  onShowAllChange?: (v: boolean) => void;
}) {
  const { data, addTransaction, updateCashbackStatement, deleteTransaction, updateTransaction } = useFinance();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingValue, setEditingValue] = useState<number>(0);
  const [selectedTx, setSelectedTx] = useState<Transaction | null>(null);
  const [confirmingStatement, setConfirmingStatement] = useState<{ txId: string, expected: number, prevId: string | null, accountId: string } | null>(null);
  const [depositAccountId, setDepositAccountId] = useState('');
  const [ownShowCredited, setOwnShowCredited] = useState(false);
  const showCreditedCycles = showAll ?? ownShowCredited;
  const setShowCreditedCycles = onShowAllChange ?? setOwnShowCredited;
  // Bulk "Confirm All" for a cycle group whose account needs a manual deposit target.
  const [bulkConfirm, setBulkConfirm] = useState<{ sts: StatementRow[]; accountId: string } | null>(null);
  const [bulkDepositAccountId, setBulkDepositAccountId] = useState('');
  useBackClose(() => setSelectedTx(null), !!selectedTx);
  useBackClose(() => setConfirmingStatement(null), !!confirmingStatement);
  useBackClose(() => setBulkConfirm(null), !!bulkConfirm);

  const getRewardUnitAndRate = (account: Account | undefined) => getRewardUnit(account, data.accounts);

  const formatCashback = (value: number, account: Account | undefined) => {
    const { unit } = getRewardUnitAndRate(account);
    if (unit) {
      return `${Math.round(value * 100) / 100} ${unit.toLowerCase()}`;
    }
    return formatCurrency(value);
  };

  // Takes the whole transaction, not just its date, so it reads the BILLED cycle rather than the
  // dated one — a spend moved between statements (long-press on the statement screen) groups here
  // under the statement that actually bills it. Cashback is earned on what a statement bills, so
  // the vault and the statement have to name the same cycle for the same spend, or the card's own
  // two screens disagree about which month a purchase belongs to.
  const getBillingCycleLabel = (tx: Transaction, statementDay?: number) => {
    if (!statementDay) {
      const d = new Date(tx.date);
      return d.toLocaleString('default', { month: 'long', year: 'numeric' });
    }
    return formatBillingCycleRange(getAppliedBillingCycle(tx, statementDay), statementDay);
  };

  // The year a cycle FILES under for the year picker: the year its statement closes in, not the year
  // its spends started in. A Dec–Jan cycle is a January statement, and the row's own label already
  // prints that close date, so filing it under the close year is what makes the picker agree with
  // what you read on the row.
  const getCycleYear = (tx: Transaction, statementDay?: number) => {
    if (!statementDay) return new Date(tx.date).getFullYear();
    const { endDate } = getBillingCycleDates(getAppliedBillingCycle(tx, statementDay), statementDay);
    return endDate.getFullYear();
  };

  const statements = buildRewardRows(data.transactions, data.accounts, data.cashbackStatements);

  const ledgerIdOf = (accountId: string) =>
    linkedBankOf(data.accounts.find(a => a.id === accountId), data.accounts)?.id ?? accountId;

  const consolidateCycleGroup = (accId: string, sts: StatementRow[]) => {
    const confirmedSts = sts.filter(s => s.confirmed);
    const allStIds = sts.map(s => s.transaction.id);
    const accLedgerId = ledgerIdOf(accId);

    // If no items confirmed, we still need to delete any existing consolidated tx
    if (confirmedSts.length === 0) {
      const existingTxs = data.transactions.filter(t =>
        (t.accountId === accId || t.accountId === accLedgerId) &&
        t.type === 'credit' &&
        t.category === 'Cashback' &&
        t.linkedTransactionIds?.some(id => allStIds.includes(id))
      );
      existingTxs.forEach(t => deleteTransaction(t.id));
      return;
    }

    const first = confirmedSts[0];
    const acc = first.account;
    const isInternalRewards = !!(acc?.isCashbackEnabled && acc?.rewardType === 'points');
    if (isInternalRewards) {
      const legacyTxs = data.transactions.filter(t =>
        (t.accountId === accId || t.accountId === accLedgerId) &&
        t.type === 'credit' &&
        t.category === 'Cashback' &&
        t.linkedTransactionIds?.some(id => allStIds.includes(id))
      );
      legacyTxs.forEach(t => deleteTransaction(t.id));
      return;
    }
    const isCC = acc?.type === 'credit_card';

    const depositAccountId = acc?.cashbackDestinationAccountId || (isCC ? accId : (first.realizedIntoAccountId || accId));
    const isStatementCredit = depositAccountId === accId;
    const finalDepositAccountId = ledgerIdOf(depositAccountId);

    // Determine target date and description
    let targetDate = format(new Date(), 'yyyy-MM-dd');
    let consolidatedDescription = isCC ? 'Consolidated Cashback' : 'Cashback realized';

    if (acc?.name?.toLowerCase().includes('tide')) {
      const txDate = new Date(first.transaction.date);
      consolidatedDescription = `${format(txDate, "MMM ''yy")} Real Cashback`;
    }

    if (isCC && acc.statementDay && isStatementCredit) {
      // The BILLED cycle, matching how the group was bucketed above: a spend moved to the next
      // statement earns its cashback on that statement, so the credit is dated off that cycle's
      // close rather than the one the spend's own date falls in.
      const originalCycle = getAppliedBillingCycle(first.transaction, acc.statementDay);
      const { endDate } = getBillingCycleDates(originalCycle, acc.statementDay);

      if (acc.cashbackCreditCycle === 'same_cycle') {
        targetDate = format(endDate, 'yyyy-MM-dd');
        consolidatedDescription = 'Cashback from current cycle';
      } else {
        const nextCycleDate = addMonths(endDate, 1);
        targetDate = format(nextCycleDate, 'yyyy-MM-dd');
        consolidatedDescription = 'Cashback from previous cycle';
      }
    }

    const totalRealized = confirmedSts.reduce((sum, s) => sum + s.realized, 0);
    const allLinkedIds = confirmedSts.map(s => s.transaction.id);

    // Find ALL existing transactions in the ledger that are linked to ANY of these confirmed cashbacks
    const existingRelatedTxs = data.transactions.filter(t =>
      (t.accountId === finalDepositAccountId || t.accountId === depositAccountId) &&
      t.type === 'credit' &&
      t.category === 'Cashback' &&
      (
        t.linkedTransactionIds?.some(id => allLinkedIds.includes(id)) ||
        (t.date === targetDate && (
          t.description === 'Cashback from current cycle' ||
          t.description === 'Cashback from previous cycle' ||
          t.description === 'Consolidated Cashback'
        ))
      )
    );

    const destAcc = data.accounts.find(a => a.id === finalDepositAccountId);
    const { unit: cardUnit, rate: cardRate } = getRewardUnitAndRate(acc);
    const convertValue = (val: number) => {
      if (cardUnit) {
        if (destAcc?.type !== 'rewards') {
          return val / cardRate;
        }
        return val;
      } else {
        if (destAcc?.type === 'rewards') {
          const destRate = destAcc.pointsConversionRate || 1;
          return val * destRate;
        }
        return val;
      }
    };

    const mainAmount = convertValue(totalRealized);

    if (existingRelatedTxs.length > 0) {
      const [mainTx, ...toDelete] = existingRelatedTxs;
      toDelete.forEach(t => deleteTransaction(t.id));

      const otherGroupIds = (mainTx.linkedTransactionIds || []).filter(id => !allStIds.includes(id));
      const combinedIds = Array.from(new Set([...otherGroupIds, ...allLinkedIds]));

      // Calculate the portion of the existing transaction that belongs to OTHER groups
      const totalForOtherGroups = data.cashbackStatements
        ? data.cashbackStatements
          .filter(s => s.confirmed && otherGroupIds.includes(s.billingCycleYearMonth))
          .reduce((sum, s) => sum + s.realized, 0)
        : 0;

      // The new total is the sum of the current group's total + the other groups' share
      // If the transaction was found via date/description but had NO linked IDs, 
      // we preserve its full amount as a "manual" entry.
      const belongsToAnyGroup = (mainTx.linkedTransactionIds || []).length > 0;
      const isInternalRewards = !!(destAcc?.isCashbackEnabled && destAcc?.rewardType === 'points');
      const newAmount = belongsToAnyGroup 
        ? convertValue(totalForOtherGroups + totalRealized)
        : (mainTx.amount || 0) + mainAmount;

      if (newAmount > 0) {
        updateTransaction({
          ...mainTx,
          date: targetDate,
          amount: newAmount,
          description: consolidatedDescription,
          isRewardTransaction: isInternalRewards,
          linkedTransactionIds: combinedIds
        });
      } else {
        deleteTransaction(mainTx.id);
      }
    } else if (mainAmount > 0) {
      const isInternalRewards = !!(destAcc?.isCashbackEnabled && destAcc?.rewardType === 'points');
      addTransaction({
        id: generateId(),
        date: targetDate,
        description: consolidatedDescription,
        accountId: depositAccountId,
        type: 'credit',
        amount: mainAmount,
        category: 'Cashback',
        isRecurring: false,
        isRewardTransaction: isInternalRewards,
        linkedTransactionIds: allLinkedIds
      });
    }
  };

  const handleConfirmAction = () => {
    if (!confirmingStatement) return;
    const { txId, expected, prevId, accountId } = confirmingStatement;
    const acc = data.accounts.find(a => a.id === accountId);
    const isCC = acc?.type === 'credit_card';
    const isAutomatic = isCC || acc?.type === 'bank_account' || acc?.type === 'debit_card' || !!acc?.cashbackDestinationAccountId;

    if (!isAutomatic && !depositAccountId) return;

    const realized = editingId === txId ? editingValue : expected;
    if (isNaN(realized)) return;
    const st = statements[txId];
    const finalDepositAccountId = acc?.cashbackDestinationAccountId || (isAutomatic ? accountId : depositAccountId);

    const statement: CashbackStatement = {
      id: prevId || generateId(),
      accountId: accountId,
      billingCycleYearMonth: txId,
      expected,
      realized,
      confirmed: true,
      realizedIntoAccountId: finalDepositAccountId
    };

    updateCashbackStatement(statement);

    // After updating the statement, we trigger the consolidation for the entire group
    // We pass the current cycle's statements to ensure we merge everything correctly
    const cycleLabel = getBillingCycleLabel(st.transaction, st.account.statementDay);
    const accKey = `${st.account.name} — ${cycleLabel}`;

    // Prepare the list for consolidation (including the fresh update)
    const currentGroupSts = groupedStatements[accKey] || [];
    const updatedGroupSts = currentGroupSts.map(gs =>
      gs.transaction.id === txId ? { ...gs, confirmed: true, realized, realizedIntoAccountId: finalDepositAccountId } : gs
    );

    consolidateCycleGroup(accountId, updatedGroupSts);

    setConfirmingStatement(null);
    setDepositAccountId('');
    setEditingId(null);
  };

  // Confirm every pending statement in a cycle group at its expected amount, then consolidate once.
  // Mirrors handleConfirmAction's per-item logic but applied across the whole group in one pass.
  // `depositAccountId` is only used for non-automatic accounts (rewards/e_wallet with no auto target).
  const applyConfirmAll = (sts: StatementRow[], depositAccountId?: string) => {
    const pending = sts.filter(s => !s.confirmed);
    if (!pending.length) return;
    const account = pending[0].account;
    const isCC = account?.type === 'credit_card';
    const isAutomatic = isCC || account?.type === 'bank_account' || account?.type === 'debit_card' || !!account?.cashbackDestinationAccountId;
    const finalDepositAccountId = account?.cashbackDestinationAccountId || (isAutomatic ? account.id : depositAccountId);
    if (!finalDepositAccountId) return;

    pending.forEach(st => {
      updateCashbackStatement({
        id: st.statementId || generateId(),
        accountId: account.id,
        billingCycleYearMonth: st.transaction.id,
        expected: st.expected,
        realized: st.expected,
        confirmed: true,
        realizedIntoAccountId: finalDepositAccountId
      });
    });

    const pendingIds = new Set(pending.map(p => p.transaction.id));
    const updatedGroupSts = sts.map(gs =>
      pendingIds.has(gs.transaction.id)
        ? { ...gs, confirmed: true, realized: gs.expected, realizedIntoAccountId: finalDepositAccountId }
        : gs
    );
    consolidateCycleGroup(account.id, updatedGroupSts);
  };

  const handleConfirmAllClick = (sts: StatementRow[]) => {
    const pending = sts.filter(s => !s.confirmed);
    if (!pending.length) return;
    const account = pending[0].account;
    const isCC = account?.type === 'credit_card';
    const isAutomatic = isCC || account?.type === 'bank_account' || account?.type === 'debit_card' || !!account?.cashbackDestinationAccountId;
    if (isAutomatic) {
      applyConfirmAll(pending);
    } else {
      // Needs a manual deposit target — ask once, then apply to all.
      setBulkDepositAccountId('');
      setBulkConfirm({ sts: pending, accountId: account.id });
    }
  };

  const handleBulkConfirmAction = () => {
    if (!bulkConfirm) return;
    applyConfirmAll(bulkConfirm.sts, bulkDepositAccountId);
    setBulkConfirm(null);
    setBulkDepositAccountId('');
  };

  const handleUndoConfirmation = (txId: string) => {
    const st = statements[txId];
    if (!st || !st.statementId) return;

    const originalSt = data.cashbackStatements?.find(s => s.id === st.statementId);
    if (!originalSt) return;

    const updatedStatement: CashbackStatement = {
      ...originalSt,
      confirmed: false,
      realized: 0
    };

    updateCashbackStatement(updatedStatement);

    // Recalculate consolidation for this group
    const cycleLabel = getBillingCycleLabel(st.transaction, st.account.statementDay);
    const accKey = `${st.account.name} — ${cycleLabel}`;
    const currentGroupSts = groupedStatements[accKey] || [];
    const updatedGroupSts = currentGroupSts.map(gs =>
      gs.transaction.id === txId ? { ...gs, confirmed: false, realized: 0 } : gs
    );

    consolidateCycleGroup(st.account.id, updatedGroupSts);
  };

  const statementArray = Object.keys(statements).map(key => statements[key]).sort((a, b) =>
    new Date(b.transaction.date).getTime() - new Date(a.transaction.date).getTime()
  );

  const groupedStatements = statementArray.reduce((acc, st) => {
    const cycleLabel = getBillingCycleLabel(st.transaction, st.account.statementDay);
    const accKey = `${st.account.name} — ${cycleLabel}`;
    if (!acc[accKey]) acc[accKey] = [];
    acc[accKey].push(st);
    return acc;
  }, {} as Record<string, typeof statementArray>);

  // Which year each cycle group belongs to, and the set of years the vault actually holds. Keyed by
  // the same accKey the groups are, so the year filter below is a lookup rather than a re-derivation.
  const groupYears = Object.entries(groupedStatements).reduce((acc, [accKey, sts]) => {
    acc[accKey] = getCycleYear(sts[0].transaction, sts[0].account.statementDay);
    return acc;
  }, {} as Record<string, number>);
  const availableYears = [...new Set(Object.values(groupYears))].sort((a, b) => b - a);

  // SHOWING ALL lists every cycle a card has ever earned on, and once that crosses a year boundary
  // the list is long enough that "which year am I looking at" stops being obvious from the rows
  // alone. FILTER: PENDING never needs this — pending work is short and current — so the picker only
  // exists in the SHOWING ALL row, and 'all' keeps the old undivided behaviour as the default.
  const [selectedYear, setSelectedYear] = useState<string>('all');
  const activeYear = showCreditedCycles ? selectedYear : 'all';

  // Cycle-level accordion, kept in TWO independent maps — one per filter — because the two filters
  // want opposite defaults and a single map let one leak into the other. FILTER: PENDING opens every
  // cycle it lists (there are few, and all of them want acting on); SHOWING ALL closes every cycle
  // (it lists a card's whole history). Sharing one map meant expanding a cycle in one view silently
  // rewrote the other view's default for that cycle, so cycles arrived open in SHOWING ALL and
  // closed in FILTER: PENDING purely because of what had been touched in the other one. A manual
  // toggle now only ever moves the view you made it in.
  const [collapsedGroups, setCollapsedGroups] = useState<{ pending: Record<string, boolean>; all: Record<string, boolean> }>({ pending: {}, all: {} });
  const collapseScope = showCreditedCycles ? 'all' : 'pending';

  const toggleGroup = (name: string, currentCollapsed: boolean) => {
    setCollapsedGroups(prev => ({ ...prev, [collapseScope]: { ...prev[collapseScope], [name]: !currentCollapsed } }));
  };

  // Card-level accordion (used only in "Showing All"): each card collapses to just its name so the
  // list of cards stays short as cycles accumulate month over month. Collapsed by default.
  const [collapsedCards, setCollapsedCards] = useState<Record<string, boolean>>({});
  const toggleCard = (name: string, currentCollapsed: boolean) => {
    setCollapsedCards(prev => ({ ...prev, [name]: !currentCollapsed }));
  };

  const [consolidatedFeedback, setConsolidatedFeedback] = useState<string[]>([]);

  const handleConsolidateClick = (accKey: string, accId: string, sts: StatementRow[]) => {
    consolidateCycleGroup(accId, sts);
    setConsolidatedFeedback(prev => [...prev, accKey]);
    setTimeout(() => {
      setConsolidatedFeedback(prev => prev.filter(k => k !== accKey));
    }, 2000);
  };

  const sortedEntries = Object.entries(groupedStatements).sort((a, b) => {
    const accountNameA = a[0].split(' — ')[0];
    const accountNameB = b[0].split(' — ')[0];
    if (accountNameA !== accountNameB) {
      return accountNameA.localeCompare(accountNameB);
    }
    const maxDateA = Math.max(...a[1].map(st => new Date(st.transaction.date).getTime()));
    const maxDateB = Math.max(...b[1].map(st => new Date(st.transaction.date).getTime()));
    return maxDateB - maxDateA;
  });

  const cardsData: { cardName: string; cycles: Array<{ accKey: string; sts: StatementRow[] }> }[] = [];
  sortedEntries.forEach(([accKey, sts]) => {
    const isFullyCredited = sts.every(st => st.confirmed);
    if (!showCreditedCycles && isFullyCredited) return;
    if (activeYear !== 'all' && String(groupYears[accKey]) !== activeYear) return;

    const cardName = accKey.split(' — ')[0];
    const lastCard = cardsData[cardsData.length - 1];
    if (lastCard && lastCard.cardName === cardName) {
      lastCard.cycles.push({ accKey, sts });
    } else {
      cardsData.push({ cardName, cycles: [{ accKey, sts }] });
    }
  });

  return (
    <div className="flex-col gap-6 cashback-tab-root" style={{ maxWidth: '600px', margin: '0 auto', width: '100%' }}>
      {/* `embedded`: this screen also renders as Rewards inside the Cards tree, which puts an
          illustrated hero directly above it saying "<Name>'s Rewards". A second title under that read
          as two screens stacked — hence the title dropping out, while the controls row below stays.
          The controls row reads filter-on-the-left, scope-on-the-right: the filter button says WHAT
          is listed, the year picker says HOW MUCH of it, so they take opposite ends rather than
          crowding one. */}
      <div className="flex-col gap-3">
        {!embedded && (
          <h2 className="text-mono" style={{ fontSize: '1.5rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '1px', margin: 0 }}>cashback vault</h2>
        )}
        {statementArray.length > 0 && (
          <div className="flex align-center justify-between gap-4">
            <button
              className="btn flex align-center gap-1 text-mono text-xs"
              style={{
                height: '32px',
                minHeight: 'auto',
                padding: '0 0.75rem',
                borderRadius: '20px',
                border: '2px solid var(--border-color)',
                boxShadow: '2px 2px 0 var(--border-color)',
                background: showCreditedCycles ? 'var(--accent)' : 'var(--bg-hover)',
                color: showCreditedCycles ? '#fff' : 'var(--text-secondary)',
                fontWeight: 800,
                flexShrink: 0
              }}
              onClick={() => setShowCreditedCycles(!showCreditedCycles)}
            >
              {showCreditedCycles ? '👁️ SHOWING ALL' : 'FILTER: PENDING'}
            </button>
            {showCreditedCycles && availableYears.length > 0 && (
              <div style={{ width: '150px', flexShrink: 0 }}>
                <CustomPicker
                  label="Select Year"
                  hideLabel={true}
                  value={selectedYear}
                  options={[
                    { id: 'all', name: 'All Years', triggerName: 'All Years' },
                    ...availableYears.map(y => ({ id: String(y), name: String(y), triggerName: String(y) }))
                  ]}
                  onChange={setSelectedYear}
                  iconGetter={() => <Calendar size={18} />}
                  allowTextWrap={false}
                />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex-col gap-6 mt-4">
        <p className="text-mono text-xs text-muted" style={{ padding: '0 0.5rem', opacity: 0.6 }}>
          EXPECTED CASHBACK IS TRACKED FOR QUALIFYING TRANSACTIONS. CONFIRM REALIZED AMOUNTS ONCE CREDITED.
        </p>

        {statementArray.length === 0 ? (
          <p className="text-center text-muted p-4">No individual cashback transactions tracked yet.</p>
        ) : cardsData.length === 0 && activeYear !== 'all' ? (
          /* An empty list under a year filter is the filter's doing, not a milestone — saying
             "all credited" here would congratulate you for a year you simply have no cycles in. */
          <div className="text-center p-6 card flex-col align-center gap-3" style={{ background: 'var(--bg-hover)', border: '1px dashed var(--border-color)', borderRadius: '12px' }}>
            <span style={{ fontSize: '2rem' }}>🗓️</span>
            <p className="text-muted text-sm font-bold" style={{ margin: 0 }}>No reward cycles in {activeYear}.</p>
            <button
              className="btn btn-secondary text-mono text-xs"
              style={{
                height: '32px',
                minHeight: 'auto',
                padding: '0 0.75rem',
                borderRadius: '20px',
                border: '2px solid var(--border-color)',
                boxShadow: '2px 2px 0 var(--border-color)',
                background: 'var(--bg-card)',
                color: 'var(--text-primary)',
                fontWeight: 800
              }}
              onClick={() => setSelectedYear('all')}
            >
              SHOW ALL YEARS
            </button>
          </div>
        ) : cardsData.length === 0 ? (
          <div className="text-center p-6 card flex-col align-center gap-3" style={{ background: 'var(--bg-hover)', border: '1px dashed var(--border-color)', borderRadius: '12px' }}>
            <span style={{ fontSize: '2rem' }}>🎉</span>
            <p className="text-muted text-sm font-bold" style={{ margin: 0 }}>All cashback has been fully credited & confirmed!</p>
            <button
              className="btn btn-secondary text-mono text-xs"
              style={{
                height: '32px',
                minHeight: 'auto',
                padding: '0 0.75rem',
                borderRadius: '20px',
                border: '2px solid var(--border-color)',
                boxShadow: '2px 2px 0 var(--border-color)',
                background: 'var(--bg-card)',
                color: 'var(--text-primary)',
                fontWeight: 800
              }}
              onClick={() => setShowCreditedCycles(true)}
            >
              VIEW CREDITED HISTORY
            </button>
          </div>
        ) : (
          <div className="flex-col gap-6">
            {cardsData.map((card) => {
              // In "Showing All", cards start collapsed to just their name (tap to reveal cycles).
              // In the pending filter, keep cycles visible — there are far fewer of them.
              const cardCollapsed = showCreditedCycles
                ? (collapsedCards[card.cardName] !== undefined ? collapsedCards[card.cardName] : true)
                : false;
              const cardAccount = card.cycles[0]?.sts[0]?.account;
              const cardTotal = card.cycles.reduce(
                (sum, cyc) => sum + cyc.sts.reduce((a, st) => a + (st.confirmed ? st.realized : st.expected), 0),
                0
              );
              const cardPendingCount = card.cycles.filter(cyc => cyc.sts.some(st => !st.confirmed)).length;

              return (
              <div key={card.cardName} className="card flex-col tour-cashback-statement" style={{ padding: 0, overflow: 'hidden' }}>
                {showCreditedCycles && (
                  <div
                    className="clickable"
                    onClick={() => toggleCard(card.cardName, cardCollapsed)}
                    style={{ padding: '1rem 1.5rem', background: 'var(--bg-card)', borderBottom: cardCollapsed ? 'none' : '2px solid var(--border-color)', transition: '0.2s', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto auto', columnGap: '1rem', rowGap: '0.6rem', alignItems: 'center' }}
                  >
                    {/* Row 1: card name — total */}
                    <span className="text-mono font-bold truncate" style={{ gridColumn: 1, gridRow: 1, textTransform: 'uppercase', color: 'var(--text-primary)', letterSpacing: '1px', fontSize: '0.9rem' }}>
                      {card.cardName}
                    </span>
                    <span className="text-mono font-bold" style={{ gridColumn: 2, gridRow: '1 / span 2', alignSelf: 'center', justifySelf: 'end', fontSize: '1rem', color: 'var(--text-primary)' }}>
                      {formatCashback(cardTotal, cardAccount)}
                    </span>
                    {/* Chevron spans both rows, centered at the far right */}
                    <ChevronDown size={18} style={{
                      gridColumn: 3,
                      gridRow: '1 / span 2',
                      alignSelf: 'center',
                      transform: cardCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                      transition: '0.5s cubic-bezier(0.4, 0, 0.2, 1)',
                      opacity: 0.5
                    }} />
                    {/* Row 2: cycles · pending */}
                    <span className="text-mono text-xs text-muted truncate" style={{ gridColumn: 1, gridRow: 2, opacity: 0.7 }}>
                      {card.cycles.length} {card.cycles.length === 1 ? 'cycle' : 'cycles'}
                      {cardPendingCount > 0 && ` · ${cardPendingCount} pending`}
                    </span>
                  </div>
                )}
                <div style={{ display: 'grid', gridTemplateRows: cardCollapsed ? '0fr' : '1fr', transition: 'grid-template-rows 0.5s cubic-bezier(0.4, 0, 0.2, 1)' }}>
                <div className="flex-col" style={{ overflow: 'hidden' }}>
                {card.cycles.map((cycle, cycleIndex) => {
                  const { accKey: accName, sts } = cycle;
                  // Default per filter, never shared: open in FILTER: PENDING, closed in SHOWING ALL.
                  const manualCollapsed = collapsedGroups[collapseScope][accName];
                  const isCollapsed = manualCollapsed !== undefined ? manualCollapsed : showCreditedCycles;
                  const total = sts.reduce((sum, st) => sum + (st.confirmed ? st.realized : st.expected), 0);

                  const confirmedSts = sts.filter(s => s.confirmed);
                  const pendingSts = sts.filter(s => !s.confirmed);
                  const allLinkedIds = confirmedSts.map(s => s.transaction.id);
                  const isPerfectlyConsolidated = confirmedSts.length > 0 && data.transactions.some(t =>
                    t.type === 'credit' &&
                    t.category === 'Cashback' &&
                    allLinkedIds.length > 0 &&
                    allLinkedIds.every(id => t.linkedTransactionIds?.includes(id))
                  );
                  const isInternalRewards = !!(sts[0]?.account?.isCashbackEnabled && sts[0]?.account?.rewardType === 'points');

                  // Header split into two rows: card name ↔ amount, then cycle range ↔ actions.
                  const cardNameOnly = accName.split(' — ')[0];
                  const cycleRangeOnly = accName.split(' — ').slice(1).join(' — ');
                  const showCardNameRow = !showCreditedCycles; // in "Showing All" the card name lives in the card header
                  // Only offered once the cycle is FULLY confirmed. Consolidation already runs after
                  // every confirm, so while rows are still pending this said "the merge is
                  // incomplete" about a cycle that was mid-confirmation — a diagnosis dressed as a
                  // chore, in the one view (FILTER: PENDING) where you always have pending rows.
                  // Confirming the rest fixes it on its own.
                  //
                  // Once nothing is pending, a missing covering credit is a real fault rather than a
                  // half-finished job: the confirmed rows totalled zero so no credit was ever
                  // written (see the `mainAmount > 0` guard in consolidateCycleGroup), the total
                  // dropped to zero and the credit was deleted, or the data arrived from an import.
                  // Then the button is the repair, and seeing it means you want it.
                  const showConsolidate = confirmedSts.length > 1 && pendingSts.length === 0
                    && !isPerfectlyConsolidated && !isInternalRewards;
                  const showConfirmAll = pendingSts.length >= 2;

                  const isLastCycle = cycleIndex === card.cycles.length - 1;

                  return (
                    <div key={accName} className="flex-col" style={{ borderBottom: isLastCycle ? 'none' : '1px solid var(--border-color)' }}>
                      <div
                        className="clickable"
                        onClick={(e) => {
                          toggleGroup(accName, isCollapsed);
                          if (isCollapsed) {
                            const header = e.currentTarget;
                            setTimeout(() => {
                              const itemsContainer = header.nextElementSibling;
                              if (itemsContainer) {
                                const headerRect = header.getBoundingClientRect();
                                const itemsRect = itemsContainer.getBoundingClientRect();
                                
                                const itemsBottom = itemsRect.bottom;
                                const visibleBottom = window.innerHeight - 100; // Account for bottom tab bar
                                
                                if (itemsBottom > visibleBottom) {
                                  const amountToScroll = itemsBottom - visibleBottom;
                                  const maxScroll = headerRect.top - 80; // Keep header below sticky navbar
                                  const finalScroll = Math.min(amountToScroll, Math.max(0, maxScroll));
                                  
                                  if (finalScroll > 0) {
                                    const appRoot = document.querySelector('.app-root');
                                    if (appRoot) {
                                      const start = appRoot.scrollTop;
                                      const duration = 600;
                                      const startTime = performance.now();
                                      
                                      const easeInOutQuart = (t: number) => t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
                                      
                                      const animateScroll = (currentTime: number) => {
                                        const elapsed = currentTime - startTime;
                                        const progress = Math.min(elapsed / duration, 1);
                                        appRoot.scrollTop = start + (finalScroll * easeInOutQuart(progress));
                                        
                                        if (progress < 1) {
                                          requestAnimationFrame(animateScroll);
                                        }
                                      };
                                      
                                      requestAnimationFrame(animateScroll);
                                    }
                                  }
                                }
                              }
                            }, 550);
                          }
                        }}
                        style={{ padding: '1rem 1.5rem', background: 'var(--bg-hover)', borderBottom: isCollapsed ? 'none' : '1px solid var(--border-color)', transition: '0.2s', display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto auto', columnGap: '1rem', rowGap: '0.6rem', alignItems: 'center' }}
                      >
                        {/* Row 1: card name (cycle range in "Showing All") — amount */}
                        <span className="text-mono font-bold truncate" style={{ gridColumn: 1, gridRow: 1, textTransform: 'uppercase', color: 'var(--text-primary)', letterSpacing: '1px', fontSize: '0.85rem' }}>
                          {showCardNameRow ? cardNameOnly : cycleRangeOnly}
                        </span>
                        <span className="text-mono font-bold" style={{ gridColumn: 2, gridRow: 1, justifySelf: 'end', fontSize: '1rem', color: 'var(--text-primary)' }}>
                          {formatCashback(total, sts[0]?.account)}
                        </span>
                        {/* Chevron spans both rows, centered at the far right */}
                        <ChevronDown size={18} style={{
                          gridColumn: 3,
                          gridRow: (showCardNameRow || showConsolidate || showConfirmAll) ? '1 / span 2' : 1,
                          alignSelf: 'center',
                          transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
                          transition: '0.5s cubic-bezier(0.4, 0, 0.2, 1)',
                          opacity: 0.5
                        }} />
                        {/* Row 2: cycle range — actions (button cell shares column 2, so it matches the amount width) */}
                        {(showCardNameRow || showConsolidate || showConfirmAll) && (
                          <>
                            <span className="text-mono text-xs text-muted truncate" style={{ gridColumn: 1, gridRow: 2, letterSpacing: '0.5px' }}>
                              {showCardNameRow ? cycleRangeOnly : ''}
                            </span>
                            {(showConsolidate || showConfirmAll) && (
                              <div className="flex align-center gap-2" style={{ gridColumn: 2, gridRow: 2, justifySelf: 'stretch' }}>
                                {showConsolidate && (
                                  <button
                                    className="btn-text text-accent text-mono"
                                    style={{
                                      fontSize: '10px',
                                      padding: '5px 12px',
                                      lineHeight: 1,
                                      border: `1px solid ${consolidatedFeedback.includes(accName) ? 'var(--success)' : 'var(--accent)'}`,
                                      borderRadius: '4px',
                                      opacity: 0.8,
                                      color: consolidatedFeedback.includes(accName) ? 'var(--success)' : 'var(--accent)',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '4px'
                                    }}
                                    onClick={(e) => { e.stopPropagation(); handleConsolidateClick(accName, sts[0].account.id, sts); }}
                                  >
                                    {consolidatedFeedback.includes(accName) ? (
                                      <>
                                        <Check size={10} /> DONE
                                      </>
                                    ) : (
                                      // Names the fault, not the function: these rows are credited
                                      // but aren't covered by one credit entry. "CONSOLIDATE" said
                                      // what the code does, which told you nothing about whether to
                                      // press it.
                                      'MERGE CREDITS'
                                    )}
                                  </button>
                                )}
                                {showConfirmAll && (
                                  <button
                                    className="btn-text text-mono"
                                    style={{
                                      flex: 1,
                                      fontSize: '10px',
                                      lineHeight: 1,
                                      padding: '5px 0',
                                      border: '1px solid var(--success)',
                                      borderRadius: '4px',
                                      color: 'var(--success)',
                                      display: 'flex',
                                      alignItems: 'center',
                                      justifyContent: 'center'
                                    }}
                                    title="Confirm all pending cashback in this cycle"
                                    onClick={(e) => { e.stopPropagation(); handleConfirmAllClick(sts); }}
                                  >
                                    <Check size={14} />
                                  </button>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateRows: isCollapsed ? '0fr' : '1fr',
                          transition: 'grid-template-rows 0.5s cubic-bezier(0.4, 0, 0.2, 1)',
                        }}
                      >
                        <div className="flex-col" style={{ overflow: 'hidden' }}>
                          {sts.map((st, index) => {
                            const txId = st.transaction.id;
                            const isEditing = editingId === txId;
                            return (
                              <div key={txId} className="flex justify-between align-center" style={{
                                padding: '1rem 1.5rem',
                                borderBottom: index === sts.length - 1 ? 'none' : '1px solid var(--border-color)',
                                backgroundColor: isEditing ? 'rgba(99, 102, 241, 0.1)' : 'transparent',
                                transition: '0.2s'
                              }}>
                                <div className="flex-col gap-1 min-width-0" style={{ flex: 1, paddingRight: '1rem' }}>
                                  <div className="flex align-center gap-2">
                                    <span style={{ fontWeight: 600, fontSize: '0.95rem', color: 'var(--text-primary)' }} className="truncate">{st.transaction.description}</span>
                                    <button
                                      className="btn-text text-muted"
                                      style={{ padding: 0 }}
                                      onClick={() => setSelectedTx(st.transaction)}
                                    ><Info size={14} /></button>
                                  </div>
                                  <span className="text-mono text-xs text-muted">
                                    Exp: {formatCashback(st.expected, st.account)}
                                  </span>
                                </div>
 
                                <div className="flex-col align-end gap-2" style={{ flexShrink: 0 }}>
                                  <div className="flex align-center gap-2">
                                    {isEditing ? (
                                      <NumericInput
                                        className="input-field text-mono"
                                        style={{ padding: '0.3rem 0.5rem', width: '90px', fontSize: '0.95rem', textAlign: 'right' }}
                                        value={editingValue}
                                        onValueChange={(_text, num) => setEditingValue(num ?? NaN)}
                                        autoFocus
                                      />
                                    ) : (
                                      <span className="text-mono" style={{ fontSize: '1.2rem', fontWeight: 700, color: st.confirmed ? 'var(--success)' : 'var(--warning)' }}>
                                        {formatCashback(st.confirmed ? st.realized : st.expected, st.account)}
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex align-center gap-2">
                                    {st.confirmed ? (
                                      <span className="badge badge-credit text-mono" style={{ fontSize: '10px' }}>CREDITED</span>
                                    ) : (
                                      <span className="badge text-mono" style={{ backgroundColor: 'var(--warning)', color: '#000', fontSize: '10px' }}>PENDING</span>
                                    )}

                                    {isEditing ? (
                                      <div className="flex gap-3" style={{ marginLeft: '0.5rem' }}>
                                        <button className="btn btn-secondary" style={{ padding: '0.4rem', color: 'var(--text-muted)' }} onClick={() => setEditingId(null)}><X size={16} /></button>
                                        <button className="btn btn-secondary" style={{ padding: '0.4rem', color: 'var(--success)' }} disabled={isNaN(editingValue)} onClick={() => setConfirmingStatement({ txId, expected: st.expected, prevId: st.statementId, accountId: st.account.id })}><Check size={16} /></button>
                                      </div>
                                    ) : (
                                      <div className="flex gap-3" style={{ marginLeft: '0.5rem' }}>
                                        {st.confirmed ? (
                                          <>
                                            <button className="btn btn-secondary" style={{ padding: '0.4rem', color: 'var(--text-muted)' }} title="Undo Confirmation" onClick={() => handleUndoConfirmation(txId)}><RotateCcw size={16} /></button>
                                            <button className="btn btn-secondary" style={{ padding: '0.4rem', color: 'var(--text-muted)' }} title="Edit" onClick={() => { setEditingId(txId); setEditingValue(st.confirmed ? st.realized : st.expected); }}><Pencil size={16} /></button>
                                          </>
                                        ) : (
                                          <>
                                            <button className="btn btn-secondary" style={{ padding: '0.4rem', color: 'var(--success)' }} title="Confirm" onClick={() => setConfirmingStatement({ txId, expected: st.expected, prevId: st.statementId, accountId: st.account.id })}><Check size={16} /></button>
                                            <button className="btn btn-secondary" style={{ padding: '0.4rem', color: 'var(--text-muted)' }} title="Edit" onClick={() => { setEditingId(txId); setEditingValue(st.confirmed ? st.realized : st.expected); }}><Pencil size={16} /></button>
                                          </>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })}
                </div>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      {confirmingStatement && (() => {
        const acc = data.accounts.find(a => a.id === confirmingStatement.accountId);
        const destAcc = acc?.cashbackDestinationAccountId ? data.accounts.find(a => a.id === acc.cashbackDestinationAccountId) : null;
        const isCC = acc?.type === 'credit_card';
        const isAutomatic = isCC || acc?.type === 'bank_account' || acc?.type === 'debit_card' || !!destAcc;

        return (
          <div className="modal-overlay">
            <div className="modal-content">
              <div className="modal-header">
                <h3>Realize Cashback</h3>
                <button onClick={() => setConfirmingStatement(null)}><X /></button>
              </div>
              <div className="modal-body flex-col gap-4">
                {isAutomatic ? (
                  <div className="text-xs text-accent flex align-center" style={{ padding: '0.75rem', border: '1px dashed var(--accent)', borderRadius: '12px', background: 'rgba(56, 189, 248, 0.05)' }}>
                    <span style={{ marginRight: '0.5rem', fontSize: '1rem' }}>ℹ️</span>
                    <span>
                      {destAcc ? (
                        <>This will be automatically deposited into <strong>{destAcc.name}</strong>.</>
                      ) : (
                        <>This will be automatically applied as a credit to <strong>{(linkedBankOf(acc, data.accounts) ?? acc)?.name}</strong>.</>
                      )}
                    </span>
                  </div>
                ) : (
                  <>
                    <p className="text-sm text-muted">Select the Rewards account where this cashback was credited.</p>
                    <CustomPicker
                      label="Deposit Into"
                      value={depositAccountId}
                      placeholder="Select Reward Account"
                      options={data.accounts.filter(a => !a.archived && (a.type === 'rewards' || a.type === 'e_wallet')).map(account => ({
                        id: account.id,
                        name: account.name,
                        subtext: account.type.replace('_', ' ')
                      }))}
                      onChange={setDepositAccountId}
                      iconGetter={(_id: string) => '🎁'}
                    />
                  </>
                )}
              </div>
              <div className="modal-footer">
                <button className="btn btn-secondary" onClick={() => setConfirmingStatement(null)}>Cancel</button>
                <button className="btn btn-primary" disabled={!isAutomatic && !depositAccountId} onClick={handleConfirmAction}>Confirm & Apply</button>
              </div>
            </div>
          </div>
        );
      })()}

      {bulkConfirm && (() => {
        const acc = data.accounts.find(a => a.id === bulkConfirm.accountId);
        const count = bulkConfirm.sts.length;
        const total = bulkConfirm.sts.reduce((s, st) => s + st.expected, 0);
        return (
          <div className="modal-overlay">
            <div className="modal-content">
              <div className="modal-header">
                <h3>Confirm All Cashback</h3>
                <button onClick={() => setBulkConfirm(null)}><X /></button>
              </div>
              <div className="modal-body flex-col gap-4">
                <p className="text-sm text-muted">
                  Confirming <strong>{count}</strong> pending cashbacks ({formatCashback(total, acc)}) at their expected amounts. Select the Rewards account where they were credited.
                </p>
                <CustomPicker
                  label="Deposit Into"
                  value={bulkDepositAccountId}
                  placeholder="Select Reward Account"
                  options={data.accounts.filter(a => !a.archived && (a.type === 'rewards' || a.type === 'e_wallet')).map(account => ({
                    id: account.id,
                    name: account.name,
                    subtext: account.type.replace('_', ' ')
                  }))}
                  onChange={setBulkDepositAccountId}
                  iconGetter={(_id: string) => '🎁'}
                />
              </div>
              <div className="modal-footer">
                <button className="btn btn-secondary" onClick={() => setBulkConfirm(null)}>Cancel</button>
                <button className="btn btn-primary" disabled={!bulkDepositAccountId} onClick={handleBulkConfirmAction}>Confirm All</button>
              </div>
            </div>
          </div>
        );
      })()}

      {selectedTx && (
        <div className="modal-overlay">
          <div className="modal-content">
            <div className="modal-header">
              <h3>Transaction Details</h3>
              <button onClick={() => setSelectedTx(null)}><X /></button>
            </div>
            <div className="modal-body flex-col gap-4 text-sm" style={{ paddingBottom: '1rem' }}>
              <div className="flex justify-between" style={{ paddingBottom: '0.75rem', borderBottom: '1px dashed var(--border-color)', gap: '1.5rem' }}>
                <span className="text-muted" style={{ flexShrink: 0 }}>Description</span>
                <span style={{ fontWeight: 600, textAlign: 'right' }}>{selectedTx.description}</span>
              </div>
              <div className="flex justify-between" style={{ paddingBottom: '0.75rem', borderBottom: '1px dashed var(--border-color)' }}>
                <span className="text-muted">Date</span>
                <span style={{ fontWeight: 500 }}>{formatDateString(selectedTx.date)}</span>
              </div>
              <div className="flex justify-between" style={{ paddingBottom: '0.75rem', borderBottom: '1px dashed var(--border-color)' }}>
                <span className="text-muted">Amount</span>
                <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{formatCurrency(selectedTx.amount)}</span>
              </div>
              <div className="flex justify-between" style={{ alignItems: 'center' }}>
                <span className="text-muted">Category</span>
                <span className="badge badge-neutral">{selectedTx.category}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
