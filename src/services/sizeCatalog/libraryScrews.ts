import type { Prisma, Vendor } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { parseScrewSpec } from './screws.js';

/**
 * goBILDA's and REV's screws belong on the Screws page, by size, and not among the
 * parts. Their rows stay in the database, because old receipts and spending point
 * at them and an exact match still gives a screw its product link. They are only
 * left out of what is listed, counted and added to inventory.
 */
const SCREW_PAGE_VENDORS: Vendor[] = ['GOBILDA', 'REV'];

export function isLibraryScrew(part: {
  name: string;
  manufacturer: { vendor: Vendor | null };
}): boolean {
  const { vendor } = part.manufacturer;
  return vendor !== null && SCREW_PAGE_VENDORS.includes(vendor) && parseScrewSpec(part.name) !== null;
}

/** A filter for the parts that aren't such screws. */
export async function notLibraryScrews(): Promise<Prisma.PartWhereInput> {
  // SQL can only narrow it down: "Set-Screw Gear" has the word and is no screw.
  const words = ['screw', 'bolt', 'head', 'hcs'];
  const parts = await prisma.part.findMany({
    where: {
      manufacturer: { vendor: { in: SCREW_PAGE_VENDORS } },
      OR: words.map((word) => ({ name: { contains: word, mode: 'insensitive' as const } })),
    },
    select: { id: true, name: true },
  });
  return { id: { notIn: parts.filter((p) => parseScrewSpec(p.name) !== null).map((p) => p.id) } };
}

/**
 * Where confirming a receipt line puts it. A screw with no part of its own, or
 * matched to one of the screws above, is only listed on the Screws page. Null when
 * the line still needs a part.
 */
export function destinationOf(line: {
  screwEntry: object | null;
  matchedPart: Parameters<typeof isLibraryScrew>[0] | null;
}): 'SCREWS' | 'INVENTORY' | null {
  const { matchedPart, screwEntry } = line;
  if (matchedPart && !isLibraryScrew(matchedPart)) return 'INVENTORY';
  return screwEntry ? 'SCREWS' : null;
}
