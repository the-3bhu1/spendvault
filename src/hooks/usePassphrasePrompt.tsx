import { useCallback, useRef, useState } from 'react';
import PassphraseDialog, { type PassphraseRequest } from '../components/PassphraseDialog';

interface Pending {
  id: number;
  request: PassphraseRequest;
  resolve: (completed: boolean) => void;
}

export function usePassphrasePrompt() {
  const [pending, setPending] = useState<Pending | null>(null);
  const nextId = useRef(0);

  const askPassphrase = useCallback((request: PassphraseRequest) => new Promise<boolean>(resolve => {
    nextId.current += 1;
    setPending({ id: nextId.current, request, resolve });
  }), []);

  const passphraseDialog = pending && (
    <PassphraseDialog
      key={pending.id}
      request={pending.request}
      onDone={completed => { pending.resolve(completed); setPending(null); }}
    />
  );

  return { askPassphrase, passphraseDialog };
}

export const encryptBackupRequest = (run: PassphraseRequest['run']): PassphraseRequest => ({
  mode: 'create',
  title: 'Encrypt backup',
  message: 'Backups hold your card numbers, gift-card PINs and bank details, so they are encrypted. Choose a passphrase of at least 8 characters.\n\nYou need it to restore. If you forget it, nobody can open this backup, SpendVault included.',
  confirmLabel: 'Encrypt',
  busyLabel: 'Encrypting…',
  run,
});

export const unlockBackupRequest = (run: PassphraseRequest['run']): PassphraseRequest => ({
  mode: 'enter',
  title: 'Encrypted backup',
  message: 'Enter the passphrase this backup was made with.',
  confirmLabel: 'Unlock',
  busyLabel: 'Decrypting…',
  run,
});
