import { useState } from 'react';
import { format } from 'date-fns';
import { Ticket } from 'lucide-react';
import { useFinance } from '../FinanceContext';
import { giftCardsToWatch, GIFT_CARD_WARN_DAYS } from '../services/GiftCardService';
import { formatCurrency } from '../utils';
import TopAlert from './TopAlert';

// Its own alert, not a line in the bills banner: a gift card isn't a bill (nothing is owed), so
// it has its own wording, its own once-a-day dismissal, and it opens the card in Accounts, not
// Upcoming Bills.
const STORAGE_KEY = 'spendvault_giftcard_alert_shown_date';

export default function GiftCardExpiryBanner({ onOpenAccount }: { onOpenAccount: (accountId: string) => void }) {
  const { data } = useFinance();
  const today = format(new Date(), 'yyyy-MM-dd');
  const [visible, setVisible] = useState(() => localStorage.getItem(STORAGE_KEY) !== today);

  // Cards with money left whose last day is within the week. An already-expired card isn't
  // announced: the money can't be spent any more, and its tile says "Expired".
  const expiring = giftCardsToWatch(data.accounts, data.transactions);
  if (!visible || expiring.length === 0) return null;

  const dismiss = () => {
    localStorage.setItem(STORAGE_KEY, today);
    setVisible(false);
  };

  const first = expiring[0];
  const when = (d: number) => (d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`);
  const left = expiring.reduce((s, g) => s + g.balance, 0);
  const title = expiring.length === 1
    ? `${first.account.name} expires ${when(first.daysLeft)}`
    : `${expiring.length} gift cards expire within ${GIFT_CARD_WARN_DAYS} days`;
  const subtitle = expiring.length === 1
    ? `${formatCurrency(first.balance)} left to spend · Tap to view`
    : `${formatCurrency(left)} left on them · Tap to view`;

  return (
    <TopAlert
      urgent={first.daysLeft <= 1}
      icon={color => <Ticket size={20} style={{ color, flexShrink: 0 }} />}
      title={title}
      subtitle={subtitle}
      onOpen={() => { onOpenAccount(first.account.id); dismiss(); }}
      onDismiss={dismiss}
    />
  );
}
