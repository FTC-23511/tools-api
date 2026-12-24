import { z } from 'zod';

const pitchSchema = z.union([z.literal(2), z.literal(3), z.literal(5)]);
export const beltProfileSchema = z.enum(['GT2', 'HTD']);

/** What someone still has to fill in before an entry is counted. */
export const reviewReasonSchema = z.enum(['QUANTITY', 'PITCH', 'LENGTH']);

export const quantityDoubtSchema = z.enum([
  'PACK_SIZE_MISSING',
  'PACK_SIZE_CONFLICT',
  'ORDER_QUANTITY_MISSING',
  'ORDER_QUANTITY_MATCHES_PACK',
  'READ_FROM_PHOTO',
]);

export const beltSummarySchema = z.object({
  id: z.string(),
  pitchMm: z.number().int().nullable(),
  lengthMm: z.number().nullable(),
  /** Individual belts, not packs. Null until verified. */
  quantity: z.number().int().nullable(),
  /** What to prefill when asking: order quantity x pack size. */
  suggestedQuantity: z.number().int(),
  quantityDoubts: z.array(quantityDoubtSchema),
  /** Empty when the entry is complete and counted. */
  needsReview: z.array(reviewReasonSchema),
});

export const beltEntrySchema = beltSummarySchema.extend({
  profile: beltProfileSchema.nullable(),
  widthMm: z.number().nullable(),
  teeth: z.number().int().nullable(),
  openEnded: z.boolean(),
  name: z.string(),
  brand: z.string().nullable(),
  productUrl: z.string().nullable(),
  orderQuantity: z.number().int(),
  packSize: z.number().int().nullable(),
  receiptId: z.string().nullable(),
  createdAt: z.string(),
});

export const beltCatalogSchema = z.object({
  /** Always all three pitches, in order, even when one is empty. */
  pitches: z.array(
    z.object({
      pitchMm: z.number().int(),
      label: z.string(),
      totalQuantity: z.number().int(),
      /** Shortest first. Different widths of one length are separate rows. */
      sizes: z.array(
        z.object({
          lengthMm: z.number(),
          widthMm: z.number().nullable(),
          profile: beltProfileSchema.nullable(),
          teeth: z.number().int().nullable(),
          openEnded: z.boolean(),
          /** Verified belts only. */
          quantity: z.number().int(),
          /** Purchases of this size still waiting on a quantity. */
          unverifiedCount: z.number().int(),
          sources: z.array(
            z.object({ brand: z.string().nullable(), productUrl: z.string().nullable() }),
          ),
          entries: z.array(beltEntrySchema),
        }),
      ),
    }),
  ),
  /** Every entry someone needs to look at, newest first. */
  needsReview: z.array(beltEntrySchema),
});

const httpUrl = z
  .string()
  .url()
  .max(2000)
  .refine((v) => /^https?:\/\//i.test(v), 'Must be an http(s) link');

const editable = {
  profile: beltProfileSchema.nullable(),
  widthMm: z.number().positive().max(999).nullable(),
  teeth: z.number().int().positive().max(10_000).nullable(),
  openEnded: z.boolean(),
  brand: z.string().trim().min(1).max(120).nullable(),
  productUrl: httpUrl.nullable(),
};

export const createBeltBody = z
  .object({
    pitchMm: pitchSchema,
    lengthMm: z.number().positive().max(100_000),
    quantity: z.number().int().min(0).max(100_000),
    name: z.string().trim().min(1).max(500).optional(),
  })
  .merge(z.object(editable).partial());

export const updateBeltBody = z
  .object({
    pitchMm: pitchSchema,
    lengthMm: z.number().positive().max(100_000),
    quantity: z.number().int().min(0).max(100_000),
    ...editable,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Provide at least one field to update',
  });
