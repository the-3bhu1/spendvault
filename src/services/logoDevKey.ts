// Where the logo.dev SECRET key is kept: the OS keystore on the phone, localStorage only in the dev
// browser (see BrandmarkService for why it's a secret). Storage only, with no other imports, so both
// the Brand API code (BrandmarkService) and the name search (logoDevSearch) can read it without an
// import loop through LogoService.

import { NativeBiometric } from '@capgo/capacitor-native-biometric';
import { Capacitor } from '@capacitor/core';

const SECRET_SERVER = 'spendvault.logodev'; // keystore namespace
const WEB_DEV_SECRET = 'logo_dev_secret_dev'; // web-only fallback

const isNative = Capacitor.isNativePlatform();

export async function writeLogoDevSecret(key: string): Promise<void> {
  const trimmed = key.trim();
  if (isNative) {
    try { await NativeBiometric.deleteCredentials({ server: SECRET_SERVER }); } catch { /* none stored */ }
    if (trimmed) await NativeBiometric.setCredentials({ username: 'logodev', password: trimmed, server: SECRET_SERVER });
  } else {
    if (trimmed) localStorage.setItem(WEB_DEV_SECRET, trimmed);
    else localStorage.removeItem(WEB_DEV_SECRET);
  }
}

export async function getLogoDevSecret(): Promise<string | null> {
  try {
    if (isNative) {
      const { password } = await NativeBiometric.getCredentials({ server: SECRET_SERVER });
      return password || null;
    }
    return localStorage.getItem(WEB_DEV_SECRET) || null;
  } catch {
    return null;
  }
}
