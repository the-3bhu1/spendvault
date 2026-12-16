// The one place SpendVault sends a generateContent request to Gemini, so every AI feature (Ask Vault,
// the gift card check, the SMS filter, price and logo lookups, the key test) gets the same handling
// when Gemini is busy.
//
// Busy (a 5xx, usually 503 "high demand") is Google running out of capacity for ONE model, so after
// one retry on the user's model the request moves to fallback models with capacity of their own.
// gemini-flash-lite-latest (the default) currently points at 3.5 Flash-Lite, so the first fallback is
// an older Flash-Lite generation; the last is the Flash alias, which Google never retires.
//
// A model that hasn't answered within the per-model time limit is treated like a busy one: the
// request moves to the next model instead of letting one slow model use up the caller's whole wait.
// It isn't retried (another try would be just as slow). If every model is busy or slow, a slow-only
// run throws a TimeoutError, which callers already show as "Gemini took too long".
//
// Only "busy" and "slow" move on. Anything else from the user's model (a rejected key, a used-up quota, a
// retired model) is a real answer and is returned as it is, so callers can explain it. A fallback
// that fails for its own reasons (say it was retired for new keys) is skipped, and if none can
// answer, the user's model's busy response is returned: "busy" is the truth the user should see.

import { getGeminiModel } from './GeminiConfig';

export const FALLBACK_MODELS = ['gemini-3.1-flash-lite', 'gemini-flash-latest'];

const RETRY_PAUSE_MS = 1500;
// Generous enough for a grounded Search answer or a cold model; callers on a tighter budget pass less.
const DEFAULT_MODEL_TIMEOUT_MS = 15_000;

class ModelTimeout extends Error {}

// One request to one model, cut off after `ms`. The caller's `signal` still aborts it at once (and
// that abort is rethrown as is, so the caller sees its own timeout); only our own cut-off becomes a
// ModelTimeout, which moves on to the next model.
async function requestModel(model: string, key: string, payload: string, signal: AbortSignal | undefined, ms: number): Promise<GeminiResponse> {
  const ctl = new AbortController();
  let cutOff = false;
  const timer = setTimeout(() => { cutOff = true; ctl.abort(); }, ms);
  const forwardAbort = () => ctl.abort();
  if (signal?.aborted) ctl.abort(); else signal?.addEventListener('abort', forwardAbort, { once: true });
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: payload, signal: ctl.signal },
    );
    const json = await res.json().catch(() => null);
    if (cutOff) throw new ModelTimeout(); // the body was still arriving when time ran out
    return { status: res.status, json, model };
  } catch (e) {
    if (cutOff && !signal?.aborted) throw new ModelTimeout();
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}

export interface GeminiResponse {
  /** HTTP status of the response returned (0 never: transport failures throw). */
  status: number;
  /** Parsed JSON body, or null if it wasn't JSON. */
  json: any;
  /** The model that produced this response. */
  model: string;
}

export function isGeminiBusy(status: number, json: any): boolean {
  const code = json?.error?.code;
  return status >= 500 || (typeof code === 'number' && code >= 500) || json?.error?.status === 'UNAVAILABLE';
}

/**
 * POSTs `body` to generateContent: the user's model (retried once if busy), then the fallbacks,
 * each cut off after `modelTimeoutMs`. Throws when the request itself fails (no network, or
 * `signal` aborted) and a TimeoutError when every model was too slow or busy without a busy reply
 * from the user's model: callers decide what that means for their feature. `primaryTries: 1` skips
 * the retry, for callers on a tight timeout.
 */
export async function generateContent(
  key: string,
  body: unknown,
  opts: { signal?: AbortSignal; primaryTries?: number; modelTimeoutMs?: number } = {},
): Promise<GeminiResponse> {
  const modelTimeout = opts.modelTimeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS;
  const primary = getGeminiModel();
  const models = [primary, ...FALLBACK_MODELS.filter(m => m !== primary)];
  const payload = JSON.stringify(body);
  let primaryBusy: GeminiResponse | null = null;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const tries = i === 0 ? Math.max(1, opts.primaryTries ?? 2) : 1;
    for (let t = 0; t < tries; t++) {
      if (t > 0) await new Promise(r => setTimeout(r, RETRY_PAUSE_MS));
      let out: GeminiResponse;
      try {
        out = await requestModel(model, key, payload, opts.signal, modelTimeout);
      } catch (e) {
        if (!(e instanceof ModelTimeout)) throw e;
        console.warn(`Gemini: ${model} didn't answer within ${modelTimeout / 1000} s; trying the next model.`);
        break; // a slow model isn't retried
      }
      const { status, json } = out;
      const busy = isGeminiBusy(status, json);
      if (i === 0) {
        if (!busy) return out;
        primaryBusy = out;
      } else if (status < 400 && !json?.error) {
        console.warn(`Gemini: ${primary} is busy or slow; ${model} answered instead.`);
        return out;
      } else {
        if (!busy) console.warn(`Gemini: fallback ${model} failed (${status}); skipping it.`, json?.error);
        break; // one try per fallback, then the next one
      }
    }
  }
  // Nobody answered. A busy reply from the user's model is the truest thing to report; without
  // one, the user's model was slow, so this is a timeout.
  if (primaryBusy) return primaryBusy;
  throw new DOMException(`No Gemini model answered within ${modelTimeout / 1000} s`, 'TimeoutError');
}
