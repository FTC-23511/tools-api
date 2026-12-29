import type { Vendor } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { htmlToText, looksLikeHtml, normalizeWhitespace } from '../src/services/ocr/textExtract.js';
import { runReceiptExtraction } from '../src/services/ocr/pipeline.js';
import { getVendorParser } from '../src/services/ocr/vendors/index.js';
import { detectBrand } from '../src/services/sizeCatalog/source.js';
import { makeTextPdf } from './helpers/makePdf.js';
import { parseScrewSpec } from '../src/services/sizeCatalog/screws.js';

/**
 * Awkward spots in receipts, each reduced to the few lines that matter. Invented,
 * unless a comment says otherwise. Whole receipts are in fixtures/receipts, and
 * every library part is put through every layout in receiptScale.test.ts.
 */
function read(source: string, vendor: Vendor = 'OTHER') {
  const text = normalizeWhitespace(looksLikeHtml(source) ? htmlToText(source) : source);
  return getVendorParser(vendor)(text, vendor)!;
}
/** Items as [name, quantity, unit price, line total]. */
const items = (source: string, vendor?: Vendor) =>
  read(source, vendor).items.map((i) => [i.name, i.quantity, i.unitPrice, i.lineTotal]);

describe('what is not an item', () => {
  it('leaves out shipping, tax, discounts, refunds, fees and payments', () => {
    const receipt = `
      Order #1234
      Nylon Spacer 6mm
      Qty: 2
      $1.00
      $2.00
      Coupon TEAM10
      -$0.50
      Processing fee
      $0.30
      Shipping $5.00
      Estimated tax to be collected:
      $0.20
      Item(s) refund:
      $1.00
      Gift card
      ($3.00)
      Visa ending in 0000: December 2, 2026: $7.00
      Order Total: $7.00`;
    expect(items(receipt)).toEqual([['Nylon Spacer 6mm', 2, 1, 2]]);
    expect(read(receipt).orderTotal).toBe(7);
  });

  it('knows an unlabelled charge under the subtotal is not a purchase', () => {
    expect(items('Order\nHub\nQty: 2\n$3.00\n$6.00\nSubtotal $6.00\nEco levy\n$0.50\nTotal $6.50')).toEqual([
      ['Hub', 2, 3, 6],
    ]);
  });

  it('keeps a free item, at no cost', () => {
    expect(items('Order\nServo Horn × 1\nFree\nServo Wire × 2\n$6.00\nSubtotal\n$6.00')).toEqual([
      ['Servo Horn', 1, 0, 0],
      ['Servo Wire', 2, 3, 6],
    ]);
  });
});

describe('telling a quantity from a number in the name', () => {
  it('uses the prices when the quantity runs into the name', () => {
    const receipt = `
      SKU Item Qty Price Total
      1120-0004-0096 4 Hole U-Channel 3 $5.00 $15.00
      1123-0048-0096 Steel Shaft 96 1 $2.00 $2.00
      Subtotal $17.00`;
    expect(items(receipt, 'GOBILDA')).toEqual([
      ['4 Hole U-Channel', 3, 5, 15],
      ['Steel Shaft 96', 1, 2, 2],
    ]);
  });

  it('does not take a series number for a quantity', () => {
    // Some goBILDA names have a double space in them, which looks like a column.
    expect(items('1802  Series Servo Frame\n1802-0032-0001\n$9.99\nQty: 2\n$19.98', 'GOBILDA')).toEqual([
      ['1802 Series Servo Frame', 2, 9.99, 19.98],
    ]);
  });

  it('gives a leading quantity to the item below it', () => {
    const till = `
      12/02/2026 4:31 PM
      M3 X 10MM SCREW 4 @ 0.59 2.36
      LOCTITE BLUE 242 7.99
      2 X ZIP TIES 100CT 5.49 10.98
      SUBTOTAL 21.33
      TAX 2.18
      TOTAL 23.51
      CHANGE 0.00`;
    expect(items(till)).toEqual([
      ['M3 X 10MM SCREW', 4, 0.59, 2.36],
      ['LOCTITE BLUE 242', 1, 7.99, 7.99],
      ['ZIP TIES 100CT', 2, 5.49, 10.98],
    ]);
  });
});

