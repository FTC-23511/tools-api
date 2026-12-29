import { readFileSync } from 'node:fs';
import type { ScrewEntry } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { createScrewBody } from '../src/modules/screws/schemas.js';
import { buildScrewCatalog } from '../src/modules/screws/service.js';
import { compareThreads, parseScrewSpec } from '../src/services/sizeCatalog/screws.js';
import { toBeltEntry, toScrewEntry, type CatalogLine } from '../src/services/sizeCatalog/sync.js';

describe('parseScrewSpec', () => {
  // [name, thread, pitch, head, length]
  it.each<[string, string | null, number | null, string | null, number | null]>([
    ['Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, 6mm Length) - 6 Pack', 'M3', 0.5, 'SOCKET', 6],
    ['M2.6 x 0.45mm Pan Head Screw (8mm Length) - 6 Pack', 'M2.6', 0.45, 'PAN', 8],
    ['2.6mm Thread-Forming Screw (8mm Length) - 6 Pack', 'M2.6', null, 'THREAD_FORMING', 8],
    ['M3 x 10mm Screw', 'M3', null, null, 10],
    ['M3x10 Button Head Screws', 'M3', null, 'BUTTON', 10],
    ['SHCS M3x10', 'M3', null, 'SOCKET', 10],
    ['M4-0.7 x 12mm Socket Head Screw', 'M4', 0.7, 'SOCKET', 12],
    ['M4 x 0.7mm Socket Head Screw', 'M4', 0.7, 'SOCKET', null],
    ['M8 x 1.0 x 20mm Hex Bolt', 'M8', 1, 'HEX', 20],
    ['M3 X 8MM T-Slot Screw - 25 Pack', 'M3', null, null, 8],
    ['uxcell M3x10mm 304 Stainless Steel Hex Socket Head Cap Screws Bolts 50pcs', 'M3', null, 'SOCKET', 10],
    ['M4x0.7x12 Button Head Socket Cap Screw', 'M4', 0.7, 'BUTTON', 12],
    ['M3 x 0.5 x 8mm Button Socket Cap Screw', 'M3', 0.5, 'BUTTON', 8],
    ['M3 Hex Cap Screws - Size: M3 x 8mm Hex Cap Screws - 100 Pack', 'M3', null, 'HEX', 8],
    ['Hexagon Socket Countersunk Head Screws M5 x 16mm', 'M5', null, 'FLAT', 16],
    ['DIN 912 M5-0.8 x 16mm A2-70 Socket Head Cap Screw', 'M5', 0.8, 'SOCKET', 16],
    ['M4 x 50mm Socket Head Screw, 20mm Thread Length', 'M4', null, 'SOCKET', 50],
    ['M3x3mm Set Screws', 'M3', null, 'SET', 3],
    ['M2x10mm Self Tapping Pan Head Screw', 'M2', null, 'THREAD_FORMING', 10],
    ['M3x10mm Screws with Hex Wrench 50pcs', 'M3', null, null, 10],
    ['#6-32 x 1/2" Button Head Screw (100 Pack)', '6-32', null, 'BUTTON', 12.7],
    ['1/4"-20 x 1 1/2 inch Hex Cap Screw', '1/4-20', null, 'HEX', 38.1],
    ['10-32 x 1 Pan Head Screws', '10-32', null, 'PAN', 25.4],
    ['6-32 x 1/2" (13mm) Flat Head Screws', '6-32', null, 'FLAT', 12.7],
    ['M3 Socket Head Screw x 10mm (0.39")', 'M3', null, 'SOCKET', 10],
  ])('reads %s', (name, thread, threadPitchMm, headType, lengthMm) => {
    expect(parseScrewSpec(name)).toMatchObject({ thread, threadPitchMm, headType, lengthMm });
  });

  it.each<[string, string | null]>([
    ['M3 x 6/8/10mm Button Head Screws', 'M3'],
    ['M3x6/8/10 Button Head Screws', 'M3'],
    ['M3 x 6mm 8mm 10mm Screws', 'M3'],
    ['M3 x 6-20mm Screws', 'M3'],
    ['6-32 x 1/2-3/4" Screws', '6-32'],
    ['M3 x 25 pcs Screws', 'M3'],
    ['M3 M4 M5 Socket Head Screws', null],
    ['3mm x 10mm Screws', null],
    ['8mm Socket Head Screw', null],
    ['Socket Head Screws', null],
    ['M3 x 99999999mm Screw', 'M3'],
  ])('leaves the length of %s for a person', (name, thread) => {
    expect(parseScrewSpec(name)).toMatchObject({ thread, lengthMm: null });
  });

  it('never picks between two threads', () => {
    expect(parseScrewSpec('M3/M4 x 10mm Screws')!.thread).toBeNull();
    expect(parseScrewSpec('M3/4/5 x 10mm Screws')!.thread).toBeNull();
  });

  it('reads material and finish when stated', () => {
    expect(parseScrewSpec('Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, 6mm Length)')).toMatchObject({
      material: 'Steel',
      finish: 'Zinc-Plated',
    });
    expect(parseScrewSpec('M3x10 304 Stainless Steel Screws')).toMatchObject({
      material: '304 Stainless Steel',
      finish: null,
    });
  });

  it.each([
    '3501 Series Lead Screw (8mm Lead, 4 Start, 550mm Length)',
    '3506 Series Lead Screw Square Nut (8mm Lead, 4 Start, 16mm Length)',
    '2920 Series Steel Set-Screw Collar (6mm Bore) - 2 Pack',
    '0.0625" (1/16) Steel-Set Screw Collar',
    '1314 Series Steel Set-Screw Hub (3mm Bore)',
    '3401 Series Set-Screw Round Belt Pulley (4mm Bore, 8mm PD)',
    '3307 Series 8mm Pitch Steel Set-Screw Sprocket (6mm D-Bore, 10 Tooth)',
    '2315 Series, Steel Miter Gear (MOD 1.25, Set-Screw, 6mm D-Bore, 30 Tooth)',
    '0.125" Length, 1/4" OD Aluminum Spacers for #6 Screw Size (0.140" ID)',
    'Zinc-Plated Steel Washer (for #6 Screw) - 100 Pack',
    '#2 x 4" Length Phillips Head Screwdriver',
    'Roboclaw 2x45A Motor Controller (Screw Terminal Version)',
    'Screw Terminal Block',
    '2808 Series Stainless Steel Threaded Rod (M4 x 0.7mm, 20mm Length) - 2 Pack',
    '1501 Series M4 x 0.7mm Standoff (6mm OD, 3mm Length) - 4 Pack',
    '2811 Series Zinc-Plated Steel Hex Nut (M4 x 0.7mm, 7mm Hex) - 25 Pack',
    '2913 Series Steel Ball Linkage (Male M4 x 0.7mm, 29.4mm Length) - 2 Pack',
    'M4 Socket Head Screw Assortment Pack (600 Pcs)',
    'M5 Set-Screw Bundle (75 Pcs)',
    'M3 Screw and Nut Kit',
    'M3x10 Screws with Nuts',
    'M3 x 10mm',
  ])('ignores %s', (name) => {
    expect(parseScrewSpec(name)).toBeNull();
  });

  it('finds exactly the screws in the scraped catalogs, each with its size', () => {
    const names = new Set<string>();
    for (const file of ['gobilda', 'servocity']) {
      const parts = JSON.parse(readFileSync(`prisma/data/${file}-parts.json`, 'utf8')) as Array<{
        name: string;
      }>;
      for (const { name } of parts) names.add(name);
    }
    const screws = [...names].filter((n) => parseScrewSpec(n) !== null);
    // Written out in full so that any change to what counts as a screw is seen.
    expect(screws.sort()).toEqual(
      [
        '1.6mm Thread-Forming Screw (3mm Length) - 6 Pack',
        '2.3mm Thread-Forming Screw (5mm Length) - 6 Pack',
        '2.6mm Thread Forming Screw (10mm Length) - 6 Pack',
        '2.6mm Thread Forming Screw (12mm Length) - 6 Pack',
        '2.6mm Thread-Forming Screw (8mm Length) - 6 Pack',
        'M2.3 x 0.4mm Pan Head Screw (6mm Length) - 6 Pack',
        'M2.6 x 0.45mm Black-Oxide Socket Head Screw (10mm Length) - 6 Pack',
        'M2.6 x 0.45mm Black-Oxide Socket Head Screw (12mm Length) - 6 Pack',
        'M2.6 x 0.45mm Black-Oxide Socket Head Screw (6mm Length) - 6 Pack',
        'M2.6 x 0.45mm Black-Oxide Socket Head Screw (8mm Length) - 6 Pack',
        'M2.6 x 0.45mm Pan Head Screw (12mm Length) - 6 Pack',
        'M2.6 x 0.45mm Pan Head Screw (8mm Length) - 6 Pack',
        'Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, 10mm Length) - 6 Pack',
        'Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, 12mm Length) - 6 Pack',
        'Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, 6mm Length) - 6 Pack',
        'Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, 8mm Length) - 6 Pack',
      ].sort(),
    );
    for (const name of screws) {
      const spec = parseScrewSpec(name)!;
      expect([spec.thread, spec.headType], name).not.toContain(null);
      expect(spec.lengthMm, name).toBe(Number(name.match(/(\d+)mm Length/)![1]));
      // A line is only ever filed in one catalog.
      expect(toBeltEntry(source, line({ name }), null), name).toBeNull();
    }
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

describe('toScrewEntry', () => {
  it('counts a clearly stated pack and leaves an unclear one for a person', () => {
    const name = 'uxcell M3x10mm Socket Head Cap Screws';
    expect(toScrewEntry(source, line({ name: `${name} 50pcs`, quantity: 2 }), null)).toMatchObject({
      quantity: 100,
      packSize: 50,
      brand: 'uxcell',
      quantityDoubts: [],
    });
    expect(toScrewEntry(source, line({ name }), null)).toMatchObject({
      quantity: null,
      quantityDoubts: ['PACK_SIZE_MISSING'],
    });
  });

  it('takes size and link from a certain library match', () => {
    const part = {
      name: 'Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, 6mm Length) - 6 Pack',
      productUrl: 'https://www.gobilda.com/screw',
    };
    expect(toScrewEntry(source, line({ name: '2800-0003-0006', quantity: 2 }), part)).toMatchObject({
      thread: 'M3',
      lengthMm: 6,
      quantity: 12,
      productUrl: 'https://www.gobilda.com/screw',
    });
  });

  // REV's receipts can leave "- 100 Pack" off the name, but not off the SKU.
  it('takes the pack size from the SKU when only that has it', () => {
    const rev = { ...source, vendor: 'REV' } as const;
    const name = 'M3 x 8mm Hex Cap Screws';
    expect(toScrewEntry(rev, line({ name, sku: 'REV-41-1359-PK100', quantity: 2 }), null)).toMatchObject({
      thread: 'M3',
      lengthMm: 8,
      packSize: 100,
      quantity: 200,
      quantityDoubts: [],
    });
    expect(toScrewEntry(rev, line({ name, sku: 'REV-41-1359', quantity: 2 }), null)).toMatchObject({
      quantity: null,
      quantityDoubts: ['PACK_SIZE_MISSING'],
    });
    // Two different sizes are never settled by picking one.
    expect(
      toScrewEntry(rev, line({ name: `${name} - 50 Pack`, sku: 'REV-41-1359-PK100', quantity: 2 }), null),
    ).toMatchObject({ quantity: null, quantityDoubts: ['PACK_SIZE_CONFLICT'] });
  });

  it('is null for anything that is not a screw', () => {
    expect(toScrewEntry(source, line({ name: 'M4 Hex Nut - 25 Pack' }), null)).toBeNull();
  });
});

describe('buildScrewCatalog', () => {
  const row = (over: Record<string, unknown>) =>
    ({
      id: Math.random().toString(),
      thread: 'M3',
      threadPitchMm: null,
      headType: 'SOCKET',
      lengthMm: 10,
      material: null,
      finish: null,
      name: 'screw',
      brand: 'uxcell',
      productUrl: null,
      quantity: 50,
      orderQuantity: 1,
      packSize: 50,
      quantityDoubts: [],
      confirmedByUser: false,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      teamId: 't1',
      receiptId: null,
      lineItemId: null,
      ...over,
    }) as unknown as ScrewEntry;

  it('orders threads metric first, then imperial, thinnest first', () => {
    const threads = ['1/4-20', '10-32', 'M10', '6-32', 'M2.6', '10-24', 'M3', '#8'];
    expect(threads.sort(compareThreads)).toEqual(['M2.6', 'M3', 'M10', '6-32', '#8', '10-24', '10-32', '1/4-20']);
  });

  it('groups by thread, then head, then length, and adds up only verified screws', () => {
    const catalog = buildScrewCatalog([
      row({ lengthMm: 16 }),
      row({}),
      row({ threadPitchMm: 0.5, brand: 'goBILDA', quantity: 6 }),
      row({ quantity: null, quantityDoubts: ['PACK_SIZE_MISSING'] }),
      row({ headType: null, lengthMm: 8 }),
      row({ headType: 'BUTTON' }),
      row({ thread: '6-32', lengthMm: 12.7 }),
      row({ thread: null }),
      row({ lengthMm: null }),
    ]);

    expect(catalog.threads.map((t) => t.thread)).toEqual(['M3', '6-32']);
    const [m3] = catalog.threads;
    expect(m3.heads.map((h) => h.label)).toEqual(['Socket Head', 'Button Head', 'Other']);
    expect(m3.heads[0].sizes.map((s) => s.lengthMm)).toEqual([10, 16]);
    // An unstated pitch means the standard one, so it joins the 0.5mm row.
    expect(m3.heads[0].sizes[0]).toMatchObject({ threadPitchMm: 0.5, quantity: 56, unverifiedCount: 1 });
    expect(m3.heads[0].sizes[0].sources.map((s) => s.brand)).toEqual(['uxcell', 'goBILDA']);
    expect(m3.heads[0].totalQuantity).toBe(106);
    expect(m3.totalQuantity).toBe(206);
    // The unknown head is listed as "Other" but nobody is asked about it.
    expect(catalog.needsReview.map((e) => e.needsReview)).toEqual([['QUANTITY'], ['THREAD'], ['LENGTH']]);
  });

  it('keeps a fine thread apart from the standard one', () => {
    const [m8] = buildScrewCatalog([
      row({ thread: 'M8', threadPitchMm: 1 }),
      row({ thread: 'M8', threadPitchMm: 1.25 }),
    ]).threads;
    expect(m8.heads[0].sizes.map((s) => s.threadPitchMm)).toEqual([1.25, 1]);
  });
});

describe('createScrewBody', () => {
  const accepts = (thread: string) =>
    createScrewBody.safeParse({ thread, lengthMm: 10, quantity: 1 }).success;

  it('takes one spelling of each thread', () => {
    for (const thread of ['M4', 'M2.6', 'M10', '0-80', '6-32', '10-24', '1/4-20', '#8']) {
      expect(accepts(thread), thread).toBe(true);
    }
    for (const thread of ['m4', 'M4.0', 'M04', '#6-32', '4mm', 'M4 x 0.7', '']) {
      expect(accepts(thread), thread).toBe(false);
    }
  });
});
