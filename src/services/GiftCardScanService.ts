// Reading a gift card from a photo, in two passes:
//   1. On the phone: ML Kit reads the text (recognizeVoucherText) and parseVoucherText places the
//      fields. Nothing leaves the device.
//   2. Only for a user who has added a Gemini key AND agreed to send the photo: Gemini reads the
//      same photo on its own, without pass 1's answer. Its answer is cleaned up here and merged
//      field by field; a field it leaves blank keeps pass 1's value rather than being emptied.
// The photo itself is never stored.

import { getGeminiKey, getGeminiModel, hasGeminiKey } from './GeminiConfig';
import { recognizeVoucherText, canRecognizeTextOnDevice, scanDebugLog } from './CardScanService';
import { parseVoucherText, cleanGeminiVoucher, type VoucherFields } from './giftCardParse';

const CONSENT_KEY = 'spendvault_giftcard_gemini_consent';
export const hasGiftCardGeminiConsent = (): boolean => localStorage.getItem(CONSENT_KEY) === 'yes';
export const setGiftCardGeminiConsent = (ok: boolean) => localStorage.setItem(CONSENT_KEY, ok ? 'yes' : 'no');
/** Whether the user was asked already (either answer). Asked once; Settings → AI Features changes it after. */
export const askedGiftCardGeminiConsent = (): boolean => localStorage.getItem(CONSENT_KEY) !== null;
/** Forget the answer (the Gemini key was removed), so a key added later asks again. */
export const clearGiftCardGeminiConsent = () => localStorage.removeItem(CONSENT_KEY);

export const canReviewWithGemini = hasGeminiKey;
export const canReadVoucherOnDevice = canRecognizeTextOnDevice;

/** Pass 1. Null when on-device reading isn't available (not Android) or found nothing. */
export const readVoucherOnDevice = async (base64: string, asOf: string): Promise<VoucherFields | null> => {
  const lines = await recognizeVoucherText(base64);
  if (!lines || !lines.length) return null;
  const parsed = parseVoucherText(lines, { asOf });
  scanDebugLog('parsed on device', parsed);
  return parsed;
};

// ---- pass 2 ------------------------------------------------------------------------------------

const TIMEOUT_MS = 25_000;

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    brand: { type: 'STRING', nullable: true },
    cardNumber: { type: 'STRING', nullable: true },
    cardNumberTruncated: { type: 'BOOLEAN', nullable: true },
    pin: { type: 'STRING', nullable: true },
    value: { type: 'NUMBER', nullable: true },
    expiry: { type: 'STRING', nullable: true },
    expiresInDays: { type: 'INTEGER', nullable: true },
  },
};

const promptFor = (asOf: string) => `This image shows a gift card or e-gift voucher (usually Indian), often a screenshot of the app it was bought in. It was captured on ${asOf}. Read these fields from it:
- brand: the store or brand the card is for (e.g. "Croma", "Myntra", "Amazon"), not the issuer platform (not "Woohoo", "Qwikcilver", "Pine Labs") unless that is all it says.
- cardNumber: the code the card is redeemed with, letters and digits only, no spaces or dashes. When the card shows a card number and a separate PIN or "code", the card number goes here and that code is the pin. When it shows a voucher ID or reference number and a separate voucher code or claim code, the code goes here and the ID is ignored.
- cardNumberTruncated: true when the card number is visibly cut off on screen (it ends in "…" or is shortened to fit), otherwise false.
- pin: the card PIN / security code, if printed. null if there is none.
- value: the balance left on the card now, in rupees, as a number. When both what is left and the original amount are shown (e.g. "₹3,398 of ₹4,500 remaining"), use what is left. The ₹ sign is not a digit.
- expiry: the date the card expires / is valid till, as YYYY-MM-DD. Indian dates are day first (05/03/2027 is 5 March 2027). A purchase, issue, order or "updated" date is never the expiry. null when the card only shows a countdown.
- expiresInDays: when the card says it expires in N days (a countdown), N. Otherwise null.

Use null for anything the image doesn't show; never invent a value.

Respond with ONLY strict minified JSON matching the schema.`;

export async function reviewGiftCardWithGemini(
  image: { base64: string; mimeType: string },
  asOf: string,
  signal?: AbortSignal,
): Promise<VoucherFields> {
  const key = await getGeminiKey();
  if (!key) throw new Error('gemini: no key');
  const body = {
    contents: [{ parts: [{ inlineData: { mimeType: image.mimeType, data: image.base64 } }, { text: promptFor(asOf) }] }],
    generationConfig: { temperature: 0, responseMimeType: 'application/json', responseSchema: RESPONSE_SCHEMA },
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  signal?.addEventListener('abort', () => controller.abort());
  let j: any = null;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${getGeminiModel()}:generateContent`,
          { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(body), signal: controller.signal },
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
  if (!j || j.error) {
    scanDebugLog('gemini error', j?.error ?? 'no response');
    throw new Error('gemini: no usable gift card response');
  }
  const txt: string = (j?.candidates?.[0]?.content?.parts || []).map((p: any) => p?.text || '').join('').trim();
  scanDebugLog('gemini raw', txt);
  const match = txt.match(/\{[\s\S]*\}/);
  try {
    const cleaned = cleanGeminiVoucher(JSON.parse(match ? match[0] : txt), { asOf });
    scanDebugLog('gemini cleaned', cleaned);
    return cleaned;
  } catch {
    throw new Error('gemini: unparseable gift card response');
  }
}
