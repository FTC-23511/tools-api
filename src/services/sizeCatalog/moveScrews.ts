import { findPackSizes } from './quantity.js';
import { parseScrewSpec } from './screws.js';

/** The Screws page entry for packs of screws counted in a team's inventory. */
export function toMovedScrew(item: {
  teamId: string;
  quantity: number;
  part: { name: string; sku: string | null; productUrl: string | null; manufacturer: { name: string } };
}) {
  const { part } = item;
  const sizes = findPackSizes([part.name, part.sku].filter(Boolean).join('\n'));
  const packSize = sizes.length === 1 ? sizes[0] : null;
  return {
    ...parseScrewSpec(part.name)!,
    teamId: item.teamId,
    name: part.name,
    brand: part.manufacturer.name,
    productUrl: part.productUrl,
    orderQuantity: item.quantity,
    packSize,
    quantity: packSize !== null || item.quantity === 0 ? item.quantity * (packSize ?? 0) : null,
    quantityDoubts: packSize !== null || item.quantity === 0 ? [] : ['PACK_SIZE_MISSING'],
  };
}