describe('receipts that print one price per line', () => {
  it('checks against the subtotal whether it is for one or for all', () => {
    const order = (subtotal: string) => `Order\nHub\nQty: 2\n$3.00\nShaft\nQty: 3\n$5.00\nSubtotal ${subtotal}`;
    expect(items(order('$8.00'))).toEqual([
      ['Hub', 2, 1.5, 3],
      ['Shaft', 3, 1.67, 5],
    ]);
    expect(items(order('$21.00'))).toEqual([
      ['Hub', 2, 3, 6],
      ['Shaft', 3, 5, 15],
    ]);
  });

  it('trusts an unprinted Amazon quantity only when the prices add up', () => {
    const page = (subtotal: string) => `
      Order placed December 1, 2026
      Item(s) Subtotal:
      ${subtotal}
      2
      uxcell M3x10mm Socket Head Cap Screws 50pcs
      Sold by: uxcell
      $8.49$8.49
      Buy it again
      M3 x 16mm Button Head Screws 100pcs
      Sold by: Amazon.com Services, Inc
      $9.99$9.99
      Buy it again`;
    const stated = (subtotal: string) => read(page(subtotal)).items.map((i) => [i.quantity, i.quantityStated]);
    expect(stated('$26.97')).toEqual([[2, true], [1, true]]);
    // A second one was bought, but its badge didn't come along with the text.
    expect(stated('$36.96')).toEqual([[2, true], [1, false]]);
  });
});

describe('names and options', () => {
  it('adds the option that was picked to the name', () => {
    const receipt = `
      Order summary
      Parallel 20AWG Locking Servo Cable × 4
      300mm / Black
      $21.56
      Axon MAX MK2 × 1
      $74.99
      Subtotal
      $96.55`;
    expect(items(receipt, 'FERRA')).toEqual([
      ['Parallel 20AWG Locking Servo Cable - 300mm / Black', 4, 5.39, 21.56],
      ['Axon MAX MK2', 1, 74.99, 74.99],
    ]);
  });

  it('puts a wrapped name back together', () => {
    const receipt = `
      Zinc-Plated Steel Socket Head Screw (M4 x
      0.7mm, 8mm Length) - 25 Pack
      Qty: 2
      $2.99
      $5.98`;
    expect(items(receipt)).toEqual([
      ['Zinc-Plated Steel Socket Head Screw (M4 x 0.7mm, 8mm Length) - 25 Pack', 2, 2.99, 5.98],
    ]);
  });

  it('reads labelled prices without making them items', () => {
    const receipt = `
      M3 x 8mm Button Head Screws (100 pcs)
      Quantity: 2
      Item price: $5.99
      Item total: $11.98
      Order total: $11.98`;
    expect(items(receipt)).toEqual([['M3 x 8mm Button Head Screws (100 pcs)', 2, 5.99, 11.98]]);
  });
});

