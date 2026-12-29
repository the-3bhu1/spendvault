import { useState, useMemo, useRef } from 'react';
import { format, parseISO } from 'date-fns';
import {
  Repeat,
  Link,
  ArrowUpRight,
  CreditCard,
  Clock,
  Trash2,
  Pencil,
  Plus,
  Calendar,
  AlertCircle,
  Check,
  CheckCircle2
} from 'lucide-react';
import { useFinance } from '../FinanceContext';
import type { RecurringBill, RecurringFrequency, Transaction } from '../types';
import { SubviewWrapper } from './SubviewWrapper';
import { CustomPicker } from './CustomPicker';
import { TransactionSelector } from './TransactionSelector';
import { NumericInput } from './NumericInput';
import { LogTransactionForm } from './LogTransactionForm';
import { getCategoryIcon } from './transactionIcons';
import CustomDatePicker from './CustomDatePicker';
import { advanceBillCycle } from '../utils';
import { getActiveCardDues } from '../services/CardDuesService';
import { scrollToFirstError } from '../utils/formErrors';
import { useBackClose } from '../hooks/useBackClose';

/** "Aug statement" / "Jul + Aug statements" / "3 statements" — what the overdue money is FROM.
 *  A bare "₹5,000 overdue" leaves you counting backwards to work out which month went unpaid, and
 *  the answer is the difference between a forgotten bill and a payment logged into the wrong cycle.
 *  Cycles are 'yyyy-MM' and named for the month the statement was cut in. */
const namedStatements = (cycles: string[]) => {
  if (cycles.length === 0) return '';
  if (cycles.length > 2) return `${cycles.length} statements`;
  const months = cycles.map(c => format(parseISO(`${c}-01`), 'MMM'));
  return `${months.join(' + ')} statement${months.length > 1 ? 's' : ''}`;
};

const FREQUENCY_LABELS: Record<RecurringFrequency, string> = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
  quarterly: 'Quarterly',
  half_yearly: 'Half-Yearly',
  yearly: 'Yearly',
  custom: 'Custom Days'
};


