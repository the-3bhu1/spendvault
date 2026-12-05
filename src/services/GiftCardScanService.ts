// Reading a gift card from a photo, in two passes:
//   1. On the phone: ML Kit reads the text (recognizeVoucherText) and parseVoucherText places the
//      fields. Nothing leaves the device.
//   2. Only for a user who has added a Gemini key AND agreed to send the photo: Gemini looks at the
//      same photo, given what pass 1 found, and corrects it. Its answer is cleaned up here and merged
//      field by field; a field it leaves blank keeps pass 1's value rather than being emptied.
// The photo itself is never stored.

import { getGeminiKey, getGeminiModel, hasGeminiKey } from './GeminiConfig';
import { recognizeVoucherText } from './CardScanService';
import { parseVoucherText, cleanGeminiVoucher, type VoucherFields } from './giftCardParse';

const CONSENT_KEY = 'spendvault_giftcard_gemini_consent';
export const hasGiftCardGeminiConsent = (): boolean => localStorage.getItem(CONSENT_KEY) === 'yes';
export const setGiftCardGeminiConsent = (ok: boolean) => localStorage.setItem(CONSENT_KEY, ok ? 'yes' : 'no');
/** Whether the user was asked already (either answer). Asked once; Settings → AI Features changes it after. */
export const askedGiftCardGeminiConsent = (): boolean => localStorage.getItem(CONSENT_KEY) !== null;
/** Forget the answer (the Gemini key was removed), so a key added later asks again. */
export const clearGiftCardGeminiConsent = () => localStorage.removeItem(CONSENT_KEY);

export const canReviewWithGemini = hasGeminiKey;

/** Pass 1. Null when on-device reading isn't available (not Android) or found nothing. */
export const readVoucherOnDevice = async (base64: string): Promise<VoucherFields | null> => {
  const lines = await recognizeVoucherText(base64);
  if (!lines || !lines.length) return null;
  return parseVoucherText(lines);
};

// ---- pass 2 ------------------------------------------------------------------------------------

const TIMEOUT_MS = 25_000;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    brand: { type: 'STRING', nullable: true },
    cardNumber: { type: 'STRING', nullable: true },
    pin: { type: 'STRING', nullable: true },
    value: { type: 'NUMBER', nullable: true },
    expiry: { type: 'STRING', nullable: true },
  },
};

const promptFor = (onDevice: VoucherFields | null) => `This photo shows a gift card or e-gift voucher (usually Indian). Read these fields from it:
- brand: the store or brand the card is for (e.g. "Croma", "Myntra", "Amazon"), not the issuer platform (not "Woohoo", "Qwikcilver", "Pine Labs") unless that is all it says.
- cardNumber: the card number, voucher code or claim code, letters and digits only, no spaces or dashes.
- pin: the card PIN / security code, if printed. null if there is none.
- value: the card's face value or amount in rupees, as a number.
- expiry: the date the card expires / is valid till, as YYYY-MM-DD. Indian dates are day first (05/03/2027 is 5 March 2027).

The phone's own text recognition already read:
${JSON.stringify(onDevice ?? {})}
It can confuse 0/O, 1/I/l, 5/S, 8/B and can miss or mix up fields. Check every field against the photo, correct what is wrong, and fill what is missing. Use null for anything the photo doesn't show; never invent a value.

Respond with ONLY strict minified JSON matching the schema.`;

export async function reviewGiftCardWithGemini(
  image: { base64: string; mimeType: string },
  onDevice: VoucherFields | null,
): Promise<VoucherFields> {
  const key = await getGeminiKey();
  if (!key) throw new Error('gemini: no key');
  const body = {
    contents: [{ parts: [{ inlineData: { mimeType: image.mimeType, data: image.base64 } }, { text: promptFor(onDevice) }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let j: any = null;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${getGeminiModel()}:generateContent?key=${key}`,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: controller.signal },
        );
        j = await res.json().catch(() => null);
      } catch {
        throw new Error('gemini: gift card request failed');
      }
      if (j?.error && (j.error.code === 503 || j.error.status === 'UNAVAILABLE')) {
        await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      break;
    }
  } finally {
    clearTimeout(timer);
  }
  if (!j || j.error) throw new Error('gemini: no usable gift card response');
  const txt: string = (j?.candidates?.[0]?.content?.parts || []).map((p: any) => p?.text || '').join('').trim();
  const match = txt.match(/\{[\s\S]*\}/);
  try {
    return cleanGeminiVoucher(JSON.parse(match ? match[0] : txt));
  } catch {
    throw new Error('gemini: unparseable gift card response');
  }
}