// From screenshots of receipts put through the OCR, which reads straight across
// the page and prints "×" as "x".
describe('photos and screenshots', () => {
  it('knows the total when it is read before the unit price', () => {
    const receipt = `
      2802 Series Zinc-Plated Steel Button Head Screw (M4 x 0.7mm, 8mm Length) - 25 Pack
      2802-0004-0008
      $8.97
      $2.99
      Qty: 3
      1314 Series Steel Set-Screw Hub (6mm Bore)
      1314-0016-0006
      $15.98
      $7.99
      Qty: 2
      Subtotal: $24.95`;
    expect(read(receipt, 'GOBILDA').items).toMatchObject([
      { sku: '2802-0004-0008', quantity: 3, unitPrice: 2.99, lineTotal: 8.97 },
      { sku: '1314-0016-0006', quantity: 2, unitPrice: 7.99, lineTotal: 15.98 },
    ]);
  });

  it('uses the column headings when the columns have run together', () => {
    const rows = `
      45 Degree Mounting Block 4 $31.96
      4 Hole Threaded Square Beam 2 $11.98
      M4 x 10mm Button Head Screws - 50 Pack 1 $6.49
      Subtotal: $50.43`;
    expect(items(`Product Quantity Price${rows}`, 'OFFSET')).toEqual([
      ['45 Degree Mounting Block', 4, 7.99, 31.96],
      ['4 Hole Threaded Square Beam', 2, 5.99, 11.98],
      ['M4 x 10mm Button Head Screws - 50 Pack', 1, 6.49, 6.49],
    ]);
    expect(items('Quantity Item Price\n3 4 Hole Threaded Square Beam $17.97\n1 Steel Shaft 96 $2.00')).toEqual([
      ['4 Hole Threaded Square Beam', 3, 5.99, 17.97],
      ['Steel Shaft 96', 1, 2, 2],
    ]);
  });

  it('puts right a misread quantity that the prices rule out', () => {
    // An 11 read as a 1. The second line is only discounted, so its 3 stands.
    const receipt = `
      M4 Socket Head Screw 2800-0004-0008 1 $2.50 $27.50
      M4 Button Head Screw 2802-0004-0008 3 $5.00 $10.00`;
    expect(items(receipt, 'GOBILDA').map(([, ...amounts]) => amounts)).toEqual([
      [11, 2.5, 27.5],
      [3, 5, 10],
    ]);
  });

  it('sees past specks and missing spaces', () => {
    expect(items('15mm Corner Cube - 8 Pack x 10 ~~ $38.40\nEDU Kit V2 x15 $192.45\nM3 x 10 $2.00')).toEqual([
      ['15mm Corner Cube - 8 Pack', 10, 3.84, 38.4],
      ['EDU Kit V2', 15, 12.83, 192.45],
      ['M3 x 10', 1, 2, 2],
    ]);
  });

  it('keeps an option and an old price with the item above them', () => {
    const receipt = `
      Parallel 20AWG Locking Servo Cable x 4
      300mm / Black
      FTCTEAM (-$2.40)
      $23.96
      $21.56
      XT30U Connectors (10 Pack) x 1
      $9.99
      Subtotal
      $31.55`;
    expect(items(receipt, 'FERRA')).toEqual([
      ['Parallel 20AWG Locking Servo Cable - 300mm / Black', 4, 5.39, 21.56],
      ['XT30U Connectors (10 Pack)', 1, 9.99, 9.99],
    ]);
  });
});

describe('SKUs', () => {
  it("reads all of REV's and goBILDA's, pack size included", () => {
    const skus = (source: string, vendor: Vendor) => read(source, vendor).items.map((i) => i.sku);
    expect(
      skus('REV-41-1359-PK100 M3 x 8mm Hex Cap Screws  Qty 2  $10.50  $21.00\nREV-31-1595 Control Hub  Qty 1  $250.00  $250.00', 'REV'),
    ).toEqual(['REV-41-1359-PK100', 'REV-31-1595']);
    expect(
      skus('2800-0004-0016-250PK M4 Screw  Qty 1  $19.99  $19.99\n5203-2402-0019 Motor  Qty 1  $43.00  $43.00', 'GOBILDA'),
    ).toEqual(['2800-0004-0016-250PK', '5203-2402-0019']);
  });

  it('reads a packing slip, which has no prices', () => {
    const slip = `
      REV Robotics
      Packing Slip
      REV-41-1359-PK100
      M3 x 8mm Hex Cap Screws - 100 Pack
      Qty: 2
      REV-31-1595
      Control Hub
      Qty: 1`;
    expect(read(slip, 'REV').items).toMatchObject([
      { sku: 'REV-41-1359-PK100', name: 'M3 x 8mm Hex Cap Screws - 100 Pack', quantity: 2 },
      { sku: 'REV-31-1595', name: 'Control Hub', quantity: 1 },
    ]);
  });
});

