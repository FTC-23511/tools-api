import { readFileSync } from 'node:fs';
import type { BeltEntry } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { buildBeltCatalog } from '../src/modules/belts/service.js';
import { parseBeltSpec } from '../src/services/sizeCatalog/belts.js';
import { readQuantity } from '../src/services/sizeCatalog/quantity.js';
import {
  cleanProductUrl,
  detectBrand,
  extractProductLinks,
  linkForItem,
} from '../src/services/sizeCatalog/source.js';
import { toBeltEntry, type CatalogLine } from '../src/services/sizeCatalog/sync.js';

describe('parseBeltSpec', () => {
  // [name, pitch, length, width, teeth]
  it.each<[string, number | null, number | null, number | null, number | null]>([
    ['2mm Pitch GT2 Timing Belt (6mm Width, 184mm Pitch Length, 92 Tooth)', 2, 184, 6, 92],
    ['3403 Series 3mm HTD Pitch Timing Belt (15mm Width, 204mm Pitch Length, 68 Tooth)', 3, 204, 15, 68],
    ['uxcell HTD 5M Timing Belt 450mm Pitch Length 15mm Width 90 Teeth Closed Loop', 5, 450, 15, 90],
    ['MECCANIXITY GT2 Timing Belt 6mm Width 200mm Closed Loop for 3D Printer Pulley 5Pcs', 2, 200, 6, null],
    ['uxcell HTD3M Timing Belt Pitch Length 225mm Width 9mm 75 Teeth', 3, 225, 9, 75],
    ['225-3M-09 HTD Timing Belt', 3, 225, 9, null],
    ['V-Belt Guys 450-5M-15 Timing Belt', 5, 450, 15, null],
    ['GT2 Timing Belt 6mm Width 280mm', 2, 280, 6, null],
    ['HTD 5M Timing Belt 80 Teeth 15mm Width', 5, 400, 15, 80],
    ['Timing Belt 6mm Width 280mm Length', null, 280, 6, null],
    ['GT2 Timing Belt', 2, null, null, null],
    ['HTD 3M Timing Belt 300mm 450mm Assortment', 3, null, null, null],
  ])('reads %s', (name, pitchMm, lengthMm, widthMm, teeth) => {
    expect(parseBeltSpec(name)).toMatchObject({ pitchMm, lengthMm, widthMm, teeth });
  });

  it('marks cut lengths as open-ended and converts metres', () => {
    expect(parseBeltSpec('2mm Pitch GT2 Timing Belt (6mm Width, 5 meter Cut-Length)')).toMatchObject({
      pitchMm: 2,
      lengthMm: 5000,
      openEnded: true,
    });
  });

  // Names from the team's own Amazon orders.
  it.each<[string, 'GT2' | 'HTD', number, number, number]>([
    ['uxcell 10pcs 2GT Timing Belt Closed Loop Rubber Belts 172-2GT-6, 6mm Width x 172mm Length, 3D Printer Timing Belt', 'GT2', 2, 172, 10],
    ['uxcell 10pcs 2GT Timing Belt Closed Loop Rubber Belts 350-2GT-6', 'GT2', 2, 350, 10],
    ['uxcell 2pcs 2GT Timing Belt Closed Loop Rubber Belts 480-2GT-6, 6mm Width x 480mm Length, 3D Printer Timing Belt', 'GT2', 2, 480, 2],
    ['MECCANIXITY 5Pcs 320mm GT-2 Timing Belt 6mm Width 2mm Pitch Closed Loop', 'GT2', 2, 320, 5],
    ['5PCS/Pack Synchronous Belt, 3D Printer Timing Belt GT2-6-440MM Rubber Ring Closed Synchronous Belt 3D Printers Parts', 'GT2', 2, 440, 5],
    ['84mm-GT2-6 Closed Loop Timing Belt, GT2 Belt Replacement Printer Belt Timing Belt for Laser/Inkjet Printer', 'GT2', 2, 84, 1],
    ['uxcell 4pcs HTD-3M Rubber Timing Belt 90 Teeth, 270mm Pitch Length x 6mm Width x 2.4mm Height, Closed Loop Pulley Timing Belt', 'HTD', 3, 270, 4],
    ['uxcell 5pcs HTD-3M Rubber Timing Belt 48 Teeth, 144mm Pitch Length x 6mm Width x 2.4mm Height, Closed Loop Pulley Timing Belt', 'HTD', 3, 144, 5],
  ])('reads %s', (name, profile, pitchMm, lengthMm, pieces) => {
    expect(parseBeltSpec(name)).toMatchObject({ profile, pitchMm, lengthMm, widthMm: 6 });
    expect(
      readQuantity({ text: name, orderQuantity: 1, orderQuantityStated: true, fromPhoto: false }).suggestedQuantity,
    ).toBe(pieces);
  });

  it.each([
    'WINSINN GT2 Timing Belt Pulley 16 Teeth, 5mm Bore, for 10mm Width Belt - Ideal for Robotics (5-Pack)',
    'Timing Belt Idler Pulley for 2mm Pitch GT2, 6mm Width Belt - 4 Pack',
    'Steel Belt-Clamp for 2mm Pitch GT2 Timing Belt - 2 Pack',
    'Ball-Bearing Idler Arm (for 2mm Pitch GT2, 6mm Width Belt)',
    '5mm Pitch HTD Timing Belt & Pulley Starter Pack (8mm REX Bore)',
    '4 Stage Viper-Slide Kit (Belt-Driven, 336mm Slides)',
    '3405 Series Round Belt (5mm Cord Diameter, 95mm Circumference)',
    'XL Pitch Timing Belt (3/8" Width, 10\' Cut-Length)',
    'V-Belt Guys order shipping',
    '5203 Series Yellow Jacket Planetary Gear Motor (19.2:1 Ratio)',
  ])('ignores %s', (name) => {
    expect(parseBeltSpec(name)).toBeNull();
  });

  it('reads pitch, length and width from every timing belt in the scraped catalogs', () => {
    const names = new Set<string>();
    for (const file of ['gobilda', 'servocity']) {
      const parts = JSON.parse(readFileSync(`prisma/data/${file}-parts.json`, 'utf8')) as Array<{
        name: string;
      }>;
      for (const { name } of parts) names.add(name);
    }
    const isTrackedBelt = (n: string) => /^(?:\d{4} Series )?[235]mm (?:Pitch|HTD).*Timing Belt \(/.test(n);
    const belts = [...names].filter(isTrackedBelt);
    expect(belts.length).toBeGreaterThanOrEqual(25);
    for (const name of belts) {
      const spec = parseBeltSpec(name);
      expect(spec, name).not.toBeNull();
      expect([spec!.pitchMm, spec!.lengthMm, spec!.widthMm], name).not.toContain(null);
    }
    // And nothing else in either catalog is mistaken for one.
    expect([...names].filter((n) => parseBeltSpec(n) !== null).sort()).toEqual(belts.sort());
  });
});

describe('readQuantity', () => {
  const read = (text: string, over = {}) =>
    readQuantity({ text, orderQuantity: 2, orderQuantityStated: true, fromPhoto: false, ...over });

  it.each([
    'GT2 Belt - 5 Pack',
    'GT2 Belt (Pack of 5)',
    'GT2 Belt, Packs of 5',
    'GT2 Belt 5Pcs',
    'GT2 Belt 5 pieces',
    'BELT-PK5',
  ])('multiplies by the pack size in %s without asking', (text) => {
    expect(read(text)).toEqual({ packSize: 5, suggestedQuantity: 10, doubts: [] });
  });

  it('asks when no pack size is given, because belts are rarely sold singly', () => {
    expect(read('GT2 Belt 200mm').doubts).toEqual(['PACK_SIZE_MISSING']);
  });

  it('asks about every other kind of doubt', () => {
    expect(read('Belt 5 Pack 10pcs').doubts).toEqual(['PACK_SIZE_CONFLICT']);
    expect(read('Belt 5 Pack', { orderQuantityStated: false }).doubts).toEqual(['ORDER_QUANTITY_MISSING']);
    expect(read('Belt 2 Pack').doubts).toEqual(['ORDER_QUANTITY_MATCHES_PACK']);
    expect(read('Belt 5 Pack', { fromPhoto: true }).doubts).toEqual(['READ_FROM_PHOTO']);
  });
});

describe('brand and link', () => {
  it.each([
    ['uxcell GT2 belt', 'uxcell'],
    ['MECCANIXITY GT2 belt', 'MECCANIXITY'],
    ['Mecanixxty GT2 belt', 'MECCANIXITY'],
    ['VBeltGuys 225-3M-09', 'V-Belt Guys'],
  ])('reads the brand in %s', (itemText, brand) => {
    expect(detectBrand({ itemText, vendor: 'OTHER' })).toBe(brand);
  });

  it('falls back to the store named on the receipt, but never picks between two', () => {
    const itemText = '225-3M-09 HTD Timing Belt';
    expect(detectBrand({ itemText, vendor: 'OTHER', receiptText: 'Thanks from V-Belt Guys!' })).toBe('V-Belt Guys');
    expect(detectBrand({ itemText, vendor: 'OTHER', receiptText: 'V-Belt Guys, uxcell' })).toBeNull();
    expect(detectBrand({ itemText, vendor: 'OTHER' })).toBeNull();
  });

  it('keeps only clean product links from known stores', () => {
    expect(cleanProductUrl('https://www.amazon.com/Some-Belt/dp/B07ABCDEF1/ref=x?token=secret')).toBe(
      'https://www.amazon.com/dp/B07ABCDEF1',
    );
    expect(cleanProductUrl('https://www.vbeltguys.com/products/225-3m-09?utm=1')).toBe(
      'https://www.vbeltguys.com/products/225-3m-09',
    );
    expect(cleanProductUrl('https://www.vbeltguys.com/account/orders/123')).toBeNull();
    expect(cleanProductUrl('https://www.amazon.com/gp/r.html?U=secret')).toBeNull();
    expect(cleanProductUrl('https://evil.example/products/belt')).toBeNull();
    expect(cleanProductUrl('javascript:alert(1)')).toBeNull();
  });

  it('gives an item the link its own name was wrapped in', () => {
    const links = extractProductLinks(
      '<a href="https://www.uxcell.com/gt2-belt-p-1.html?x=1"><b>GT2 Belt</b> 200mm</a>' +
        '<a href="https://www.uxcell.com/other-p-2.html">Other</a>',
    );
    expect(linkForItem('GT2 Belt 200mm', links)).toBe('https://www.uxcell.com/gt2-belt-p-1.html');
    expect(linkForItem('GT2 Belt 300mm', links)).toBeUndefined();
  });
});

const source = { receiptId: 'r1', teamId: 't1', vendor: 'OTHER', method: 'PASTED_TEXT', rawText: null } as const;
const line = (over: Partial<CatalogLine>): CatalogLine => ({
  id: 'l1',
  name: '',
  quantity: 1,
  quantityStated: true,
  matchedPartId: null,
  matchConfidence: 0,
  ...over,
});

describe('toBeltEntry', () => {
  it('counts a clearly stated pack and leaves an unclear one for a person', () => {
    const name = 'uxcell GT2 Timing Belt 6mm Width 200mm Length';
    expect(toBeltEntry(source, line({ name: `${name} 5Pcs`, quantity: 2 }), null)).toMatchObject({
      quantity: 10,
      brand: 'uxcell',
      quantityDoubts: [],
    });
    expect(toBeltEntry(source, line({ name }), null)).toMatchObject({
      quantity: null,
      quantityDoubts: ['PACK_SIZE_MISSING'],
    });
  });

  it('takes size and link from a certain library match', () => {
    const part = {
      name: '2mm Pitch GT2 Timing Belt (6mm Width, 184mm Pitch Length, 92 Tooth)',
      productUrl: 'https://www.gobilda.com/belt',
    };
    expect(toBeltEntry(source, line({ name: '3423-0006-0184' }), part)).toMatchObject({
      pitchMm: 2,
      lengthMm: 184,
      productUrl: 'https://www.gobilda.com/belt',
    });
  });

  it('is null for anything that is not a belt', () => {
    expect(toBeltEntry(source, line({ name: 'M4 Hex Nut - 25 Pack' }), null)).toBeNull();
  });
});

describe('buildBeltCatalog', () => {
  const row = (over: Record<string, unknown>) =>
    ({
      id: Math.random().toString(),
      pitchMm: 2,
      profile: 'GT2',
      lengthMm: 200,
      widthMm: 6,
      teeth: 100,
      openEnded: false,
      name: 'belt',
      brand: 'uxcell',
      productUrl: null,
      quantity: 5,
      orderQuantity: 1,
      packSize: 5,
      quantityDoubts: [],
      confirmedByUser: false,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      teamId: 't1',
      receiptId: null,
      lineItemId: null,
      ...over,
    }) as unknown as BeltEntry;

  it('groups by pitch, sorts by length, and adds up only verified belts', () => {
    const catalog = buildBeltCatalog([
      row({ lengthMm: 300 }),
      row({}),
      row({ brand: 'MECCANIXITY', quantity: 3 }),
      row({ quantity: null, quantityDoubts: ['PACK_SIZE_MISSING'] }),
      row({ pitchMm: 5, profile: 'HTD', lengthMm: 450, widthMm: 15 }),
      row({ pitchMm: null }),
    ]);

    expect(catalog.pitches.map((p) => p.label)).toEqual(['GT2 (2mm)', 'HTD3 (3mm)', 'HTD5 (5mm)']);
    const [gt2, htd3, htd5] = catalog.pitches;
    expect(gt2.sizes.map((s) => s.lengthMm)).toEqual([200, 300]);
    expect(gt2.sizes[0]).toMatchObject({ quantity: 8, unverifiedCount: 1 });
    expect(gt2.sizes[0].sources.map((s) => s.brand)).toEqual(['uxcell', 'MECCANIXITY']);
    expect(gt2.totalQuantity).toBe(13);
    expect(htd3.sizes).toEqual([]);
    expect(htd5.totalQuantity).toBe(5);
    expect(catalog.needsReview.map((e) => e.needsReview)).toEqual([['QUANTITY'], ['PITCH']]);
  });
});
