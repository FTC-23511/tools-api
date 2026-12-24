import type { ExtractionMethod, Prisma, Vendor } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { parseBeltSpec, type BeltSpec } from './belts.js';
import { readQuantity } from './quantity.js';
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
  rawText?: string | null;
  quantity: number;
  quantityStated?: boolean;
  productUrl?: string;
  matchedPartId: string | null;
  matchConfidence: number;
}

export interface MatchedPart {
  name: string;
  productUrl: string | null;
}

/** Everything about a line except its size, which each catalog reads itself. */
export function readPurchase(source: ReceiptSource, line: CatalogLine, part: MatchedPart | null) {
  const reading = readQuantity({
    text: part ? `${line.name}\n${part.name}` : line.name,
    orderQuantity: line.quantity,
    orderQuantityStated: line.quantityStated ?? false,
    fromPhoto: source.method === 'TESSERACT' || source.method === 'CLAUDE_VISION',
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

const isComplete = (spec: BeltSpec) => spec.pitchMm !== null && spec.lengthMm !== null;

/** Build one belt entry, or null when the line isn't a belt. */
export function toBeltEntry(source: ReceiptSource, line: CatalogLine, part: MatchedPart | null) {
  // The library's own name is cleaner than anything read off a receipt.
  const specs = [part?.name, line.name]
    .map((name) => (name ? parseBeltSpec(name) : null))
    .filter((spec) => spec !== null);
  const spec = specs.find(isComplete) ?? specs[0];
  return spec ? { ...readPurchase(source, line, part), ...spec } : null;
}

/**
 * Library parts for lines matched with certainty (exact SKU, or picked by a
 * person). A fuzzy match is not used: it can land on the right belt in the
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
    select: { id: true, name: true, productUrl: true },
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
export async function buildBeltEntries(source: ReceiptSource, lines: CatalogLine[]) {
  const parts = await certainParts(prisma, lines);
  return lines
    .map((line) => toBeltEntry(source, line, parts.get(line.id) ?? null))
    .filter((entry) => entry !== null);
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
    include: { receipt: true, beltEntry: true },
  });
  const { receipt, beltEntry } = row;

  const source: ReceiptSource = {
    receiptId: receipt.id,
    teamId: receipt.teamId,
    vendor: receipt.vendor,
    method: receipt.method,
    rawText: receipt.rawText,
  };
  const lineFor = (
    entry: { quantityDoubts: string[]; productUrl: string | null } | null,
  ): CatalogLine => ({
    id: row.id,
    name: row.parsedName,
    rawText: row.rawText,
    quantity: row.quantity,
    // Whether the receipt printed a quantity isn't kept on the line itself, so
    // carry the earlier answer forward. No earlier entry means not known.
    quantityStated:
      opts.quantityCorrected ||
      (entry !== null && !entry.quantityDoubts.includes('ORDER_QUANTITY_MISSING')),
    productUrl: entry?.productUrl ?? undefined,
    matchedPartId: row.matchedPartId,
    matchConfidence: row.matchConfidence,
  });

  if (!beltEntry?.confirmedByUser) {
    const line = lineFor(beltEntry);
    const part = (await certainParts(tx, [line])).get(line.id) ?? null;
    const data = toBeltEntry(source, line, part);
    if (data) {
      await tx.beltEntry.upsert({ where: { lineItemId: lineId }, create: data, update: data });
    } else if (beltEntry) {
      await tx.beltEntry.delete({ where: { id: beltEntry.id } });
    }
  }
}
