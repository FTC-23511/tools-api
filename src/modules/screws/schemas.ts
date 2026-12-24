import { z } from 'zod';
import {
  countShape,
  editableName,
  editableQuantity,
  editableSource,
  purchaseShape,
  tallyShape,
} from '../sizeCatalog/schemas.js';

export const screwHeadSchema = z.enum([
  'SOCKET',
  'BUTTON',
  'FLAT',
  'PAN',
  'HEX',
  'SET',
  'THREAD_FORMING',
]);

/** What someone still has to fill in before an entry is counted. */
export const screwReviewReasonSchema = z.enum(['QUANTITY', 'THREAD', 'LENGTH']);

export const screwSummarySchema = z.object({
  id: z.string(),
  thread: z.string().nullable(),
  /** Null when not recognised, which is shown as "Other" and not asked about. */
  headType: screwHeadSchema.nullable(),
  lengthMm: z.number().nullable(),
  ...countShape,
  /** Empty when the entry is complete and counted. */
  needsReview: z.array(screwReviewReasonSchema),
});

export const screwEntrySchema = screwSummarySchema.extend({
  threadPitchMm: z.number().nullable(),
  material: z.string().nullable(),
  finish: z.string().nullable(),
  ...purchaseShape,
});

export const screwCatalogSchema = z.object({
  /** Only threads the team has. Metric thinnest first, then imperial. */
  threads: z.array(
    z.object({
      thread: z.string(),
      totalQuantity: z.number().int(),
      heads: z.array(
        z.object({
          headType: screwHeadSchema.nullable(),
          label: z.string(),
          totalQuantity: z.number().int(),
          /** Shortest first. Materials and finishes of one length are added together. */
          sizes: z.array(
            z.object({
              lengthMm: z.number(),
              /** A fine-pitch screw is its own row: it won't fit a standard nut. */
              threadPitchMm: z.number().nullable(),
              ...tallyShape,
              entries: z.array(screwEntrySchema),
            }),
          ),
        }),
      ),
    }),
  ),
  /** Every entry someone needs to look at, newest first. */
  needsReview: z.array(screwEntrySchema),
});

const editable = {
  threadPitchMm: z.number().positive().max(10).nullable(),
  headType: screwHeadSchema.nullable(),
  material: z.string().trim().min(1).max(120).nullable(),
  finish: z.string().trim().min(1).max(120).nullable(),
  ...editableSource,
};

const sizeShape = {
  /** One spelling per thread, or the same screw would be listed twice. */
  thread: z
    .string()
    .trim()
    .regex(
      /^(?:M[1-9]\d?(?:\.[1-9])?|(?:\d|1\d|[1-9]\d?\/[1-9]\d?)-[1-9]\d?|#(?:\d|1\d))$/,
      'Use a thread such as M4, M2.6, 6-32, 1/4-20 or #8',
    ),
  lengthMm: z.number().positive().max(100_000),
  quantity: editableQuantity,
};

export const createScrewBody = z
  .object({ ...sizeShape, name: editableName.optional() })
  .merge(z.object(editable).partial());

export const updateScrewBody = z
  .object({ ...sizeShape, ...editable })
  .partial()
  .refine((body) => Object.keys(body).length > 0, {
    message: 'Provide at least one field to update',
  });
