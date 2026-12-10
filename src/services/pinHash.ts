const PBKDF2_PREFIX = 'pbkdf2-sha256';
const PIN_ITERATIONS = 100_000;
const SALT_BYTES = 16;

const toHex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

const fromHex = (hex: string) => {
  const pairs = hex.match(/../g) ?? [];
  return new Uint8Array(pairs.map(p => parseInt(p, 16)));
};

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return toHex(new Uint8Array(digest));
}

async function pbkdf2Hex(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<string> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, 256);
  return toHex(new Uint8Array(bits));
}

export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  return `${PBKDF2_PREFIX}$${PIN_ITERATIONS}$${toHex(salt)}$${await pbkdf2Hex(pin, salt, PIN_ITERATIONS)}`;
}

export const isLegacyPinHash = (stored: string | undefined): boolean =>
  !!stored && !stored.startsWith(`${PBKDF2_PREFIX}$`);

export async function verifyPin(pin: string, stored: string | undefined): Promise<boolean> {
  if (!stored) return false;
  if (isLegacyPinHash(stored)) return (await sha256Hex(pin)) === stored;
  const [, iterations, salt, hash] = stored.split('$');
  const rounds = Number(iterations);
  if (!Number.isInteger(rounds) || rounds <= 0 || !salt || !hash) return false;
  return (await pbkdf2Hex(pin, fromHex(salt), rounds)) === hash;
}
