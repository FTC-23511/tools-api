import type { Vendor } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { createPartMatcher, type PartCandidate } from '../src/services/nameMatch.js';

/** Library parts by id, matched against one receipt line. */
function match(library: Record<string, [name: string, sku?: string]>, vendor: Vendor = 'GOBILDA') {
  const candidates = Object.entries(library).map(([id, [name, sku]]): PartCandidate => ({ id, name, sku: sku ?? null }));
  const matchPart = createPartMatcher(candidates, vendor);
  return (name: string, sku?: string) => matchPart({ name, sku });
}

const screw = (mm: number) => `Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, ${mm}mm Length) - 6 Pack`;
const SCREWS = {
  m3x6: [screw(6), '2800-0003-0006'],
  m3x8: [screw(8), '2800-0003-0008'],
  m3x10: [screw(10), '2800-0003-0010'],
} satisfies Record<string, [string, string]>;

describe('by SKU', () => {
  it('is certain, whatever the name says', () => {
    expect(match(SCREWS)('garbled', '2800-0003-0008')).toEqual({ id: 'm3x8', confidence: 1 });
  });

  it('allows a pack size that only one side has in its SKU', () => {
    const tSlot = match({ t: ['M3 X 8MM T-Slot Screw - 25 Pack', 'REV-41-1907-PK25'] }, 'REV');
    expect(tSlot('M3 T-Slot Screws', 'REV-41-1907')).toEqual({ id: 't', confidence: 0.95 });
    // A different pack size is a different product.
    expect(tSlot('M3 T-Slot Screws', 'REV-41-1907-PK100')).toBeNull();
  });

  // Before, the nearest name won: this M4 screw was filed as an M3 one.
  it('rules out similar names whose SKU is another one', () => {
    expect(
      match(SCREWS)('Zinc-Plated Steel Socket Head Screw (M4 x 0.7mm, 8mm Length) - 25 Pack', '2800-0004-0008'),
    ).toBeNull();
    expect(match(SCREWS)(screw(8), '2800-0003-9999')).toBeNull();
  });
});

describe('by name', () => {
  it('tells screws apart by length and by pack size', () => {
    const by = match({ ...SCREWS, bulk: [screw(8).replace('6 Pack', '250 Pack'), '2800-0003-0008-250PK'] });
    expect(by(screw(8))).toEqual({ id: 'm3x8', confidence: 1 });
    expect(by(screw(8).replace('6 Pack', '250 Pack'))).toEqual({ id: 'bulk', confidence: 1 });
    // A length or a pack that isn't in the library is no match, not the nearest.
    expect(by(screw(12))).toBeNull();
    expect(by(screw(8).replace('6 Pack', '100 Pack'))).toBeNull();
    // Nor is one picked when the receipt doesn't say.
    expect(by('Zinc-Plated Steel Socket Head Screw')).toBeNull();
  });

  it('needs a receipt line to say everything the part is', () => {
    const motor = match({ m: ['5203 Series Yellow Jacket Planetary Gear Motor (19.2:1 Ratio, 312 RPM)'] });
    expect(motor('5203 Series Yellow Jacket Planetary Gear Motor')).toBeNull();
    expect(motor('Yellow Jacket Planetary Gear Motor (19.2:1 Ratio, 312 RPM)')?.id).toBe('m');
    expect(motor('5202 Series Yellow Jacket Planetary Gear Motor (19.2:1 Ratio, 312 RPM)')).toBeNull();
  });

  it('minds the order of words and sizes', () => {
    const by = match({
      a: ['Threaded REV to Thru-Hole goBILDA Adaptor'],
      b: ['Bearing (4mm ID x 8mm OD)'],
    });
    expect(by('Thru-Hole REV to Threaded goBILDA Adaptor')).toBeNull();
    expect(by('Bearing (8mm ID x 4mm OD)')).toBeNull();
    expect(by('Bearing (4mm ID x 8mm OD)')?.id).toBe('b');
  });

  it('allows for the option that was picked, but is less sure', () => {
    const cable = match({ c: ['Parallel 20AWG Locking Servo Cable'] }, 'FERRA')(
      'Parallel 20AWG Locking Servo Cable - 300mm / Black',
    );
    expect(cable?.id).toBe('c');
    expect(cable!.confidence).toBeLessThan(1);
  });

  it('does not mix up versions of a part', () => {
    const servo = match({ mk1: ['MAX+'], mk2: ['MAX MK2'] }, 'AXON');
    expect(servo('Axon MAX MK2')).toEqual({ id: 'mk2', confidence: 1 });
    expect(servo('Axon MAX+')).toEqual({ id: 'mk1', confidence: 1 });
    expect(servo('Axon MAX')).toBeNull();
    expect(servo('Axon MAX MK3')).toBeNull();
  });

  it('wants the very same name when the store could be anyone', () => {
    const library: Record<string, [string]> = { h: ['M3 Hex Cap Screws'] };
    expect(match(library, 'REV')('M3 x 8mm Hex Cap Screws')?.id).toBe('h');
    expect(match(library, 'OTHER')('M3 x 8mm Hex Cap Screws')).toBeNull();
    expect(match(library, 'OTHER')('M3 Hex Cap Screws')?.id).toBe('h');
  });
});
