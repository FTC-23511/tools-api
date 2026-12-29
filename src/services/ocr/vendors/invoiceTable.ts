import type { ParsedLineItem } from '../types.js';
import { parseMoney } from './common.js';

// ─────────────────────────── PDF invoice table ───────────────────────────
//
// BigCommerce stores (goBILDA, ServoCity, REV) *email* a confirmation with one
// field per line. Their *downloadable PDF invoice* is a different animal: a table
// whose long cells wrap across lines. The SKU splits at a hyphen, the name runs
// to three lines, and the quantity leads the row:
//
//   Qty Code/SKU Product Name Price Total     ← column header
//   8 1611-0514-                              ← qty + start of SKU
//   0008                                      ← rest of SKU
//   1611 Series Flanged Ball Bearing (8mm ID  ← name, wrapped
//   x 14mm OD, 5mm Thickness) - 2 Pack
//   $2.99 $23.92                              ← unit + line total → row ends
//   5 5027103001 Wera Tools 3mm ... L-Key $2.99 $14.95   ← or all on one line
//   ...
//   Subtotal $185.55                          ← end of this table
//
// Every row ends with its two prices and nothing else does, so that is what rows
// are split on. The SKU is then simply the second word, whatever it looks like:
// ServoCity's older ones ("638097", "B375-310XL") follow no one pattern.
//
// The table can repeat with its own header on a second page. Every occurrence
// is parsed and the items concatenated. Anything outside a header→Subtotal
// span — the "Credit Card ($217.91)" summary line up top, the bill-to address,
// the totals block — is never looked at.

const HEADER = /^qty\s+code\/sku\s+product\s*name\s+price\s+total$/i;
const TABLE_END = /^(sub\s*total|grand\s*total)\b/i;
const PRICE_PAIR = /\$?\s?([\d,]+\.\d{2})\s+\$?\s?([\d,]+\.\d{2})$/;
const ROW_START = /^(\d{1,4})\s+(\S.*)$/;

/**
 * Join wrapped fragments back together. A long word wraps at a hyphen that
 * belongs to it ("Hex-Plus L-\nKey", "1611-0514-\n0008"), so a fragment ending
 * in "-" continues with no gap; every other break was at a space.
 */
function joinWrapped(fragments: string[]): string {
  return fragments.reduce((acc, part) =>
    /\S-$/.test(acc) ? acc + part : `${acc} ${part}`,
  );
}

function parseRow(row: string[]): ParsedLineItem | null {
  const joined = joinWrapped(row);
  const pair = joined.match(PRICE_PAIR);
  const start = joined.match(ROW_START);
  if (!pair || !start) return null;

  const quantity = Number(start[1]);
  const [sku, ...words] = start[2].replace(PRICE_PAIR, '').trim().split(/\s+/);
  // A one-word row has no way to tell a SKU from a name, so it is called both.
  return {
    rawText: row.join(' '),
    sku,
    name: words.join(' ') || sku,
    quantity: quantity || 1,
    quantityStated: quantity > 0,
    unitPrice: parseMoney(pair[1]),
    lineTotal: parseMoney(pair[2]),
  };
}

export function parseInvoiceTables(lines: string[]): ParsedLineItem[] {
  const items: ParsedLineItem[] = [];
  let row: string[] | null = null;

  for (const line of lines) {
    if (HEADER.test(line)) row = [];
    else if (TABLE_END.test(line)) row = null;
    else if (row) {
      // A page footer or a stray line between rows can't start one.
      if (row.length === 0 && !ROW_START.test(line)) continue;
      row.push(line);
      if (!PRICE_PAIR.test(row.slice(-2).join(' '))) continue;
      const item = parseRow(row);
      if (item) items.push(item);
      row = [];
    }
  }
  return items;
}
