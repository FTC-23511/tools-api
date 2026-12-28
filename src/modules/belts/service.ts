import type { BeltEntry } from '@prisma/client';
import type { z } from 'zod';
import { BELT_PITCHES } from '../../services/sizeCatalog/belts.js';
import { addToSize, serializeCount, serializePurchase, totalQuantity } from '../sizeCatalog/service.js';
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
    ...serializeCount(row),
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
    ...serializePurchase(row),
  };
}

/** Add purchases up into the pitch -> length list. Expects newest first. */
export function buildBeltCatalog(rows: BeltEntry[]): Catalog {
  const entries = rows.map(serializeBeltEntry);

  const pitches = BELT_PITCHES.map(({ pitchMm, label }) => {
    const sizes = new Map<string, Size>();
    for (const entry of entries) {
      if (entry.pitchMm !== pitchMm || entry.lengthMm === null) continue;
      // A listing that only says "3mm pitch" is the same belt as one that says HTD.
      const profile = entry.profile ?? (pitchMm === 2 ? 'GT2' : 'HTD');
      const key = [entry.lengthMm, entry.widthMm, profile, entry.openEnded].join('|');
      let size = sizes.get(key);
      if (!size) {
        size = {
          lengthMm: entry.lengthMm,
          widthMm: entry.widthMm,
          profile,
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
      addToSize(size, entry);
    }
    const sorted = [...sizes.values()].sort(
      (a, b) => a.lengthMm - b.lengthMm || (a.widthMm ?? 0) - (b.widthMm ?? 0),
    );
    return {
      pitchMm,
      label,
      totalQuantity: totalQuantity(sorted),
      sizes: sorted,
    };
  });

  return { pitches, needsReview: entries.filter((e) => e.needsReview.length > 0) };
}
