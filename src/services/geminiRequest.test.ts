import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let primary = 'gemini-flash-lite-latest';
vi.mock('./GeminiConfig', () => ({ getGeminiModel: () => primary }));
import { generateContent, FALLBACK_MODELS } from './geminiRequest';

// Each model answers with the next status from its own queue (the last one repeats). 'slow' never
// answers: it only ends when its request is aborted, like a hung connection.
function mockGemini(byModel: Record<string, (number | 'slow')[]>) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const model = url.match(/models\/([^:]+):/)![1];
    calls.push(model);
    const q = byModel[model] ?? [404];
    const status = q.length > 1 ? q.shift()! : q[0];
    if (status === 'slow') {
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    }
    const json = status === 200
      ? { candidates: [{ content: { parts: [{ text: `ok from ${model}` }] } }] }
      : { error: { code: status, status: status === 503 ? 'UNAVAILABLE' : 'OTHER' } };
    return { status, ok: status < 400, json: async () => json } as Response;
  }));
  return calls;
}

const run = async () => {
  const p = generateContent('k', { contents: [] });
  await vi.runAllTimersAsync();
  return p;
};

beforeEach(() => { vi.useFakeTimers(); primary = 'gemini-flash-lite-latest'; vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('generateContent', () => {
  it('uses only the user\'s model when it answers', async () => {
    const calls = mockGemini({ 'gemini-flash-lite-latest': [200] });
    expect((await run()).model).toBe('gemini-flash-lite-latest');
    expect(calls).toEqual(['gemini-flash-lite-latest']);
  });

  it('retries a busy model once before falling back', async () => {
    const calls = mockGemini({ 'gemini-flash-lite-latest': [503, 200] });
    expect((await run()).status).toBe(200);
    expect(calls).toEqual(['gemini-flash-lite-latest', 'gemini-flash-lite-latest']);
  });

  it('falls back to the next model while the user\'s model stays busy', async () => {
    const calls = mockGemini({ 'gemini-flash-lite-latest': [503], [FALLBACK_MODELS[0]]: [200] });
    const r = await run();
    expect(r.model).toBe(FALLBACK_MODELS[0]);
    expect(r.json.candidates[0].content.parts[0].text).toBe(`ok from ${FALLBACK_MODELS[0]}`);
    expect(calls).toEqual(['gemini-flash-lite-latest', 'gemini-flash-lite-latest', FALLBACK_MODELS[0]]);
  });

  it('skips a fallback that fails for its own reasons and tries the next', async () => {
    mockGemini({ 'gemini-flash-lite-latest': [503], [FALLBACK_MODELS[0]]: [404], [FALLBACK_MODELS[1]]: [200] });
    expect((await run()).model).toBe(FALLBACK_MODELS[1]);
  });

  it('reports the user\'s model as busy when no model can answer', async () => {
    mockGemini({ 'gemini-flash-lite-latest': [503], [FALLBACK_MODELS[0]]: [404], [FALLBACK_MODELS[1]]: [503] });
    const r = await run();
    expect(r).toMatchObject({ status: 503, model: 'gemini-flash-lite-latest' });
  });

  it('never falls back on a real answer: rejected key, used-up quota, retired model', async () => {
    for (const status of [400, 403, 429, 404]) {
      const calls = mockGemini({ 'gemini-flash-lite-latest': [status], [FALLBACK_MODELS[0]]: [200] });
      expect((await run()).status).toBe(status);
      expect(calls).toEqual(['gemini-flash-lite-latest']);
    }
  });

  it('does not use a fallback twice when it is also the user\'s model', async () => {
    primary = FALLBACK_MODELS[0];
    const calls = mockGemini({ [FALLBACK_MODELS[0]]: [503], [FALLBACK_MODELS[1]]: [200] });
    await run();
    expect(calls).toEqual([FALLBACK_MODELS[0], FALLBACK_MODELS[0], FALLBACK_MODELS[1]]);
  });

  it('moves on from a model that is too slow, without retrying it', async () => {
    const calls = mockGemini({ 'gemini-flash-lite-latest': ['slow'], [FALLBACK_MODELS[0]]: ['slow'], [FALLBACK_MODELS[1]]: [200] });
    const r = await run();
    expect(r.model).toBe(FALLBACK_MODELS[1]);
    expect(calls).toEqual(['gemini-flash-lite-latest', FALLBACK_MODELS[0], FALLBACK_MODELS[1]]);
  });

  it('times out when every model is slow', async () => {
    mockGemini({ 'gemini-flash-lite-latest': ['slow'], [FALLBACK_MODELS[0]]: ['slow'], [FALLBACK_MODELS[1]]: ['slow'] });
    const p = generateContent('k', {}, { modelTimeoutMs: 5000 });
    const done = expect(p).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.runAllTimersAsync();
    await done;
  });

  it('still says busy when the user\'s model was busy and the fallbacks were slow', async () => {
    mockGemini({ 'gemini-flash-lite-latest': [503], [FALLBACK_MODELS[0]]: ['slow'], [FALLBACK_MODELS[1]]: ['slow'] });
    expect(await run()).toMatchObject({ status: 503, model: 'gemini-flash-lite-latest' });
  });

  it("stops at once when the caller's own wait runs out, trying no other model", async () => {
    const calls = mockGemini({ 'gemini-flash-lite-latest': ['slow'], [FALLBACK_MODELS[0]]: [200] });
    const ctl = new AbortController();
    const p = generateContent('k', {}, { signal: ctl.signal, modelTimeoutMs: 10_000 });
    const done = expect(p).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(3000);
    ctl.abort();
    await done;
    expect(calls).toEqual(['gemini-flash-lite-latest']);
  });

  it('lets a transport failure through to the caller', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(generateContent('k', {})).rejects.toThrow('Failed to fetch');
  });
});
