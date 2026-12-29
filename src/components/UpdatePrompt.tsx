import React, { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { APP_VERSION } from '../utils';
import { useBackClose } from '../hooks/useBackClose';
import {
  dailyUpdateCheck, downloadAndInstall, fetchAvailableUpdate, getUpdateSupport, openInstallSettings,
  MANUAL_CHECK_EVENT, parseReleaseNotes, type AvailableUpdate,
} from '../services/AppUpdateService';

// Offers a newer SpendVault from GitHub Releases (see AppUpdateService.ts). Mounted once in App:
// it runs the daily check on launch and on every return to the app, and Settings → About asks for
// a check on demand with `requestUpdateCheck()`.

type State =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'offer'; update: AvailableUpdate }
  | { kind: 'permission'; update: AvailableUpdate }
  | { kind: 'downloading'; update: AvailableUpdate; progress: number }
  | { kind: 'installing'; update: AvailableUpdate }
  | { kind: 'error'; update: AvailableUpdate | null; message: string }
  | { kind: 'upToDate' };

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export const UpdatePrompt: React.FC = () => {
  const [state, setState] = useState<State>({ kind: 'idle' });
  const stateRef = useRef(state);
  useEffect(() => { stateRef.current = state; }, [state]);

  const install = useCallback(async (update: AvailableUpdate) => {
    const { canInstall } = await getUpdateSupport();
    if (!canInstall) { setState({ kind: 'permission', update }); return; }
    setState({ kind: 'downloading', update, progress: 0 });
    try {
      await downloadAndInstall(update, progress => setState(s => s.kind === 'downloading' ? { ...s, progress } : s));
      // Android's installer is now on screen; once it finishes, the app restarts as the new version.
      setState({ kind: 'installing', update });
    } catch (e) {
      setState({ kind: 'error', update, message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  // The daily check: on launch, and whenever the app comes back to the foreground. Coming back is
  // also the moment the user returns from "Install unknown apps", so a pending install resumes then.
  useEffect(() => {
    const run = async () => {
      const s = stateRef.current;
      if (s.kind === 'permission') {
        const { canInstall } = await getUpdateSupport();
        if (canInstall) void install(s.update);
        return;
      }
      if (s.kind !== 'idle') return;
      const update = await dailyUpdateCheck();
      if (update && stateRef.current.kind === 'idle') setState({ kind: 'offer', update });
    };
    void run();
    const sub = CapApp.addListener('appStateChange', ({ isActive }) => { if (isActive) void run(); });
    return () => { void sub.then(h => h.remove()); };
  }, [install]);

  // A check on demand from Settings, which also says so when there's nothing newer.
  useEffect(() => {
    const onManual = async () => {
      setState({ kind: 'checking' });
      try {
        const update = await fetchAvailableUpdate();
        setState(update ? { kind: 'offer', update } : { kind: 'upToDate' });
      } catch (e) {
        setState({ kind: 'error', update: null, message: `Couldn't reach GitHub to check for updates. ${e instanceof Error ? e.message : ''}`.trim() });
      }
    };
    window.addEventListener(MANUAL_CHECK_EVENT, onManual);
    return () => window.removeEventListener(MANUAL_CHECK_EVENT, onManual);
  }, []);

  const close = () => setState({ kind: 'idle' });
  // The states with no button (checking, downloading) can't be dismissed, so Back does nothing there.
  useBackClose(() => { if (state.kind !== 'checking' && state.kind !== 'downloading') close(); }, state.kind !== 'idle');

  if (state.kind === 'idle') return null;

  let title = '';
  let body: React.ReactNode = null;
  let actions: { label: string; onClick: () => void; primary?: boolean }[] = [];

  switch (state.kind) {
    case 'checking':
      title = 'Checking for updates';
      body = <p className="confirm-dialog-message">One moment…</p>;
      break;
    case 'offer': {
      const { update } = state;
      const notes = parseReleaseNotes(update.notes);
      title = 'Update available';
      body = (
        <>
          <p className="confirm-dialog-message">
            SpendVault {update.version} is ready ({mb(update.sizeBytes)}). You have {APP_VERSION}. Your data stays as it is.
          </p>
          {notes.length > 0 && (
            // Only this list scrolls: the title, the version line and the buttons stay put.
            <ul className="update-notes" aria-label="What's new">
              {notes.map((n, i) => <li key={i} className={n.kind}>{n.text}</li>)}
            </ul>
          )}
        </>
      );
      actions = [
        { label: 'Later', onClick: close },
        { label: 'Update', onClick: () => void install(update), primary: true },
      ];
      break;
    }
    case 'permission':
      title = 'Allow the install';
      body = (
        <p className="confirm-dialog-message long">
          {'Android needs your OK for SpendVault to install its own updates. In the screen that opens, turn on "Allow from this source", then come back: the update continues on its own.'}
        </p>
      );
      actions = [
        { label: 'Cancel', onClick: close },
        { label: 'Open settings', onClick: () => void openInstallSettings(), primary: true },
      ];
      break;
    case 'downloading': {
      const pct = state.progress >= 0 ? Math.round(state.progress * 100) : null;
      title = `Downloading ${state.update.version}`;
      body = (
        <>
          <div className="update-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}>
            <div className={`update-progress-bar${pct === null ? ' indeterminate' : ''}`} style={pct === null ? undefined : { width: `${pct}%` }} />
          </div>
          <p className="confirm-dialog-message">{pct === null ? 'Downloading…' : `${pct}% of ${mb(state.update.sizeBytes)}`}</p>
        </>
      );
      break;
    }
    case 'installing':
      title = 'Install the update';
      body = <p className="confirm-dialog-message">Tap Update in Android's installer. SpendVault reopens as {state.update.version}.</p>;
      actions = [{ label: 'OK', onClick: close, primary: true }];
      break;
    case 'error': {
      const retry = state.update;
      title = 'Update failed';
      body = <p className="confirm-dialog-message long">{state.message}</p>;
      actions = retry
        ? [{ label: 'Close', onClick: close }, { label: 'Try again', onClick: () => void install(retry), primary: true }]
        : [{ label: 'OK', onClick: close, primary: true }];
      break;
    }
    case 'upToDate':
      title = 'Up to date';
      body = <p className="confirm-dialog-message">You have the latest SpendVault ({APP_VERSION}).</p>;
      actions = [{ label: 'OK', onClick: close, primary: true }];
      break;
  }

  return (
    <div className="confirm-dialog-overlay update-overlay">
      <div className="confirm-dialog update-dialog" role="dialog" aria-modal="true" aria-label={title}>
        <div className="confirm-dialog-body">
          <h3 className="confirm-dialog-title">{title}</h3>
          {body}
        </div>
        {actions.length > 0 && (
          <div className="confirm-dialog-actions" style={{ flexDirection: 'row' }}>
            {actions.map(a => (
              <button
                key={a.label}
                className={`confirm-dialog-btn ${a.primary ? 'confirm-dialog-btn-confirm' : 'confirm-dialog-btn-cancel'}`}
                onClick={a.onClick}
                style={{
                  width: `${100 / actions.length}%`,
                  color: a.primary ? 'var(--accent)' : undefined,
                  borderBottom: 'none',
                }}
              >
                {a.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
