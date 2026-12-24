import { describe, expect, it } from 'vitest';
import { getVendorParser } from '../src/services/ocr/vendors/index.js';

describe('sizes with two decimals are not prices', () => {
  it.each([
    'M2.6 x 0.45mm Pan Head Screw (8mm Length) - 6 Pack',
    'M10-1.25 x 30mm Hex Bolt 10 Pack',
    'Steel Shim 0.25 mm Thick 12 Pack',
    'Spacer 0.375" Length 4 Pack',
    'Spacer 0.25" Length 4 Pack',
  ])('keeps %s whole and reads the real price', (name) => {
    for (const text of [`${name}\nQty: 2\n$3.49\n$6.98`, `${name} $3.49 $6.98`]) {
      const parsed = getVendorParser('OTHER')(text, 'OTHER');
      expect(parsed!.items).toHaveLength(1);
      expect(parsed!.items[0]).toMatchObject({ name, unitPrice: 3.49, lineTotal: 6.98 });
    }
  });

  it('keeps a decimal size in a goBILDA invoice row', () => {
    const text = [
      'Qty Code/SKU Product Name Price Total',
      '3 2807-0811-0250 2807 Series Stainless Steel Shim (8mm ID x 11mm OD, 0.25mm Thickness) - 12 Pack',
      '$2.99 $8.97',
      'Subtotal $8.97',
    ].join('\n');
    expect(getVendorParser('GOBILDA')(text, 'GOBILDA')!.items[0]).toMatchObject({
      name: '2807 Series Stainless Steel Shim (8mm ID x 11mm OD, 0.25mm Thickness) - 12 Pack',
      quantity: 3,
      unitPrice: 2.99,
      lineTotal: 8.97,
    });
  });

  it('still reads ordinary prices, with or without a dollar sign', () => {
    const item = (text: string) => getVendorParser('OTHER')(text, 'OTHER')!.items[0];
    expect(item('Bracket\n1,234.50').unitPrice).toBe(1234.5);
    expect(item('Bracket\n$12.99 in stock').unitPrice).toBe(12.99);
  });
});
