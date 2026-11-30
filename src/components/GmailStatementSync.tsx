import { useEffect } from 'react';
import { App as CapApp } from '@capacitor/app';
import { useStatementSync } from '../hooks/useStatementSync';
import { isGmailAvailable } from '../services/GmailAuth';
import { readGmailState } from '../services/GmailStatementService';

// The background half of Gmail statements (GmailStatementService.ts): shortly after launch and on
// every return to the app, look for any card whose statement is due. Nothing is shown; results
// appear on each card's statement screen, and Settings → Gmail Statements lists the last run.
// Without UI it can't ask Google for consent, so a lapsed grant only marks the connection as
// needing a reconnect there.
export const GmailStatementSync: React.FC = () => {
  const run = useStatementSync();
  useEffect(() => {
    const go = () => {
      if (!isGmailAvailable() || !readGmailState().connected) return;
      run('auto').catch(() => undefined);
    };
    // After launch settles: the splash, and card details being decrypted, which card matching reads.
    const t = setTimeout(go, 8000);
    const sub = CapApp.addListener('appStateChange', ({ isActive }) => { if (isActive) go(); });
    return () => { clearTimeout(t); void sub.then(h => h.remove()); };
  }, [run]);
  return null;
};
