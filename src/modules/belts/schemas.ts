import { z } from 'zod';
import {
  countShape,
  editableName,
  editableQuantity,
  editableSource,
  purchaseShape,
  tallyShape,
} from '../sizeCatalog/schemas.js';

const pitchSchema = z.union([z.literal(2), z.literal(3), z.literal(5)]);
export const beltProfileSchema = z.enum(['GT2', 'HTD']);

/** What someone still has to fill in before an entry is counted. */
export const reviewReasonSchema = z.enum(['QUANTITY', 'PITCH', 'LENGTH']);

export const beltSummarySchema = z.object({
  id: z.string(),
  pitchMm: z.number().int().nullable(),
  lengthMm: z.number().nullable(),
  ...countShape,
  /** Empty when the entry is complete and counted. */
  needsReview: z.array(reviewReasonSchema),
});

export const beltEntrySchema = beltSummarySchema.extend({
  profile: beltProfileSchema.nullable(),
  widthMm: z.number().nullable(),
  teeth: z.number().int().nullable(),
  openEnded: z.boolean(),
  ...purchaseShape,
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
          ...tallyShape,
          entries: z.array(beltEntrySchema),
        }),
      ),
    }),
  ),
  /** Every entry someone needs to look at, newest first. */
  needsReview: z.array(beltEntrySchema),
});

const editable = {
  profile: beltProfileSchema.nullable(),
  widthMm: z.number().positive().max(999).nullable(),
  teeth: z.number().int().positive().max(10_000).nullable(),
  openEnded: z.boolean(),
  ...editableSource,
};

export const createBeltBody = z
  .object({
    pitchMm: pitchSchema,
    lengthMm: z.number().positive().max(100_000),
    quantity: editableQuantity,
    name: editableName.optional(),
  })
  .merge(z.object(editable).partial());

export const updateBeltBody = z
  .object({
    pitchMm: pitchSchema,
    lengthMm: z.number().positive().max(100_000),
    quantity: editableQuantity,
    ...editable,
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Provide at least one field to update',
  });
