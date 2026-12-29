import type { ExtractionMethod, Prisma, Vendor } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { parseBeltSpec } from './belts.js';
import { readQuantity } from './quantity.js';
import { parseScrewSpec } from './screws.js';
import { detectBrand, urlInText } from './source.js';

/**
 * Turning receipt lines into size-catalog entries.
 *
 * Runs whenever a receipt is read, with no action from anyone. What a person is
 * asked for afterwards is only what the receipt left in doubt.
 */

export interface ReceiptSource {
  receiptId: string;
  teamId: string;
  vendor: Vendor;
  method: ExtractionMethod | null;
  rawText: string | null;
}

export interface CatalogLine {
  id: string;
  name: string;
  sku?: string | null;
  rawText?: string | null;
  quantity: number;
  quantityStated?: boolean;
  returnStarted?: boolean;
  productUrl?: string;
  matchedPartId: string | null;
  matchConfidence: number;
}

export interface MatchedPart {
  name: string;
  sku?: string | null;
  productUrl: string | null;
}

/** Everything about a line except its size, which each catalog reads itself. */
export function readPurchase(source: ReceiptSource, line: CatalogLine, part: MatchedPart | null) {
  const reading = readQuantity({
    // Some stores only give the pack size in the SKU: "REV-41-1359-PK100".
    text: [line.name, line.sku, part?.name, part?.sku].filter(Boolean).join('\n'),
    orderQuantity: line.quantity,
    orderQuantityStated: line.quantityStated ?? false,
    fromPhoto: source.method === 'TESSERACT' || source.method === 'CLAUDE_VISION',
    returnStarted: line.returnStarted,
  });
  return {
    teamId: source.teamId,
    receiptId: source.receiptId,
    lineItemId: line.id,
    name: line.name,
    brand: detectBrand({
      itemText: `${line.name}\n${line.rawText ?? ''}`,
      vendor: source.vendor,
      receiptText: source.rawText,
    }),
    // The matched part first, so re-picking a part also corrects the link.
    productUrl: part?.productUrl ?? line.productUrl ?? urlInText(line.rawText ?? ''),
    quantity: reading.doubts.length === 0 ? reading.suggestedQuantity : null,
    orderQuantity: line.quantity,
    packSize: reading.packSize,
    quantityDoubts: reading.doubts as string[],
  };
}

type EntryArgs = [source: ReceiptSource, line: CatalogLine, part: MatchedPart | null];

/**
 * Build one catalog's entry for a line, or null when it isn't that kind of
 * thing. `sizeFields` are the ones the catalog can't list an entry without.
 */
function toEntry<Spec extends object>(
  parse: (name: string) => Spec | null,
  sizeFields: Array<keyof Spec>,
  [source, line, part]: EntryArgs,
) {
  // The library's own name is cleaner than anything read off a receipt.
  const specs = [part?.name, line.name]
    .map((name) => (name ? parse(name) : null))
    .filter((spec) => spec !== null);
  const isComplete = (spec: Spec) => sizeFields.every((field) => spec[field] !== null);
  const spec = specs.find(isComplete) ?? specs[0];
  return spec ? { ...readPurchase(source, line, part), ...spec } : null;
}

export const toBeltEntry = (...args: EntryArgs) =>
  toEntry(parseBeltSpec, ['pitchMm', 'lengthMm'], args);

export const toScrewEntry = (...args: EntryArgs) =>
  toEntry(parseScrewSpec, ['thread', 'lengthMm'], args);

/** A line is at most one kind of thing, so a belt is never also tried as a screw. */
function toCatalogEntry(...args: EntryArgs) {
  const belt = toBeltEntry(...args);
  return { belt, screw: belt ? null : toScrewEntry(...args) };
}

/**
 * Library parts for lines matched with certainty (same SKU or name, or picked by
 * a person). A fuzzy match is not used: it can land on the right belt in the
 * wrong length, which would file the purchase under the wrong size.
 */
async function certainParts(
  db: Prisma.TransactionClient,
  lines: CatalogLine[],
): Promise<Map<string, MatchedPart>> {
  const ids = lines
    .filter((l) => l.matchedPartId && l.matchConfidence === 1)
    .map((l) => l.matchedPartId!);
  if (ids.length === 0) return new Map();
  const parts = await db.part.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, sku: true, productUrl: true },
  });
  const byId = new Map(parts.map((p) => [p.id, p]));
  return new Map(
    lines.flatMap((l) => {
      const part = l.matchConfidence === 1 && l.matchedPartId ? byId.get(l.matchedPartId) : undefined;
      return part ? [[l.id, part] as const] : [];
    }),
  );
}

/** Entries for a freshly read receipt, for the caller to insert. */
export async function buildCatalogEntries(source: ReceiptSource, lines: CatalogLine[]) {
  const parts = await certainParts(prisma, lines);
  const entries = lines.map((line) => toCatalogEntry(source, line, parts.get(line.id) ?? null));
  return {
    beltEntries: entries.map((e) => e.belt).filter((entry) => entry !== null),
    screwEntries: entries.map((e) => e.screw).filter((entry) => entry !== null),
  };
}

/**
 * Re-read one line after someone corrects it on the receipt review screen.
 * Entries a person has already verified are left exactly as they set them.
 */
export async function resyncLine(
  tx: Prisma.TransactionClient,
  lineId: string,
  opts: { quantityCorrected: boolean },
): Promise<void> {
  const row = await tx.receiptLineItem.findUniqueOrThrow({
    where: { id: lineId },
    include: { receipt: true, beltEntry: true, screwEntry: true },
  });
  const { receipt, beltEntry, screwEntry } = row;
  if (beltEntry?.confirmedByUser || screwEntry?.confirmedByUser) return;

  const source: ReceiptSource = {
    receiptId: receipt.id,
    teamId: receipt.teamId,
    vendor: receipt.vendor,
    method: receipt.method,
    rawText: receipt.rawText,
  };
  const previous = beltEntry ?? screwEntry;
  const line: CatalogLine = {
    id: row.id,
    name: row.parsedName,
    sku: row.parsedSku,
    rawText: row.rawText,
    quantity: row.quantity,
    // Whether the receipt printed a quantity isn't kept on the line itself, so
    // carry the earlier answer forward. No earlier entry means not known.
    quantityStated:
      opts.quantityCorrected ||
      (previous !== null && !previous.quantityDoubts.includes('ORDER_QUANTITY_MISSING')),
    returnStarted: previous?.quantityDoubts.includes('RETURN_STARTED'),
    productUrl: previous?.productUrl ?? undefined,
    matchedPartId: row.matchedPartId,
    matchConfidence: row.matchConfidence,
  };

  const part = (await certainParts(tx, [line])).get(line.id) ?? null;
  const { belt, screw } = toCatalogEntry(source, line, part);
  const where = { lineItemId: lineId };
  if (belt) await tx.beltEntry.upsert({ where, create: belt, update: belt });
  else if (beltEntry) await tx.beltEntry.delete({ where });
  if (screw) await tx.screwEntry.upsert({ where, create: screw, update: screw });
  else if (screwEntry) await tx.screwEntry.delete({ where });
}
