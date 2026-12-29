import type { Vendor } from '@prisma/client';
import type { VendorParser } from '../types.js';
import { findOrderTotal, findPurchaseDate, toLines } from './common.js';
import { parseInvoiceTables } from './invoiceTable.js';
import { parseLineItems, type SkuFormat } from './lineItems.js';

/**
 * What each vendor's SKUs look like.
 *
 * The remaining vendors — AXON, FERRA, MELONBOTICS, OFFSET, MATA, OTHER —
 * deliberately have no entry. They print no SKU, or one whose format is not known
 * here, and a guessed pattern is worse than none: it would either never match, or
 * match the wrong thing confidently. Their receipts are read without one.
 */
const SKUS: Partial<Record<Vendor, SkuFormat>> = {
  // 5203-2402-0027, and 2800-0004-0008-250PK for a bulk pack. Resold tools
  // (5027103001) and ServoCity's older parts (638097, B375-310XL) have others.
  GOBILDA: { pattern: /\b\d{4}-\d{4}-\d{3,4}(?:-\d{1,4}PK)?\b/i, anyCode: true },
  // REV-31-1425. The suffix is part of it: REV-41-1359-PK100 is a pack, and
  // REV-31-1595-RFB a refurbished hub.
  REV: { pattern: /\bREV-\d{2}-\d{3,4}(?:-[A-Z]{1,4}\d{0,4})*\b/i, anyCode: true },
  // a19052400ux0362: a leading letter, a date-like digit run, `ux`, a short
  // serial. NOT VERIFIED against a real uxcell receipt, but distinctive enough
  // that a false positive is implausible.
  UXCELL: { pattern: /\b[a-z]\d{6,12}ux\d{3,5}\b/i },
};

/** Return the parser for a vendor. All of them read the same known layouts. */
export function getVendorParser(vendor: Vendor): VendorParser {
  return (text, v) => {
    const lines = toLines(text);
    // The invoice table comes first: its rows wrap mid-word, which only its own
    // column headings give away.
    const table = parseInvoiceTables(lines);
    const items = table.length > 0 ? table : parseLineItems(lines, SKUS[vendor] ?? {});
    if (items.length === 0) return null;

    return {
      vendor: v,
      items,
      orderTotal: findOrderTotal(lines),
      purchasedAt: findPurchaseDate(text),
    };
  };
}
