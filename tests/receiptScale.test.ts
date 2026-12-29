import type { Vendor } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  htmlToText,
  normalizeWhitespace,
  pdfToText,
} from '../src/services/ocr/textExtract.js';
import { getVendorParser } from '../src/services/ocr/vendors/index.js';
import { createPartMatcher } from '../src/services/nameMatch.js';
import { toScrewEntry } from '../src/services/sizeCatalog/sync.js';
import { LAYOUTS } from './helpers/receiptLayouts.js';
import { loadLibrary, makeOrders, readLayout, scoreAllLayouts } from './helpers/receiptScale.js';
import { NOT_SCREWS, SCREWS } from './helpers/screwProducts.js';

/**
 * The whole parts library through every receipt layout, so that a change that
 * helps one receipt can't quietly break a thousand others. The layouts are
 * reconstructions (see helpers/receiptLayouts.ts), not real receipts.
 */
const reader = {
  parse: (text: string, vendor: Vendor) => getVendorParser(vendor)(text, vendor),
  htmlToText,
  pdfToText,
  normalizeWhitespace,
};

describe('every library part in every layout', () => {
  it('finds each item once, with its own name, SKU, quantity and prices', async () => {
    const scores = await scoreAllLayouts(reader);
    expect(scores.length).toBeGreaterThan(20);
    for (const score of scores) {
      const { layout, examples } = score;
      expect(score, `${layout}: ${examples[0]}`).toMatchObject({
        missed: 0,
        invented: 0,
        wrongQuantity: 0,
        wrongPrice: 0,
        wrongTotal: 0,
        unstated: 0,
      });
      // What is left is a few SKUs with no digits in them, such as "FBL-TAM",
      // which look like part of the name.
      expect(score.exact / score.items, `${layout}: ${examples.join('\n')}`).toBeGreaterThan(0.995);
    }
  }, 120_000);
});

describe('matching every library part', () => {
  const library = loadLibrary();
  const vendors = [...new Set(library.map((p) => p.vendor))];
  const pools = vendors.map((vendor) => [vendor, library.filter((p) => p.vendor === vendor)] as const);

  it('finds the part by SKU, and by name alone', () => {
    for (const [vendor, parts] of pools) {
      const match = createPartMatcher(parts, vendor);
      for (const part of parts) {
        if (part.sku) {
          expect(match({ name: 'Unreadable', sku: part.sku }), part.sku).toEqual({ id: part.id, confidence: 1 });
        }
        // Two listings can share a name, in which case neither is certain.
        const alone = parts.filter((p) => p.name === part.name).length === 1;
        if (alone) expect(match({ name: part.name })?.id, part.name).toBe(part.id);
      }
    }
  }, 120_000);

  it('matches nothing when the part is not in the library', () => {
    const wrong: string[] = [];
    for (const [vendor, parts] of pools) {
      parts.forEach((part, i) => {
        if (i % 9 !== 0) return;
        const others = parts.filter((p) => p.name !== part.name);
        const match = createPartMatcher(others, vendor)({ name: part.name });
        if (match) wrong.push(`${part.name} => ${others.find((p) => p.id === match.id)!.name}`);
      });
    }
    expect(wrong).toEqual([]);
  }, 120_000);
});

describe('screws in every layout', () => {
  it.each(LAYOUTS.map((layout) => [layout.id, layout] as const))('%s', async (_id, layout) => {
    for (const vendor of ['GOBILDA', 'REV', 'OTHER'] as const) {
      // Marketplace listings have no SKUs to print.
      if (layout.sku && vendor === 'OTHER') continue;
      const screws = SCREWS[vendor];
      const products = [...screws, ...NOT_SCREWS.map((name) => ({ name, sku: undefined }))];
      // Mixed together, the way an order would be.
      products.sort((a, b) => ((a.name.length * 7919) % 101) - ((b.name.length * 7919) % 101));

      for (const order of makeOrders(products)) {
        const { text, items } = await readLayout(reader, layout, order, vendor);
        const source = { receiptId: 'r', teamId: 't', vendor, method: 'PASTED_TEXT', rawText: text } as const;
        const entries = items
          .map((item, i) => toScrewEntry(source, { ...item, id: String(i), matchedPartId: null, matchConfidence: 0 }, null))
          .filter((entry) => entry !== null);

        const expected = order.flatMap((item) => {
          const screw = screws.find((s) => s.name === item.name && (!s.sku || s.sku === item.sku));
          if (!screw) return [];
          const packShown = /pack|pcs|\bpk\b|pkg/i.test(item.name) || layout.sku;
          return {
            name: screw.name,
            thread: screw.thread,
            headType: screw.headType,
            lengthMm: screw.lengthMm,
            quantity: screw.pack !== null && packShown ? item.quantity * screw.pack : null,
          };
        });
        expect(
          entries.map(({ name, thread, headType, lengthMm, quantity }) => ({ name, thread, headType, lengthMm, quantity })),
        ).toEqual(expected);
      }
    }
  }, 60_000);
});
