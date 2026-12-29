import type { Receipt, ReceiptLineItem } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import type { ExtractionResult } from './ocr/types.js';

/**
 * Noticing that a receipt has been added before, so that nothing is counted twice.
 *
 * The date decides first. The same things bought on another day are a reorder, and
 * two receipts from one day are the same one if they also agree on the total or on
 * everything bought. A receipt with no readable date has to agree on both.
 */
export interface ReceiptFacts {
  /** YYYY-MM-DD */
  date: string | null;
  total: number | null;
  /** What was bought and how many, in no particular order. */
  items: string;
  orderNumber: string | null;
}

const dayOf = (date: Date | string | null | undefined) =>
  date ? new Date(date).toISOString().slice(0, 10) : null;

const listItems = (items: Array<{ name: string; sku?: string | null; quantity: number }>) =>
  items
    .map((i) => `${(i.sku || i.name).toLowerCase().replace(/[^a-z0-9]+/g, '')}x${i.quantity}`)
    .sort()
    .join();

/** "Order # 112-0000000-0000000", "Order #1234567", "Order Number: R123456". */
function findOrderNumber(text: string | null): string | null {
  return (
    text?.match(/\border\s*(?:#|no\.?|number)\s*[:#]?\s*#?\s*([A-Z0-9-]*\d[A-Z0-9-]{3,})/i)?.[1].toUpperCase() ??
    null
  );
}

export function isSameReceipt(a: ReceiptFacts, b: ReceiptFacts): boolean {
  if (a.date && b.date && a.date !== b.date) return false;
  // Two orders to the same store on one day can well come to the same total.
  if (a.orderNumber && b.orderNumber) return a.orderNumber === b.orderNumber;

  const sameTotal = a.total !== null && a.total === b.total;
  const sameItems = a.items !== '' && a.items === b.items;
  return a.date && b.date ? sameTotal || sameItems : sameTotal && sameItems;
}

export function factsOfExtraction({ parsed, rawText }: ExtractionResult): ReceiptFacts {
  return {
    date: dayOf(parsed.purchasedAt),
    total: parsed.orderTotal ?? null,
    items: listItems(parsed.items),
    orderNumber: findOrderNumber(rawText),
  };
}

export function factsOfReceipt(receipt: Receipt & { lineItems: ReceiptLineItem[] }): ReceiptFacts {
  return {
    date: dayOf(receipt.purchasedAt),
    total: receipt.orderTotal === null ? null : Number(receipt.orderTotal),
    items: listItems(
      receipt.lineItems.map((l) => ({ name: l.parsedName, sku: l.parsedSku, quantity: l.quantity })),
    ),
    orderNumber: findOrderNumber(receipt.rawText),
  };
}

/** The receipt this one repeats, if the team already has it. */
export async function findSameReceipt(teamId: string, extraction: ExtractionResult) {
  const facts = factsOfExtraction(extraction);
  const candidates = await prisma.receipt.findMany({
    where: {
      teamId,
      status: { in: ['PARSED', 'CONFIRMED'] },
      ...(facts.date ? { OR: [{ purchasedAt: new Date(facts.date) }, { purchasedAt: null }] } : {}),
    },
    include: { lineItems: true },
    orderBy: { createdAt: 'desc' },
  });
  return candidates.find((receipt) => isSameReceipt(facts, factsOfReceipt(receipt))) ?? null;
}
