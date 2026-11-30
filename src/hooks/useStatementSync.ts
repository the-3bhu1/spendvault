import { useCallback, useEffect, useRef, useState } from 'react';
import { useFinance } from '../FinanceContext';
import {
  GMAIL_STATE_EVENT, mergeFound, readGmailState, syncStatements, type GmailState, type SyncOutcome,
} from '../services/GmailStatementService';

/** The Gmail statement sync, run against the live ledger. One run at a time across the whole app. */
let running: Promise<SyncOutcome[]> | null = null;

export function useStatementSync() {
  const { data, updateAccount } = useFinance();
  // Read at save time, not at the start of the run: the run spans network round trips.
  const dataRef = useRef(data);
  useEffect(() => { dataRef.current = data; }, [data]);

  const run = useCallback(async (mode: 'auto' | 'manual'): Promise<SyncOutcome[]> => {
    if (running) return running;
    running = syncStatements({
      accounts: dataRef.current.accounts,
      transactions: dataRef.current.transactions,
      mode,
      saveFound: (accountId, found) => {
        const live = dataRef.current.accounts.find(a => a.id === accountId);
        if (live) updateAccount(mergeFound(live, found));
      },
    });
    try {
      return await running;
    } finally {
      running = null;
    }
  }, [updateAccount]);

  return run;
}

/** The connection state (this device), kept current as runs and Settings change it. */
export function useGmailState(): GmailState {
  const [state, setState] = useState(readGmailState);
  useEffect(() => {
    const on = () => setState(readGmailState());
    window.addEventListener(GMAIL_STATE_EVENT, on);
    return () => window.removeEventListener(GMAIL_STATE_EVENT, on);
  }, []);
  return state;
}
