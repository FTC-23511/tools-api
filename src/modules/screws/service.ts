import type { ScrewEntry } from '@prisma/client';
import type { z } from 'zod';
import { compareThreads, SCREW_HEADS, standardPitchMm } from '../../services/sizeCatalog/screws.js';
import { addToSize, serializeCount, serializePurchase, totalQuantity } from '../sizeCatalog/service.js';
import type { screwCatalogSchema, screwEntrySchema, screwSummarySchema } from './schemas.js';

type Entry = z.infer<typeof screwEntrySchema>;
type Summary = z.infer<typeof screwSummarySchema>;
type Catalog = z.infer<typeof screwCatalogSchema>;
type Head = Catalog['threads'][number]['heads'][number];
type Size = Head['sizes'][number];

const HEADS = [...SCREW_HEADS, { headType: null, label: 'Other' }];

export function summarizeScrewEntry(row: ScrewEntry): Summary {
  const needsReview: Summary['needsReview'] = [];
  if (row.quantity === null) needsReview.push('QUANTITY');
  if (row.thread === null) needsReview.push('THREAD');
  if (row.lengthMm === null) needsReview.push('LENGTH');
  return {
    id: row.id,
    thread: row.thread,
    headType: row.headType as Summary['headType'],
    lengthMm: row.lengthMm === null ? null : Number(row.lengthMm),
    ...serializeCount(row),
    needsReview,
  };
}

export function serializeScrewEntry(row: ScrewEntry): Entry {
  return {
    ...summarizeScrewEntry(row),
    threadPitchMm: row.threadPitchMm === null ? null : Number(row.threadPitchMm),
    material: row.material,
    finish: row.finish,
    ...serializePurchase(row),
  };
}

function listSizes(thread: string, entries: Entry[]): Size[] {
  const sizes = new Map<string, Size>();
  for (const entry of entries) {
    if (entry.lengthMm === null) continue;
    // Most listings leave the pitch out, and mean the standard one.
    const pitch = entry.threadPitchMm ?? standardPitchMm(thread);
    const key = `${entry.lengthMm}|${pitch}`;
    let size = sizes.get(key);
    if (!size) {
      size = {
        lengthMm: entry.lengthMm,
        threadPitchMm: pitch,
        quantity: 0,
        unverifiedCount: 0,
        sources: [],
        entries: [],
      };
      sizes.set(key, size);
    }
    addToSize(size, entry);
  }
  return [...sizes.values()].sort(
    (a, b) => a.lengthMm - b.lengthMm || (b.threadPitchMm ?? 0) - (a.threadPitchMm ?? 0),
  );
}

/** Add purchases up into the thread -> head -> length list. Expects newest first. */
export function buildScrewCatalog(rows: ScrewEntry[]): Catalog {
  const entries = rows.map(serializeScrewEntry);
  const sized = entries.filter((e) => e.thread !== null && e.lengthMm !== null);

  const threads = [...new Set(sized.map((e) => e.thread!))].sort(compareThreads).map((thread) => {
    const heads = HEADS.map(({ headType, label }): Head => {
      const sizes = listSizes(
        thread,
        sized.filter((e) => e.thread === thread && e.headType === headType),
      );
      return { headType, label, totalQuantity: totalQuantity(sizes), sizes };
    }).filter((head) => head.sizes.length > 0);
    return { thread, totalQuantity: totalQuantity(heads.flatMap((h) => h.sizes)), heads };
  });

  return { threads, needsReview: entries.filter((e) => e.needsReview.length > 0) };
}
