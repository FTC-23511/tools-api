import { z } from 'zod';

/** The parts of a catalog entry that are the same whatever was bought. */

export const quantityDoubtSchema = z.enum([
  'PACK_SIZE_MISSING',
  'PACK_SIZE_CONFLICT',
  'ORDER_QUANTITY_MISSING',
  'ORDER_QUANTITY_MATCHES_PACK',
  'READ_FROM_PHOTO',
  'RETURN_STARTED',
]);

export const countShape = {
  /** Individual pieces, not packs. Null until verified. */
  quantity: z.number().int().nullable(),
  /** What to prefill when asking: order quantity x pack size. */
  suggestedQuantity: z.number().int(),
  quantityDoubts: z.array(quantityDoubtSchema),
};

export const purchaseShape = {
  name: z.string(),
  brand: z.string().nullable(),
  productUrl: z.string().nullable(),
  orderQuantity: z.number().int(),
  packSize: z.number().int().nullable(),
  receiptId: z.string().nullable(),
  createdAt: z.string(),
};

export const tallyShape = {
  /** Verified pieces only. */
  quantity: z.number().int(),
  /** Purchases of this size still waiting on a quantity. */
  unverifiedCount: z.number().int(),
  sources: z.array(z.object({ brand: z.string().nullable(), productUrl: z.string().nullable() })),
};

const httpUrl = z
  .string()
  .url()
  .max(2000)
  .refine((v) => /^https?:\/\//i.test(v), 'Must be an http(s) link');

/** Request body fields. */
export const editableSource = {
  brand: z.string().trim().min(1).max(120).nullable(),
  productUrl: httpUrl.nullable(),
};
export const editableQuantity = z.number().int().min(0).max(100_000);
export const editableName = z.string().trim().min(1).max(500);
