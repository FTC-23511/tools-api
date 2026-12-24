import type { BeltEntry, ScrewEntry } from '@prisma/client';
import type { z } from 'zod';
import type { quantityDoubtSchema } from './schemas.js';

type PurchaseRow = BeltEntry | ScrewEntry;

/** How many were bought, or what to suggest when asking. */
export function serializeCount(row: PurchaseRow) {
  return {
    quantity: row.quantity,
    suggestedQuantity: row.orderQuantity * (row.packSize ?? 1),
    quantityDoubts: row.quantityDoubts as Array<z.infer<typeof quantityDoubtSchema>>,
  };
}

export function serializePurchase(row: PurchaseRow) {
  return {
    name: row.name,
    brand: row.brand,
    productUrl: row.productUrl,
    orderQuantity: row.orderQuantity,
    packSize: row.packSize,
    receiptId: row.receiptId,
    createdAt: row.createdAt.toISOString(),
  };
}

interface Tallied {
  quantity: number | null;
  brand: string | null;
  productUrl: string | null;
}

/** Add one purchase to the size it belongs to. */
export function addToSize<E extends Tallied>(
  size: {
    quantity: number;
    unverifiedCount: number;
    sources: Array<{ brand: string | null; productUrl: string | null }>;
    entries: E[];
  },
  entry: E,
): void {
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

export const totalQuantity = (groups: Array<{ quantity: number }>) =>
  groups.reduce((sum, g) => sum + g.quantity, 0);
