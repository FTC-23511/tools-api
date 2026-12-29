import type { Prisma, Vendor } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { visibilityFilter } from '../modules/parts/service.js';
import type { ParsedLineItem } from './ocr/types.js';
import { isLibraryScrew } from './sizeCatalog/libraryScrews.js';
import {
  AMBIGUITY_MARGIN,
  createPartMatcher,
  NAME_MATCH_FLOOR,
  pickBestNameMatch,
  similarity,
} from './nameMatch.js';
import type { NameCandidate } from './nameMatch.js';

export { AMBIGUITY_MARGIN, NAME_MATCH_FLOOR, pickBestNameMatch, similarity };
export type { NameCandidate };

export interface MatchedLine extends ParsedLineItem {
  matchedPartId: string | null;
  matchConfidence: number; // 0-1
}

/**
 * Match parsed receipt line items to parts visible to the team.
 *  - Exact SKU match wins (confidence 1.0). An Amazon link's product number
 *    counts, since that is the SKU the library gives parts sold there.
 *  - Otherwise the part of the vendor's manufacturer that the name describes and
 *    nothing else does (see createPartMatcher).
 *  - A goBILDA or REV screw is only matched to the very same one, which gives it a
 *    product link. It goes on the Screws page, so it needs no part.
 */
export async function matchLineItems(
  items: ParsedLineItem[],
  vendor: Vendor,
  teamId: string,
): Promise<MatchedLine[]> {
  const visible = visibilityFilter(teamId);

  // Candidate pool: parts from the manufacturer(s) mapped to this vendor.
  const manufacturers = await prisma.manufacturer.findMany({ where: { vendor } });
  const manufacturerIds = manufacturers.map((m) => m.id);

  const candidateWhere: Prisma.PartWhereInput = {
    AND: [visible, manufacturerIds.length ? { manufacturerId: { in: manufacturerIds } } : {}],
  };
  const candidates = await prisma.part.findMany({
    where: candidateWhere,
    select: { id: true, name: true, sku: true, manufacturer: { select: { vendor: true } } },
  });
  const screwIds = new Set(candidates.filter(isLibraryScrew).map((p) => p.id));

  const matchPart = createPartMatcher(candidates, vendor);

  const results: MatchedLine[] = [];
  for (const item of items) {
    const asin = item.productUrl?.match(/amazon\.com\/dp\/(\w{10})$/)?.[1];
    let match = matchPart(item);
    if (match && match.confidence < 1 && screwIds.has(match.id)) match = null;

    // The exact SKU may belong to a part from another manufacturer.
    const skus = [item.sku, asin].filter((sku) => sku !== undefined);
    if (match?.confidence !== 1 && skus.length > 0) {
      const exact = await prisma.part.findFirst({
        where: {
          AND: [visible, { OR: skus.map((sku) => ({ sku: { equals: sku, mode: 'insensitive' } })) }],
        },
        select: { id: true },
      });
      if (exact) match = { id: exact.id, confidence: 1 };
    }

    results.push({ ...item, matchedPartId: match?.id ?? null, matchConfidence: match?.confidence ?? 0 });
  }

  return results;
}
