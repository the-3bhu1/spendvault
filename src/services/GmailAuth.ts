import { Capacitor, registerPlugin } from '@capacitor/core';

// Read-only Gmail access, for fetching credit card statements (GmailStatementService.ts).
//
// Android: GmailAuthPlugin.kt, Google's Android authorization API. Nothing secret is in the app;
// Google recognises it by package name and signing key (an "Android" OAuth client in the Cloud
// project). The browser (development only): Google Identity Services' token client, which needs a
// "Web application" OAuth client whose ID is in VITE_GOOGLE_WEB_CLIENT_ID (.env.local) with
// http://localhost:5173 as an authorised origin. Without that ID, Gmail is Android-only.
//
// Tokens are short-lived access tokens kept in memory, never stored.

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';

interface GmailAuthPlugin {
  authorize(o: { interactive: boolean }): Promise<{ accessToken?: string; needsConsent?: boolean }>;
  clearToken(o: { token: string }): Promise<void>;
}
const Native = registerPlugin<GmailAuthPlugin>('GmailAuth');

const WEB_CLIENT_ID = import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined;
const onAndroid = () => Capacitor.getPlatform() === 'android';

export const isGmailAvailable = () => onAndroid() || (!Capacitor.isNativePlatform() && !!WEB_CLIENT_ID);

export class GmailConsentNeeded extends Error {
  constructor() { super('Gmail needs you to sign in again.'); }
}

// ---- browser (development) -----------------------------------------------------------------------

interface TokenResponse { access_token?: string; expires_in?: number; error?: string; error_description?: string }
interface TokenClient { requestAccessToken(o?: { prompt?: string }): void }
interface GoogleOAuth2 {
  initTokenClient(o: { client_id: string; scope: string; callback: (r: TokenResponse) => void; error_callback?: (e: { message?: string }) => void }): TokenClient;
}

let gisLoaded: Promise<GoogleOAuth2> | null = null;
const loadGis = () => {
  gisLoaded ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true;
    s.onload = () => {
      const oauth2 = (window as unknown as { google?: { accounts?: { oauth2?: GoogleOAuth2 } } }).google?.accounts?.oauth2;
      if (oauth2) resolve(oauth2); else reject(new Error('Google sign-in did not load.'));
    };
    s.onerror = () => { gisLoaded = null; reject(new Error('Google sign-in did not load.')); };
    document.head.append(s);
  });
  return gisLoaded;
};

let webToken: { token: string; expiresAt: number } | null = null;

const webAuthorize = async (interactive: boolean): Promise<string> => {
  if (webToken && webToken.expiresAt > Date.now() + 60_000) return webToken.token;
  // The browser can't renew a token without a click, so a background run just reports it.
  if (!interactive) throw new GmailConsentNeeded();
  const oauth2 = await loadGis();
  return new Promise((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: WEB_CLIENT_ID!,
      scope: GMAIL_SCOPE,
      callback: r => {
        if (!r.access_token) { reject(new Error(r.error_description || r.error || 'Gmail access was not granted.')); return; }
        webToken = { token: r.access_token, expiresAt: Date.now() + (r.expires_in ?? 3600) * 1000 };
        resolve(r.access_token);
      },
      error_callback: e => reject(new Error(e.message || 'Gmail sign-in was closed.')),
    });
    client.requestAccessToken({ prompt: '' });
  });
};

// ---- both ----------------------------------------------------------------------------------------

/** An access token for Gmail. `interactive` may show Google's consent screen; without it, a lapsed
 *  grant throws GmailConsentNeeded instead. */
export const getGmailToken = async (interactive: boolean): Promise<string> => {
  if (!onAndroid()) {
    if (!WEB_CLIENT_ID) throw new Error('Gmail is available in the Android app.');
    return webAuthorize(interactive);
  }
  const r = await Native.authorize({ interactive });
  if (r.accessToken) return r.accessToken;
  throw new GmailConsentNeeded();
};

/** Forget a token Gmail rejected, so the next getGmailToken() gets a fresh one. */
export const dropGmailToken = async (token: string) => {
  if (onAndroid()) await Native.clearToken({ token }).catch(() => undefined);
  else if (webToken?.token === token) webToken = null;
};

/** Disconnect: revokes the app's Gmail access at Google, so reconnecting asks for consent again. */
export const revokeGmail = async () => {
  try {
    const token = await getGmailToken(false);
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
    await dropGmailToken(token);
  } catch {
    // No live grant to revoke: already disconnected as far as Google is concerned.
  }
  webToken = null;
};