export default function UpcomingBills() {
  const { data, addRecurringBill, updateRecurringBill, deleteRecurringBill, updateTransaction } = useFinance();
  const [activeView, setActiveView] = useState<'main' | 'add'>('main');
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const [selectedBill, setSelectedBill] = useState<RecurringBill | null>(null);
  const [isDatePickerOpen, setIsDatePickerOpen] = useState(false);
  const [editingBillId, setEditingBillId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const billFormRef = useRef<HTMLDivElement>(null);

  // The category picker offers EVERY category, Mutual Funds included — a fund instalment is a
  // legitimate thing to want a due-date reminder for. What was removed is the special MF wiring:
  // there is no "link to a mutual fund account" field and no auto-credit of that account on LOG.
  // A Mutual Funds bill is just a plain bill; LOG opens the normal investment form in the Ledger
  // modal, where the user picks the funding and fund accounts themselves.

  const handleLinkTransaction = (transaction: Transaction) => {
    if (!selectedBill) return;

    // Link the transaction to the bill
    updateTransaction({
      ...transaction,
      recurringBillId: selectedBill.id
    });

    // ...and roll the bill forward, exactly as LOG and PAID do. Linking says "this payment
    // settled the current cycle", so leaving the due date alone would strand the bill as
    // overdue forever. lastPaidDate takes the transaction's date, not today's — the whole
    // point of LINK is that the payment already happened.
    updateRecurringBill(advanceBillCycle(selectedBill, parseISO(transaction.date)));

    setActiveView('main');
    setSelectedBill(null);
  };

  const handleMarkAsPaid = (bill: RecurringBill) => {
    updateRecurringBill(advanceBillCycle(bill));
  };

  const [newBill, setNewBill] = useState<Partial<RecurringBill>>({
    name: '',
    amount: 0,
    category: 'Bills',
    frequency: 'monthly',
    nextDueDate: format(new Date(), 'yyyy-MM-dd'),
    isActive: true,
    type: 'debit'
  });

  // Mirrors the amount as raw text so a trailing "." or "0" typed by the user isn't stripped by
  // the numeric round-trip on every render (which would block entering decimals like "349.50") —
  // same approach as the amount field in the Ledger transaction modal.
  const toInputStr = (n?: number) => (n === 0 || n === undefined) ? '' : n.toString();
  const [amountInput, setAmountInput] = useState('');

  const getDaysRemaining = (dateStr: string) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const due = new Date(dateStr);
    due.setHours(0, 0, 0, 0);
    const diffTime = due.getTime() - today.getTime();
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  };

  const formatDays = (days: number) => {
    if (days === 0) return 'Due Today';
    if (days === 1) return 'Due Tomorrow';
    if (days < 0) return `${Math.abs(days)} days overdue`;
    return `In ${days} days`;
  };

  const resetForm = () => {
    setNewBill({
      name: '',
      amount: 0,
      category: 'Bills',
      frequency: 'monthly',
      nextDueDate: format(new Date(), 'yyyy-MM-dd'),
      isActive: true,
      type: 'debit'
    });
    setAmountInput('');
    setEditingBillId(null);
    setErrors({});
  };

  const closeBillForm = () => { setActiveView('main'); resetForm(); };
  useBackClose(closeBillForm, activeView === 'add');

  const handleAddBill = () => {
    // Every one of these used to fail silently (or via an alert() that said nothing about which
    // field), so "Start Tracking" looked dead. Mark the fields instead and scroll to the first.
    const newErrors: Record<string, string> = {};
    if (!newBill.name?.trim()) newErrors.name = 'Bill Name is required';
    if (!newBill.amount) newErrors.amount = 'Amount must be greater than 0';
    if (newBill.frequency === 'custom') {
      if (newBill.customDays === undefined || isNaN(newBill.customDays)) {
        newErrors.customDays = 'Number of days is required for a custom frequency';
      } else if (newBill.customDays < 1) {
        newErrors.customDays = 'Enter 1 day or more';
      }
    }
    setErrors(newErrors);
    if (Object.keys(newErrors).length > 0) {
      scrollToFirstError(billFormRef.current);
      return;
    }
    const trimmedBill = { ...newBill, name: (newBill.name || '').trim() } as RecurringBill;
    if (editingBillId) {
      updateRecurringBill({ ...trimmedBill, id: editingBillId });
    } else {
      addRecurringBill({ ...trimmedBill, id: crypto.randomUUID() });
    }
    setActiveView('main');
    resetForm();
  };



  // Combine manual bills and CC due dates
  const allUpcoming = useMemo(() => {
    const today = new Date();

    // 1. Process Manual Bills
    // A recurring bill has no settled state. Paying it rolls nextDueDate to the next occurrence
    // (handleMarkAsPaid here, or the LOG flow in LogTransactionForm), so the countdown IS the
    // status: pay the 90-day recharge on its due date and it reads "in 90 days", not "no dues".
    // The old derived flag only ever mislabelled live bills — a "Mobile Recharge(Maa)" payment
    // fuzzy-matched the separate "Mobile Recharge" bill and hid its actions for ten days.
    const manualBills = (data.recurringBills || []).map(bill => {
      // Older builds spread the derived flag back onto the record on save, so stored bills can
      // still carry a stale isPaid. Drop it on read; the next save writes the clean shape.
      const clean: RecurringBill & { isPaid?: boolean } = { ...bill };
      delete clean.isPaid;
      return clean as RecurringBill;
    });

    // 2. Process Credit Card Bills. The statement amount and the due date both come from
    // CardDuesService — the same derivation the Dashboard, Accounts and the alert banner read, so a
    // bill here can no longer name a figure the card itself disagrees with.
    const ccBills = getActiveCardDues(data.accounts, data.transactions, today)
      .filter(d => d.dueDate !== undefined)
      .map(d => ({
        id: `cc-${d.account.id}`,
        name: `${d.account.name} Payment`,
        // WHAT IT WOULD TAKE TO CLEAR THE CARD — the latest statement plus anything older still
        // unpaid, not the latest statement alone. Identical to `billed` on a card that has never
        // missed one, which is every card most of the time; the two only part company after a
        // statement has been allowed to roll, and then this is the number you actually have to pay.
        // It is also what LOG prefills, and prefilling a figure that leaves the card in arrears is
        // how the old bill quietly stayed unpaid for a second month.
        amount: d.billed + d.overdue,
        billed: d.billed,
        billedCycle: d.billedCycle,
        overdue: d.overdue,
        overdueCycles: d.overdueCycles,
        category: 'CC Payment',
        nextDueDate: d.dueDate!,
        isCC: true,
        // Settled means BOTH: nothing on this statement and nothing left on an older one. Reading
        // `billed <= 0` alone put "No Dues · PAID" on a card carrying a statement it had skipped.
        isPaid: d.billed <= 0 && d.overdue <= 0,
        accountId: d.account.id,
        statementDay: d.account.statementDay || 1
      }));

    return [...manualBills, ...ccBills].sort((a, b) => {
      // 1. Settled credit-card statements sink to the bottom. Manual bills never settle.
      const aSettled = 'isCC' in a && a.isPaid;
      const bSettled = 'isCC' in b && b.isPaid;
      if (aSettled !== bSettled) {
        return aSettled ? 1 : -1;
      }
      // 2. Then by date (closest first)
      return new Date(a.nextDueDate).getTime() - new Date(b.nextDueDate).getTime();
    });
  }, [data.transactions, data.recurringBills, data.accounts]);

  return (
    <div className="flex-col gap-6 animate-in bills-tab-root">
      {activeView === 'main' && (
        <>
          <div className="flex justify-between row-with-action align-center">
            <h2 className="text-mono" style={{ fontSize: '1.5rem', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '1px', margin: 0 }}>upcoming bills</h2>
            <button className="btn btn-primary btn-page flex align-center gap-2" onClick={() => setActiveView('add')}>
              <Plus size={18} strokeWidth={3} /> <span>New Bill</span>
            </button>
          </div>

          {allUpcoming.length === 0 ? (
            <div className="card flex-col align-center justify-center gap-4 text-center" style={{ padding: '3rem 1rem', opacity: 0.6 }}>
              <div className="flex-center" style={{ width: '60px', height: '60px', borderRadius: '50%', background: 'var(--bg-hover)' }}>
                <Calendar size={32} />
              </div>
              <div className="flex-col gap-1">
                <p className="font-bold">All caught up!</p>
                <p className="text-xs">No upcoming bills tracked.</p>
              </div>
            </div>
          ) : (
            <div className="flex-col gap-4">
              {allUpcoming.map(bill => {
                const daysLeft = getDaysRemaining(bill.nextDueDate);
                // Money left on a statement older than the current one. Overdue on its own terms
                // whatever the current statement's date says — its own went by a cycle ago.
                const ccOverdue = 'isCC' in bill ? bill.overdue : 0;
                const ccBilled = 'isCC' in bill ? bill.billed : 0;
                const ccCurrentLate = ccBilled > 0 && daysLeft < 0;
                const ccLateAmount = ccOverdue + (ccCurrentLate ? ccBilled : 0);
                const ccLateCycles = 'isCC' in bill ? [...bill.overdueCycles, ...(ccCurrentLate ? [bill.billedCycle] : [])] : [];
                const ccHasCurrentStatement = ccOverdue > 0 && ccBilled > 0 && !ccCurrentLate;
                const isOverdue = daysLeft < 0 || ccOverdue > 0;
                const isUrgent = daysLeft <= 3;
                // Credit cards only — a statement genuinely settles. Manual bills never reach here.
                const isPaidCC = ('isCC' in bill && bill.isPaid);
                const dueBadge = (paid: boolean, overdue: boolean) => (
                  <div className="flex align-center gap-1 text-xs font-bold px-2 py-1" style={{
                    borderRadius: '6px',
                    background: paid ? 'rgba(16, 185, 129, 0.1)' : overdue ? 'var(--danger)' : isUrgent ? 'rgba(255, 159, 10, 0.1)' : 'var(--bg-hover)',
                    color: paid ? 'var(--success-color, #10b981)' : overdue ? 'white' : isUrgent ? 'var(--warning-color, #ff9f0a)' : 'var(--text-muted)',
                    textTransform: 'uppercase',
                    whiteSpace: 'nowrap'
                  }}>
                    {paid ? <Check size={12} /> : overdue ? <AlertCircle size={12} /> : <Clock size={12} />}
                    {paid ? 'No Dues' : formatDays(daysLeft)}
                  </div>
                );

                return (
                  <div key={bill.id} className="card flex-col gap-5 tour-bill-card" style={{
                    opacity: isPaidCC ? 0.7 : 1,
                    border: '2px solid var(--border-color)',
                    boxShadow: '4px 4px 0 var(--border-color)',
                    transition: 'transform 0.2s ease'
                  }}>
                    {/* Row 1: icon + name/frequency + action buttons */}
                    <div className="flex justify-between align-start gap-3">
                      <div className="flex align-center gap-3" style={{ flex: 1, minWidth: 0 }}>
                        <div className="flex-center" style={{
                          width: '44px',
                          height: '44px',
                          flexShrink: 0,
                          borderRadius: '12px',
                          background: isPaidCC ? 'rgba(16, 185, 129, 0.1)' : isOverdue ? 'rgba(255, 59, 48, 0.1)' : 'var(--bg-hover)',
                          color: isPaidCC ? 'var(--success-color, #10b981)' : isOverdue ? 'var(--danger)' : 'var(--text-color)',
                          border: '1px solid var(--border-color)'
                        }}>
                          {isPaidCC ? <CheckCircle2 size={22} /> : (('isCC' in bill) ? <CreditCard size={22} /> : getCategoryIcon(bill.category as string, 22))}
                        </div>
                        <div className="flex-col gap-1" style={{ minWidth: 0 }}>
                          <span className="font-bold" style={{ fontSize: '1rem', lineHeight: 1.3 }}>{bill.name}</span>
                          <span className="text-muted text-xs font-medium uppercase tracking-wider">
                            {('isCC' in bill) ? (isPaidCC ? 'Next Statement Coming' : 'Credit Card Bill') : (bill.frequency === 'custom' ? `Every ${bill.customDays} Days` : FREQUENCY_LABELS[bill.frequency as RecurringFrequency])}
                          </span>
                        </div>
                      </div>
                      {!('isCC' in bill) && (
                        <div className="flex gap-3" style={{ flexShrink: 0 }}>
                          <button
                            className="btn btn-secondary"
                            style={{ width: '36px', height: '36px', minHeight: 'auto', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)' }}
                            onClick={() => {
                              setNewBill({ ...bill });
                              setAmountInput(toInputStr(bill.amount));
                              setEditingBillId(bill.id);
                              setActiveView('add');
                            }}
                          >
                            <Pencil size={15} />
                          </button>
                          <button
                            className="btn btn-secondary"
                            style={{ width: '36px', height: '36px', minHeight: 'auto', padding: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--danger)' }}
                            onClick={() => deleteRecurringBill(bill.id)}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Row 1b: what the figure below is made of, and ONLY when a statement is past
                        its due date. Every card that is up to date keeps the two-row layout it has
                        always had — this is not a slot sitting empty.

                        The breakdown exists because the total alone is unactionable: "₹12,240" on a
                        card whose statement says ₹7,240 reads as a bug in the app rather than as a
                        month you skipped, and the fix for the two is not the same. */}
                    {ccLateAmount > 0 && (
                      <div className="flex-col" style={{ gap: '0.6rem', marginTop: '0.85rem', marginBottom: '0.35rem' }}>
                        <div className="flex align-center justify-between row-with-action" style={{
                          gap: '0.6rem',
                          border: '2px solid var(--danger)',
                          borderRadius: '10px',
                          padding: '0.6rem 0.75rem',
                          background: 'rgba(255, 59, 48, 0.08)'
                        }}>
                          <span className="flex align-center gap-2 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--danger)', minWidth: 0 }}>
                            <AlertCircle size={13} strokeWidth={3} style={{ flexShrink: 0 }} />
                            {namedStatements(ccLateCycles)}
                          </span>
                          <span className="flex align-center" style={{ gap: '0.5rem', flexShrink: 0 }}>
                            <span className="text-sm font-bold" style={{ fontFamily: 'var(--font-mono)', color: 'var(--danger)' }}>
                              ₹{ccLateAmount.toLocaleString('en-IN')}
                            </span>
                            <span className="text-xs font-bold" style={{ padding: '0.2rem 0.5rem', borderRadius: '6px', background: 'var(--danger)', color: 'white', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                              {ccOverdue > 0 ? 'Overdue' : formatDays(daysLeft)}
                            </span>
                          </span>
                        </div>
                        {'isCC' in bill && ccHasCurrentStatement && (
                          <div className="flex align-center justify-between row-with-action gap-2">
                            <span className="text-muted text-xs font-bold uppercase tracking-wider" style={{ minWidth: 0 }}>
                              This statement
                            </span>
                            <span className="flex align-center gap-3" style={{ flexShrink: 0 }}>
                              <span className="text-sm font-bold" style={{ fontFamily: 'var(--font-mono)' }}>
                                ₹{bill.billed.toLocaleString('en-IN')}
                              </span>
                              {dueBadge(false, false)}
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Row 2: amount + due badge.

                        PAINTED WITH var(--danger), which is a token that exists. Every red on this
                        card used to be var(--negative-color) and the amount wore a `text-negative`
                        class, and neither is defined anywhere in the stylesheet — so the badge lost
                        its fill and the figure stayed the same colour as a bill due next month. It
                        went unnoticed because the only way to reach it was an overdue MANUAL bill;
                        a credit card could not get here at all until getCardDues stopped flooring
                        daysToDue at zero. */}
                    {(ccLateAmount <= 0 || ccHasCurrentStatement) && <div className="flex justify-end align-center gap-3">
                      {ccHasCurrentStatement && (
                        <span className="text-muted text-xs font-bold uppercase tracking-wider" style={{ marginRight: 'auto' }}>To clear</span>
                      )}
                      <span className="text-xl font-bold" style={{ fontFamily: 'var(--font-mono)', color: isOverdue && !isPaidCC && ccLateAmount <= 0 ? 'var(--danger)' : undefined }}>
                        {bill.amount > 0 ? `₹${bill.amount.toLocaleString('en-IN')}` : isPaidCC ? 'PAID' : '--'}
                      </span>
                      {ccLateAmount <= 0 && dueBadge(isPaidCC, isOverdue)}
                    </div>}

                    {!isPaidCC && (
                      <div className={`flex gap-2 tour-bill-actions${bill.id.startsWith('demo_') ? ' tour-demo-bill-actions' : ''}`} style={{ width: '100%', marginTop: '0.5rem' }}>
                        <button
                          className="btn flex-center gap-1"
                          style={{
                            height: '40px',
                            padding: '0 4px',
                            fontSize: '0.75rem',
                            fontWeight: 800,
                            border: '2px solid var(--border-color)',
                            boxShadow: '3px 3px 0 var(--border-color)',
                            background: 'var(--bg-hover)',
                            color: 'var(--text-primary)',
                            boxSizing: 'border-box',
                            flex: 1
                          }}
                          onClick={() => {
                            setSelectedBill(bill as RecurringBill);
                            setIsLogModalOpen(true);
                          }}
                        >
                          <ArrowUpRight size={14} strokeWidth={3} /> <span>LOG</span>
                        </button>
                        {!('isCC' in bill) && (
                          <button
                            className="btn flex-center gap-1"
                            style={{
                              height: '40px',
                              padding: '0 4px',
                              fontSize: '0.75rem',
                              fontWeight: 800,
                              border: '2px solid var(--border-color)',
                              boxShadow: '3px 3px 0 var(--border-color)',
                              background: 'var(--bg-hover)',
                              color: 'var(--text-primary)',
                              boxSizing: 'border-box',
                              flex: 1
                            }}
                            onClick={() => {
                              setSelectedBill(bill as RecurringBill);
                              setIsLinkModalOpen(true);
                            }}
                          >
                            <Link size={14} strokeWidth={2.5} /> <span>LINK</span>
                          </button>
                        )}
                        {!('isCC' in bill) && (
                          <button
                            className="btn flex-center gap-1"
                            style={{
                              height: '40px',
                              padding: '0 4px',
                              fontSize: '0.75rem',
                              fontWeight: 800,
                              border: '2px solid var(--border-color)',
                              boxShadow: '3px 3px 0 var(--border-color)',
                              background: 'var(--bg-hover)',
                              color: 'var(--success-color, #10b981)',
                              boxSizing: 'border-box',
                              flex: 1
                            }}
                            onClick={() => handleMarkAsPaid(bill as RecurringBill)}
                          >
                            <Check size={14} strokeWidth={3} /> <span>PAID</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}



      {activeView === 'add' && (
        <SubviewWrapper
          title={editingBillId ? 'Edit Bill' : 'Track New Bill'}
          onBack={closeBillForm}
          footer={
            <button
              className="btn btn-primary w-100"
              style={{ padding: '1rem' }}
              onClick={handleAddBill}
            >
              {editingBillId ? 'Save Changes' : 'Start Tracking'}
            </button>
          }
        >
          <div className="flex-col gap-4 debt-log-form" ref={billFormRef}>
            <div className="input-group">
              <label>Bill Name</label>
              <input
                type="text"
                className={`input-field ${errors.name ? 'border-danger' : ''}`}
                placeholder="e.g. Rent, Netflix, Electricity"
                value={newBill.name}
                onChange={e => {
                  setNewBill({ ...newBill, name: e.target.value });
                  if (errors.name) setErrors(prev => ({ ...prev, name: '' }));
                }}
              />
              {errors.name && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.name}</span>}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="input-group flex-1">
                <label>Amount</label>
                <input
                  type="text"
                  inputMode="decimal"
                  className={`input-field ${errors.amount ? 'border-danger' : ''}`}
                  placeholder="0.00"
                  value={amountInput}
                  onChange={e => {
                    const val = e.target.value;
                    if (val === '' || /^\d*\.?\d*$/.test(val)) {
                      setAmountInput(val);
                      setNewBill({ ...newBill, amount: val === '' ? 0 : (val === '.' ? 0 : parseFloat(val)) });
                      if (errors.amount) setErrors(prev => ({ ...prev, amount: '' }));
                    }
                  }}
                />
                {errors.amount && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.amount}</span>}
              </div>
              <div className="input-group flex-1">
                <label>Frequency</label>
                <CustomPicker
                  label="Frequency"
                  hideLabel={true}
                  value={newBill.frequency || 'monthly'}
                  options={Object.entries(FREQUENCY_LABELS).map(([id, name]) => ({ id, name }))}
                  onChange={val => setNewBill({ ...newBill, frequency: val as RecurringFrequency })}
                  iconGetter={() => <Repeat size={18} />}
                  allowTextWrap={true}
                />
              </div>
            </div>

            {newBill.frequency === 'custom' && (
              <div className="input-group animate-in">
                <label>Days Interval</label>
                <NumericInput integer maxDigits={4}
                  className={`input-field ${errors.customDays ? 'border-danger' : ''}`}
                  placeholder="e.g. 28, 56, 84"
                  value={newBill.customDays || ''}
                  onValueChange={(_text, num) => {
                    setNewBill({ ...newBill, customDays: num });
                    if (errors.customDays) setErrors(prev => ({ ...prev, customDays: '' }));
                  }}
                />
                {errors.customDays && <span className="text-xs text-danger" style={{ marginTop: '0.25rem' }}>{errors.customDays}</span>}
                <p className="text-xs text-muted" style={{ marginTop: '0.5rem' }}>Bill will automatically advance by this many days after each payment.</p>
              </div>
            )}

            <div className="input-group" onClick={() => setIsDatePickerOpen(true)}>
              <label>Next Due Date</label>
            <div className="input-field flex align-center justify-between row-with-action gap-3 clickable">
              <span className="text-mono">{newBill.nextDueDate ? format(parseISO(newBill.nextDueDate), 'EEE, d MMM yyyy') : 'Select Date'}</span>
              <Calendar size={18} className="text-muted" />
            </div>
            </div>

            <CustomDatePicker
              isOpen={isDatePickerOpen}
              onClose={() => setIsDatePickerOpen(false)}
              value={newBill.nextDueDate || ''}
              onChange={(val) => setNewBill({ ...newBill, nextDueDate: val })}
              label="Next Due Date"
            />

            <div className="input-group">
              <label>Category</label>
              <CustomPicker
                label="Category"
                hideLabel={true}
                value={newBill.category || 'Bills'}
                options={data.categories.map(cat => ({ id: cat, name: cat }))}
                onChange={val => setNewBill({ ...newBill, category: val })}
                iconGetter={(id) => getCategoryIcon(id)}
              />
            </div>
          </div>
        </SubviewWrapper>
      )}

      {/* The same form the main Ledger uses — see LogTransactionForm.tsx. LOG only prefills it;
          cashback, passive-log, NCMC and reward splits all behave exactly as they do in the Ledger. */}
      {isLogModalOpen && selectedBill && (
        <LogTransactionForm
          initialData={{
            description: 'isCC' in selectedBill ? 'CC Bill Payment' : selectedBill.name,
            amount: selectedBill.amount,
            category: 'isCC' in selectedBill ? 'CC Payment' : (selectedBill.category || 'Bills'),
            accountId: selectedBill.accountId || data.accounts.find(a => !a.archived)?.id || '',
            type: 'isCC' in selectedBill ? 'credit' : (selectedBill.type || 'debit'),
            // Only a tracked bill has a real id to link back to and advance on save. A credit-card
            // due date is synthesised per card ('cc-<accountId>'), so linking to it would persist a
            // foreign key that matches no bill — the card's dues clear from the payment itself.
            ...('isCC' in selectedBill ? {} : { recurringBillId: selectedBill.id })
          }}
          onClose={() => {
            setIsLogModalOpen(false);
            setSelectedBill(null);
          }}
        />
      )}

      <TransactionSelector
        isOpen={isLinkModalOpen}
        onClose={() => setIsLinkModalOpen(false)}
        onSelect={(tx) => {
          handleLinkTransaction(tx);
          setIsLinkModalOpen(false);
        }}
        title="Select Transaction"
      />
    </div>
  );
}
