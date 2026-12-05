import { useState } from 'react';
import { format } from 'date-fns';
import { BellRing } from 'lucide-react';
import TopAlert from './TopAlert';
import { useFinance } from '../FinanceContext';
import { getActiveCardDues } from '../services/CardDuesService';

interface BillAlertBannerProps {
  onNavigateToBills: () => void;
}

const STORAGE_KEY = 'spendvault_bill_alert_shown_date';
const URGENCY_DAYS = 3;

export default function BillAlertBanner({ onNavigateToBills }: BillAlertBannerProps) {
  const { data } = useFinance();

  const today = format(new Date(), 'yyyy-MM-dd');
  const [visible, setVisible] = useState(() => localStorage.getItem(STORAGE_KEY) !== today);

  const dismiss = () => {
    localStorage.setItem(STORAGE_KEY, today);
    setVisible(false);
  };

  const getDaysLeft = (dateStr: string) => {
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const due = new Date(dateStr);
    due.setHours(0, 0, 0, 0);
    return Math.ceil((due.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  };

  // Manual bills. No paid check: a recurring bill has no settled state, and paying it rolls
  // nextDueDate forward — which is what drops it out of the 3-day window on its own.
  const manualAlerts = (data.recurringBills || [])
    .filter(bill => bill.isActive && !bill.id.startsWith('demo_'))
    .map(bill => ({ name: bill.name, daysLeft: getDaysLeft(bill.nextDueDate) }))
    .filter(b => b.daysLeft <= URGENCY_DAYS)
    .map(b => ({ ...b, overdue: b.daysLeft < 0 }));

  // CC bills. The statement figure and the due date both come from CardDuesService, so this banner
  // can't warn about an amount the Dashboard and Accounts disagree with — which it used to, on any
  // card that had redeemed its own points.
  //
  // A card in arrears alerts whatever its CURRENT statement's date says. Money left on a statement
  // older than this one is past due on its own terms — that date went by a cycle ago — so gating on
  // `daysToDue <= 3` would keep the banner silent for the twenty-odd days a rolled bill spends
  // waiting for the next due date to come round.
  const ccAlerts = getActiveCardDues(data.accounts, data.transactions)
    .filter(d => !d.account.id.startsWith('demo_'))
    .filter(d => d.daysToDue !== undefined && (d.overdue > 0 || (d.billed > 0 && d.daysToDue <= URGENCY_DAYS)))
    .map(d => ({ name: `${d.account.name} Payment`, daysLeft: d.daysToDue!, overdue: d.overdue > 0 || d.daysToDue! < 0 }));

  // Counted off an explicit flag rather than off the sign of daysLeft. A card with an unpaid older
  // statement AND a current one due next week has a positive daysLeft and is still overdue, and the
  // sign test would have filed it under "due within 3 days" — the softer of the two words.
  const allAlerts = [...manualAlerts, ...ccAlerts];
  const overdueCount = allAlerts.filter(a => a.overdue).length;
  const urgentCount = allAlerts.filter(a => !a.overdue).length;

  if (!visible || allAlerts.length === 0) return null;

  const summaryParts: string[] = [];
  if (overdueCount > 0) summaryParts.push(`${overdueCount} overdue`);
  if (urgentCount > 0) summaryParts.push(`${urgentCount} due within 3 days`);

  return (
    <TopAlert
      urgent={overdueCount > 0}
      icon={color => <BellRing size={20} style={{ color, flexShrink: 0 }} />}
      title={summaryParts.join(' · ')}
      subtitle="Tap to review bills"
      onOpen={() => { onNavigateToBills(); dismiss(); }}
      onDismiss={dismiss}
    />
  );
}
