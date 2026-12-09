import { describe, expect, it } from 'vitest';
import { matchDescriptions } from './DescriptionSuggestions';

describe('matchDescriptions', () => {
  const pool = ['Instant Cashback: Curd', 'UPI from Niveditha(Curd)', 'Curdles cafe', 'Curd', 'Bean curd', 'Curd'];

  it('puts the typed text itself first when keepTyped is on', () => {
    expect(matchDescriptions(pool, 'Curd', { keepTyped: true })).toEqual([
      'Curd', 'Curdles cafe', 'Instant Cashback: Curd', 'UPI from Niveditha(Curd)', 'Bean curd',
    ]);
  });

  it('matches the typed text in any case', () => {
    expect(matchDescriptions(pool, 'curd', { keepTyped: true })[0]).toBe('Curd');
  });

  it('leaves the typed text out by default', () => {
    expect(matchDescriptions(pool, 'curd')).not.toContain('Curd');
  });

  it('ranks a match inside a word after a match at a word start', () => {
    expect(matchDescriptions(['Swiggy Instamart', 'Instamart'], 'mart')).toEqual(['Swiggy Instamart', 'Instamart']);
    expect(matchDescriptions(['Walmart', 'Mart Express'], 'mart')).toEqual(['Mart Express', 'Walmart']);
  });

  it('keeps pool order within a rank, and the limit', () => {
    expect(matchDescriptions(['Tea b', 'Tea a', 'Tea c'], 'tea', { limit: 2 })).toEqual(['Tea b', 'Tea a']);
  });

  it('waits for two characters and treats regex characters literally', () => {
    expect(matchDescriptions(pool, 'c')).toEqual([]);
    expect(matchDescriptions(['a (b) c', 'abc'], '(b)')).toEqual(['a (b) c']);
  });
});
