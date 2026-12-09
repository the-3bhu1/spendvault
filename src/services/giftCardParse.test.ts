import { describe, it, expect } from 'vitest';
import { parseVoucherText as parseAt, findDates, cleanGeminiVoucher, mergeVoucherReadings, captureDate } from './giftCardParse';

const asOf = '2026-12-09';
const parseVoucherText = (lines: string[]) => parseAt(lines, { asOf });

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

  it("wins on the fields it read, keeps the phone's where it left a blank, and marks what it added or changed", () => {
    const { fields, marks } = mergeVoucherReadings(
      { cardNumber: '6001220012345678', pin: '48291O', value: 1000 },
      { cardNumber: '6001220012345678', pin: '482910', expiry: '2027-03-05' },
    );
    expect(fields).toEqual({ cardNumber: '6001220012345678', pin: '482910', value: 1000, expiry: '2027-03-05' });
    expect(marks).toEqual({ pin: 'corrected', expiry: 'added' });
  });

  it('turns a countdown into a date from the capture day, and drops a date already past', () => {
    expect(cleanGeminiVoucher({ expiry: null, expiresInDays: 93 }, { asOf })).toEqual({ expiry: '2027-03-12', expiryInDays: 93 });
    expect(cleanGeminiVoucher({ expiry: '2026-11-24' }, { asOf })).toEqual({});
  });

  it('never fills a number Gemini says is cut off, from either reading', () => {
    expect(cleanGeminiVoucher({ cardNumber: '12345678900000', cardNumberTruncated: true }, { asOf })).toEqual({ cardNumberCut: true });
    const { fields, marks } = mergeVoucherReadings({ cardNumber: '12345678901234' }, { cardNumberCut: true, pin: '111222' });
    expect(fields).toEqual({ cardNumberCut: true, pin: '111222' });
    expect(marks).toEqual({ pin: 'added' });
  });
});

describe('captureDate', () => {
  const today = '2026-12-09';
  it('reads the date in a screenshot file name', () => {
    expect(captureDate('Screenshot_20261120-160635.png', undefined, today)).toEqual({ date: '2026-11-20', fromImage: true });
    expect(captureDate('Screenshot_2026-11-20-16-06-35-123_com.app.jpg', undefined, today)).toEqual({ date: '2026-11-20', fromImage: true });
  });

  it("falls back to the file's date, then to today", () => {
    expect(captureDate('image.jpg', new Date(2026, 10, 30, 12).getTime(), today)).toEqual({ date: '2026-11-30', fromImage: true });
    expect(captureDate('image.jpg', undefined, today)).toEqual({ date: today, fromImage: false });
    expect(captureDate('Screenshot_20991231-000000.png', undefined, today)).toEqual({ date: today, fromImage: false });
  });
});

describe('voucher-app screenshots', () => {
  it('two-column number and code, a ₹ read as 7, a cut-off number and a countdown expiry', () => {
    const out = parseVoucherText([
      '16:06 4G l 33', 'trophy room', 'Vouchers (4) gift cards (1)', 'total savings: 7120', 'ACTIVE GIFT CARDS (1)',
      "Domino's", '7500 MARK AS USED', 'card number COde', '12345678901234. 556677 0', 'EXPIRES IN 93 DAYS',
      'EXPIRED/REDEEMED GIFT CARDS (7)', 'easy way to win more', 'invite friends, earn cashbacks', 'Win now',
    ]);
    expect(out).toEqual({ cardNumberCut: true, pin: '556677', expiry: '2027-03-12', expiryInDays: 93 });
  });

  it('labels with a Copy button between them and their values, the amount above its label, and a purchase date', () => {
    const out = parseVoucherText([
      '16:09 O 4G l 35', 'Myntra Card(s)', 'Click on the card for additional information', '24th Nov, 2026', '320', '320',
      'Shopping Amount', 'Myntra', 'Card Number', 'Copy', '6001 2200 1111 2222', 'Pin', 'Copy', '334455',
      'Add to Myntra 7', 'How to use', 'Share card detail', 'Send as gift',
    ]);
    expect(out).toEqual({ brand: 'Myntra', cardNumber: '6001220011112222', pin: '334455', value: 320 });
  });

  it('a voucher ID beside a claim code, and what is left of the card', () => {
    const out = parseVoucherText([
      '16:07 amazen e', 'shopping voucher', 'Amazon Shopping Voucher', 'Active Added', '2,150',
      'of T 4,000 remaining Updated 4 days ago', 'Till 28 Aug 2027', 'Gift Card Details', 'Voucher ID', '6000111122223333',
      'Voucher Code', 'ABC7DEFG7HJKL', 'Add to Wallet', 'Claim Voucher',
    ]);
    expect(out).toEqual({ brand: 'Amazon', cardNumber: 'ABC7DEFG7HJKL', value: 2150, expiry: '2027-08-28' });
  });

  it('keeps "e-gift" from biting into the word before it', () => {
    expect(parseVoucherText(['ACTIVE GIFT CARDS (1)']).brand).toBeUndefined();
    expect(parseVoucherText(['Croma E-Gift Card']).brand).toBe('Croma');
  });
});
