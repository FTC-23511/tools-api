/**
 * Working out how many individual pieces a receipt line actually bought.
 *
 * A receipt's "quantity" counts listings, not pieces: one "GT2 Belt - 5 Pack"
 * at Qty 2 is ten belts. Belts in particular are rarely sold singly, and many
 * listings never say how many are in the bag, so the total is only trusted when
 * nothing about it is in doubt. Otherwise a person is asked.
 */

export type QuantityDoubt =
  /** The listing never says how many come in a pack. */
  | 'PACK_SIZE_MISSING'
  /** The listing names more than one pack size ("5 Pack ... 10pcs"). */
  | 'PACK_SIZE_CONFLICT'
  /** The receipt showed no quantity, so 1 was assumed. */
  | 'ORDER_QUANTITY_MISSING'
  /** Order quantity equals the pack size, so it may be the pack size read twice. */
  | 'ORDER_QUANTITY_MATCHES_PACK'
  /** Digits came from a photo, where a 1 and a 7 are easily confused. */
  | 'READ_FROM_PHOTO'
  /** The order shows a return, so what was bought isn't what was kept. */
  | 'RETURN_STARTED';

export interface QuantityReading {
  /** Pieces per pack, when exactly one size is stated. */
  packSize: number | null;
  /** Best guess at total pieces. Only a suggestion when `doubts` is non-empty. */
  suggestedQuantity: number;
  doubts: QuantityDoubt[];
}

export const PACK_PATTERNS = [
  /\b(\d{1,4})\s*-?\s*(?:packs?|pk|pcs?|pieces?|count|ct)\b/gi,
  /\b(?:packs?|pkgs?|sets?|bags?|box(?:es)?|lots?|qty)\s*of\s*(\d{1,4})\b/gi,
  /-pk(\d{1,4})\b/gi,
];

/** Every distinct pack size a listing states, e.g. "(Pack of 5)" -> [5]. */
export function findPackSizes(text: string): number[] {
  const sizes = new Set<number>();
  for (const pattern of PACK_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const size = Number(match[1]);
      if (size > 0) sizes.add(size);
    }
  }
  return [...sizes];
}

export function readQuantity(params: {
  /** Listing text to look for a pack size in. */
  text: string;
  orderQuantity: number;
  /** Whether the receipt printed the quantity, as opposed to it defaulting to 1. */
  orderQuantityStated: boolean;
  fromPhoto: boolean;
  returnStarted?: boolean;
}): QuantityReading {
  const { text, orderQuantity, orderQuantityStated, fromPhoto } = params;
  const sizes = findPackSizes(text);
  const packSize = sizes.length === 1 ? sizes[0] : null;

  const doubts: QuantityDoubt[] = [];
  if (sizes.length === 0) doubts.push('PACK_SIZE_MISSING');
  if (sizes.length > 1) doubts.push('PACK_SIZE_CONFLICT');
  if (!orderQuantityStated) doubts.push('ORDER_QUANTITY_MISSING');
  if (packSize !== null && packSize > 1 && packSize === orderQuantity) {
    doubts.push('ORDER_QUANTITY_MATCHES_PACK');
  }
  if (fromPhoto) doubts.push('READ_FROM_PHOTO');
  if (params.returnStarted) doubts.push('RETURN_STARTED');

  return { packSize, suggestedQuantity: orderQuantity * (packSize ?? 1), doubts };
}
