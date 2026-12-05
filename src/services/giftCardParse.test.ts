import { describe, it, expect } from 'vitest';
import { parseVoucherText, findDates, cleanGeminiVoucher, mergeVoucherReadings } from './giftCardParse';

describe('parseVoucherText', () => {
  it('reads an e-gift card email laid out as a table (label above value)', () => {
    const lines = [
      'Congratulations! You have received a Croma E-Gift Card',
      'Card Number',
      '6001 2200 1234 5678',
      'Card PIN',
      '482913',
      'Amount',
      '₹1,000',
      'Valid Till',
      '05 Mar 2027',
      'For balance enquiry visit the brand website',
    ];
    expect(parseVoucherText(lines)).toEqual({
      brand: 'Croma', cardNumber: '6001220012345678', pin: '482913', value: 1000, expiry: '2027-03-05',
    });
  });

  it('reads number and PIN sharing one line, with labels and values inline', () => {
    const lines = [
      'Myntra Gift Card',
      'Card No: 7003 4400 9988 7766 PIN: 123456',
      'Value: Rs. 2,500.00',
      'Expiry Date: 31/12/2026',
    ];
    expect(parseVoucherText(lines)).toEqual({
      brand: 'Myntra', cardNumber: '7003440099887766', pin: '123456', value: 2500, expiry: '2026-12-31',
    });
  });

  it('reads an alphanumeric claim code', () => {
    const lines = ['amazon.in', 'Gift Card', 'Claim Code: AQ3X-7G9K5-N2PQ', 'Amount INR 500'];
    const out = parseVoucherText(lines);
    expect(out.cardNumber).toBe('AQ3X7G9K5N2PQ');
    expect(out.value).toBe(500);
    expect(out.pin).toBeUndefined();
  });

  it('falls back to the longest digit run and the latest date on a plastic card with no labels', () => {
    const lines = ['Lifestyle', '6080 1122 3344 5566', 'Issued 01/02/2026', '₹ 2000', 'Use before 01/02/2027'];
    const out = parseVoucherText(lines);
    expect(out.brand).toBe('Lifestyle');
    expect(out.cardNumber).toBe('6080112233445566');
    expect(out.value).toBe(2000);
    expect(out.expiry).toBe('2027-02-01');
  });

  it('fixes OCR letters inside a run of digits', () => {
    const out = parseVoucherText(['Card Number: 6OO1 22OO l234 5678', 'PIN: 48291O']);
    expect(out.cardNumber).toBe('6001220012345678');
    expect(out.pin).toBe('482910');
  });

  it('stops the card number at the next word', () => {
    expect(parseVoucherText(['Card No 1234 5678 9012 3456 Valid till 30/06/2027']).cardNumber).toBe('1234567890123456');
  });

  it('leaves out what it cannot place rather than guess', () => {
    expect(parseVoucherText(['Thank you for shopping with us'])).toEqual({});
  });
});

describe('findDates', () => {
  it('reads Indian day-first dates and month names', () => {
    expect(findDates('05/03/2027')).toEqual(['2027-03-05']);
    expect(findDates('5th March, 2027')).toEqual(['2027-03-05']);
    expect(findDates('March 5, 2027')).toEqual(['2027-03-05']);
    expect(findDates('2027-03-05')).toEqual(['2027-03-05']);
  });

  it('treats a month/year expiry as the last day of that month', () => {
    expect(findDates('Valid thru 02/27')).toEqual(['2027-02-28']);
  });

  it('rejects impossible dates', () => {
    expect(findDates('31/02/2027')).toEqual([]);
  });
});

describe('Gemini second pass', () => {
  it('cleans its answer: codes without spaces, rupees as a number, a real date, nulls dropped', () => {
    expect(cleanGeminiVoucher({
      brand: ' Croma ', cardNumber: '6001 2200-1234 5678', pin: 482913, value: '₹1,000', expiry: '2027-03-05',
    })).toEqual({ brand: 'Croma', cardNumber: '6001220012345678', pin: '482913', value: 1000, expiry: '2027-03-05' });
    expect(cleanGeminiVoucher({ brand: null, cardNumber: 'n/a', pin: '', value: -5, expiry: 'soon' })).toEqual({});
    expect(cleanGeminiVoucher('not json')).toEqual({});
  });

  it("wins on the fields it read, keeps the phone's where it left a blank, and names what it changed", () => {
    const { fields, corrected } = mergeVoucherReadings(
      { cardNumber: '6001220012345678', pin: '48291O', value: 1000 },
      { cardNumber: '6001220012345678', pin: '482910', expiry: '2027-03-05' },
    );
    expect(fields).toEqual({ cardNumber: '6001220012345678', pin: '482910', value: 1000, expiry: '2027-03-05' });
    expect(corrected.sort()).toEqual(['expiry', 'pin']);
  });
});
