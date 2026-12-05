import { describe, expect, it } from 'vitest';
import { compareVersions, parseReleaseNotes } from './AppUpdateService';

describe('compareVersions', () => {
  it('orders by major, then minor, then patch, numerically', () => {
    expect(compareVersions('v2.1.1', 'v2.1.0')).toBe(1);
    expect(compareVersions('v2.1.0', 'v2.1.1')).toBe(-1);
    expect(compareVersions('v2.10.0', 'v2.9.9')).toBe(1);
    expect(compareVersions('v3.0.0', 'v2.99.99')).toBe(1);
  });
  it('treats equal versions, with or without the v, as equal', () => {
    expect(compareVersions('v2.1.0', '2.1.0')).toBe(0);
    expect(compareVersions('V2.1.0', 'v2.1.0')).toBe(0);
  });
  it('counts a missing part as 0 and ignores a suffix', () => {
    expect(compareVersions('v2.1', 'v2.1.0')).toBe(0);
    expect(compareVersions('v2.1.1-beta', 'v2.1.0')).toBe(1);
  });
});

describe('parseReleaseNotes', () => {
  it('lists bullets, headings and plain lines, dropping blanks and markdown marks', () => {
    expect(parseReleaseNotes("## What's new\r\n\n- **Gift cards** as accounts\n* `MPIN` stays on the phone\nThanks for testing")).toEqual([
      { kind: 'heading', text: "What's new" },
      { kind: 'bullet', text: 'Gift cards as accounts' },
      { kind: 'bullet', text: 'MPIN stays on the phone' },
      { kind: 'text', text: 'Thanks for testing' },
    ]);
    expect(parseReleaseNotes('  \n-  \n')).toEqual([]);
  });
});
