import { describe, expect, it } from 'vitest';
import { factsOfExtraction, isSameReceipt, type ReceiptFacts } from '../src/services/duplicateReceipt.js';
import { getVendorParser } from '../src/services/ocr/vendors/index.js';

const facts = (over: Partial<ReceiptFacts> = {}): ReceiptFacts => ({
  date: '2026-12-01',
  total: 20.5,
  items: 'hubx2,beltx1',
  orderNumber: null,
  ...over,
});

describe('isSameReceipt', () => {
  it.each<[string, Partial<ReceiptFacts>, boolean]>([
    ['everything the same', {}, true],
    // The same order again a week later is a reorder.
    ['another date', { date: '2026-12-08' }, false],
    // A photo of it can misread an item, or miss the total.
    ['the same date and total', { items: 'hubx1' }, true],
    ['the same date and items', { total: null }, true],
    ['only the date the same', { total: 9, items: 'hubx1' }, false],
    ['no date, but the rest the same', { date: null }, true],
    ['no date, and only the total the same', { date: null, items: 'hubx1' }, false],
    ['no date, and only the items the same', { date: null, total: 9 }, false],
  ])('goes by the date first: %s', (_label, other, same) => {
    expect(isSameReceipt(facts(), facts(other))).toBe(same);
    expect(isSameReceipt(facts(other), facts())).toBe(same);
  });

  it('tells two orders from one day apart by their numbers', () => {
    const first = facts({ orderNumber: '111-0000000-0000001' });
    expect(isSameReceipt(first, facts({ orderNumber: '111-0000000-0000002' }))).toBe(false);
    // The same order after an item was cancelled.
    expect(isSameReceipt(first, facts({ orderNumber: '111-0000000-0000001', total: 9, items: 'hubx1' }))).toBe(true);
    expect(isSameReceipt(first, facts())).toBe(true);
  });

  it('does not take two unreadable receipts for the same one', () => {
    const unread = facts({ date: null, total: null, items: '' });
    expect(isSameReceipt(unread, unread)).toBe(false);
  });
});

describe('factsOfExtraction', () => {
  const read = (rawText: string) =>
    factsOfExtraction({
      method: 'PASTED_TEXT', rawText, usedClaude: false, parsed: getVendorParser('OTHER')(rawText, 'OTHER')!,
    });

  it.each([
    ['Order placed December 1, 2026 Order # 112-0000000-0000000', '112-0000000-0000000'],
    ['Thanks for your order!\nOrder #1234567', '1234567'],
    ['Order Number: R123456', 'R123456'],
    ['Order placed December 1, 2026', null],
  ])('finds the order number in %s', (heading, orderNumber) => {
    expect(read(`${heading}\nHub\nQty: 1\n$1.00\nTotal: $1.00`).orderNumber).toBe(orderNumber);
  });

  it('is the same however the items are ordered', () => {
    const one = read('Dec 1, 2026\nHub\nQty: 1\n$1.00\nBelt\nQty: 2\n$1.00\nTotal: $3.00');
    const two = read('Dec 1, 2026\nBelt\nQty: 2\n$1.00\nHub\nQty: 1\n$1.00\nTotal: $3.00');
    expect(one).toEqual(two);
    expect(one).toMatchObject({ date: '2026-12-01', total: 3 });
  });
});
