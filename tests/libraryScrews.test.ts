import { describe, expect, it } from 'vitest';
import { isLibraryScrew } from '../src/services/sizeCatalog/libraryScrews.js';
import { toMovedScrew } from '../src/services/sizeCatalog/moveScrews.js';
import { loadLibrary } from './helpers/receiptScale.js';

const goBILDA = { name: 'goBILDA', vendor: 'GOBILDA' as const };

describe('screws in the parts library', () => {
  const library = loadLibrary().map((p) => ({ ...p, manufacturer: { name: p.vendor, vendor: p.vendor } }));

  it('are the ones that are screws, not everything that mentions them', () => {
    const screws = library.filter(isLibraryScrew);
    expect(screws).toHaveLength(19);
    expect(screws.every((p) => /\bscrews?\b/i.test(p.name))).toBe(true);
    expect(screws.filter((p) => /\b(?:gears?|hubs?|plates?|drivers?|nuts?|standoffs?|lead)\b/i.test(p.name))).toEqual([]);
  });

  it("are goBILDA's and REV's only", () => {
    const name = 'M4 x 10mm Socket Head Screw';
    expect(isLibraryScrew({ name, manufacturer: goBILDA })).toBe(true);
    expect(isLibraryScrew({ name, manufacturer: { vendor: 'AXON' } })).toBe(false);
    expect(isLibraryScrew({ name, manufacturer: { vendor: null } })).toBe(false);
  });
});

describe('moving screws out of inventory', () => {
  const item = (quantity: number, name: string) => ({
    teamId: 't1',
    quantity,
    part: { name, sku: null, productUrl: 'https://www.gobilda.com/x', manufacturer: goBILDA },
  });

  it('turns packs into single screws', () => {
    expect(toMovedScrew(item(3, 'Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, 6mm Length) - 6 Pack'))).toMatchObject({
      thread: 'M3', headType: 'SOCKET', lengthMm: 6, brand: 'goBILDA', productUrl: 'https://www.gobilda.com/x',
      orderQuantity: 3, packSize: 6, quantity: 18, quantityDoubts: [],
    });
  });

  it('asks when the pack size is not known', () => {
    expect(toMovedScrew(item(2, 'M3 Hex Cap Screws'))).toMatchObject({
      quantity: null, orderQuantity: 2, quantityDoubts: ['PACK_SIZE_MISSING'],
    });
  });
});
