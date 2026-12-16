import { describe, expect, it } from 'vitest';
import { classifyGeminiFailure } from './GeminiService';

describe('classifyGeminiFailure', () => {
  it("blames the key only when Google rejects it", () => {
    expect(classifyGeminiFailure(400, { details: [{ reason: 'API_KEY_INVALID' }] })).toBe('key');
    expect(classifyGeminiFailure(403)).toBe('key');
    expect(classifyGeminiFailure(400, { message: 'bad request' })).toBe('other');
  });

  it('tells a retired model, a used-up quota and an overloaded Gemini apart', () => {
    expect(classifyGeminiFailure(404)).toBe('model');
    expect(classifyGeminiFailure(429)).toBe('quota');
    expect(classifyGeminiFailure(503)).toBe('busy');
  });
});