describe("Amazon's order page as a PDF", () => {
  const page = [
    'Order Summary',
    'Order placed October 9, 2026 Order # 000-0000000-0000000',
    'Item(s) Subtotal: $15.58',
    'Estimated tax to be',
    'collected:',
    '$1.60',
    'Grand Total: $17.18',
    'Return started',
    'Your refund will be processed when we receive your item.',
    'uxcell 4pcs HTD-3M Rubber Timing Belt 90 Teeth, 270mm Pitch Length x 6mm',
    'Width x 2.4mm Height, Closed Loop Pulley Timing Belt',
    'Sold by: Amadeo City',
    '$7.59',
    'Delivered October 12',
    'Your package was left near the front door or porch.',
    'GT2 Timing Belt 5Pcs',
    'Sold by: Arelene',
    '$7.99',
  ];
  const name =
    'uxcell 4pcs HTD-3M Rubber Timing Belt 90 Teeth, 270mm Pitch Length x 6mm Width x 2.4mm Height, Closed Loop Pulley Timing Belt';

  it('knows what is being returned, and only that', () => {
    expect(read(page.join('\n')).items.map((i) => [i.name, i.returnStarted])).toEqual([
      [name, true],
      ['GT2 Timing Belt 5Pcs', undefined],
    ]);
  });

  it("finds each item's product page behind its name", async () => {
    const url = 'https://www.amazon.com/dp/B0FH55D8X5?ref_=ppx_hzod_title&th=1';
    const buffer = makeTextPdf(page, [{ url, lines: [9, 10] }, { url: 'https://www.amazon.com/gp/aag/main?x', lines: [11] }]);
    const { parsed } = await runReceiptExtraction({ kind: 'pdf', buffer, vendor: 'OTHER' }, null);
    expect(parsed.items.map((i) => [i.name, i.productUrl])).toEqual([
      [name, 'https://www.amazon.com/dp/B0FH55D8X5'],
      ['GT2 Timing Belt 5Pcs', undefined],
    ]);
  });

  it('goes by who sold an item that has no known brand', () => {
    const brandOf = (itemText: string) =>
      detectBrand({ itemText, vendor: 'OTHER', receiptText: page.join('\n') });
    expect(brandOf('GT2 Timing Belt | Sold by: Arelene | $7.99')).toBe('Arelene');
    expect(brandOf('uxcell GT2 Timing Belt | Sold by: Amadeo City (seller profile) | $7.99')).toBe('uxcell');
    expect(brandOf('GT2 Timing Belt | Sold by: Amazon.com Services, Inc | $7.99')).toBeNull();
  });
});

describe('purchase dates', () => {
  it.each([
    ['Order placed February 10, 2026', '2026-02-10'],
    ['Date: 8/25/26', '2026-08-25'],
    // A part number with the shape of a date isn't one.
    ['Spacer 25-30-12\nOrdered Dec 1st 2026', '2026-12-01'],
  ])('reads %s as the day that is printed', (line, day) => {
    expect(read(`${line}\nHub\nQty: 1\n$1.00`).purchasedAt).toBe(`${day}T00:00:00.000Z`);
  });
});

describe('stores without a layout of their own here', () => {
  it('reads a numbered table that counts in packs, as McMaster-Carr does', () => {
    const table = [
      'McMaster-Carr',
      'Purchase Order 1203TEAM',
      'Line\tProduct\tOrdered\tPrice\tTotal',
      '1\t91290A115\tAlloy Steel Socket Head Screw, M3 x 0.5 mm Thread, 10 mm Long, Packs of 100\t2 packs\t$9.51\t$19.02',
      '2\t90592A085\tSteel Hex Nut, M3 x 0.5 mm Thread, Packs of 100\t1 pack\t$1.78\t$1.78',
      'Merchandise\t$20.80',
      'Shipping\t$8.50',
      'Total\t$29.30',
    ].join('\n');
    expect(read(table).items).toMatchObject([
      { sku: '91290A115', name: 'Alloy Steel Socket Head Screw, M3 x 0.5 mm Thread, 10 mm Long, Packs of 100', quantity: 2, unitPrice: 9.51, lineTotal: 19.02 },
      { sku: '90592A085', name: 'Steel Hex Nut, M3 x 0.5 mm Thread, Packs of 100', quantity: 1, unitPrice: 1.78, lineTotal: 1.78 },
    ]);
    expect(read(table).items).toHaveLength(2);
  });

  it('keeps a pack size that has its own column out of the quantity', () => {
    expect(items('M3 Lock Nut\t100 Pack\t2\t$3.00\t$6.00')).toMatchObject([[expect.any(String), 2, 3, 6]]);
  });

  it('does not take a count of items for one', () => {
    expect(items('M3 Hex Socket Cap Screws 440pcs\nQuantity 1\nItem price $12.99\nOrder total $12.99\n1 item $12.99')).toEqual([
      ['M3 Hex Socket Cap Screws 440pcs', 1, 12.99, 12.99],
    ]);
  });
});

// A viewer can paste anything, and the reader runs on the server's one thread.
it('is not held up by text that only looks like a receipt', () => {
  const start = performance.now();
  for (const text of ['Total '.repeat(30_000), '1.00 '.repeat(40_000), 'Hub\nQty: 2\n$1.00\n$2.00\n'.repeat(8_000)]) {
    read(`${text}!`, 'GOBILDA');
  }
  parseScrewSpec(`M3 screw ${'1/2 - '.repeat(150)}`);
  expect(performance.now() - start).toBeLessThan(5_000);
});
