import type { BeltEntry } from '@prisma/client';
import type { z } from 'zod';
import { BELT_PITCHES } from '../../services/sizeCatalog/belts.js';
import type { beltCatalogSchema, beltEntrySchema, beltSummarySchema } from './schemas.js';

type Entry = z.infer<typeof beltEntrySchema>;
type Summary = z.infer<typeof beltSummarySchema>;
type Catalog = z.infer<typeof beltCatalogSchema>;
type Size = Catalog['pitches'][number]['sizes'][number];

export function summarizeBeltEntry(row: BeltEntry): Summary {
  const needsReview: Summary['needsReview'] = [];
  if (row.quantity === null) needsReview.push('QUANTITY');
  if (row.pitchMm === null) needsReview.push('PITCH');
  if (row.lengthMm === null) needsReview.push('LENGTH');
  return {
    id: row.id,
    pitchMm: row.pitchMm,
    lengthMm: row.lengthMm === null ? null : Number(row.lengthMm),
    quantity: row.quantity,
    suggestedQuantity: row.orderQuantity * (row.packSize ?? 1),
    quantityDoubts: row.quantityDoubts as Summary['quantityDoubts'],
    needsReview,
  };
}

export function serializeBeltEntry(row: BeltEntry): Entry {
  return {
    ...summarizeBeltEntry(row),
    profile: row.profile as Entry['profile'],
    widthMm: row.widthMm === null ? null : Number(row.widthMm),
    teeth: row.teeth,
    openEnded: row.openEnded,
    name: row.name,
    brand: row.brand,
    productUrl: row.productUrl,
    orderQuantity: row.orderQuantity,
    packSize: row.packSize,
    receiptId: row.receiptId,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Add purchases up into the pitch -> length list. Expects newest first. */
export function buildBeltCatalog(rows: BeltEntry[]): Catalog {
  const entries = rows.map(serializeBeltEntry);

  const pitches = BELT_PITCHES.map(({ pitchMm, label }) => {
    const sizes = new Map<string, Size>();
    for (const entry of entries) {
      if (entry.pitchMm !== pitchMm || entry.lengthMm === null) continue;
      const key = [entry.lengthMm, entry.widthMm, entry.profile, entry.openEnded].join('|');
      let size = sizes.get(key);
      if (!size) {
        size = {
          lengthMm: entry.lengthMm,
          widthMm: entry.widthMm,
          profile: entry.profile,
          teeth: null,
          openEnded: entry.openEnded,
          quantity: 0,
          unverifiedCount: 0,
          sources: [],
          entries: [],
        };
        sizes.set(key, size);
      }
      size.teeth ??= entry.teeth;
      size.quantity += entry.quantity ?? 0;
      if (entry.quantity === null) size.unverifiedCount++;
      const { brand, productUrl } = entry;
      if (
        (brand || productUrl) &&
        !size.sources.some((s) => s.brand === brand && s.productUrl === productUrl)
      ) {
        size.sources.push({ brand, productUrl });
      }
      size.entries.push(entry);
    }
    const sorted = [...sizes.values()].sort(
      (a, b) => a.lengthMm - b.lengthMm || (a.widthMm ?? 0) - (b.widthMm ?? 0),
    );
    return {
      pitchMm,
      label,
      totalQuantity: sorted.reduce((sum, s) => sum + s.quantity, 0),
      sizes: sorted,
    };
  });

  return { pitches, needsReview: entries.filter((e) => e.needsReview.length > 0) };
}
