/** Parse a money string like "$12.34" or "1,234.56" into a number. */
export function parseMoney(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return undefined;
  const n = Number.parseFloat(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

/** Far more than any receipt has. Past this, a paste would only tie up the server. */
const MAX_LINES = 4000;
const MAX_LINE_LENGTH = 1000;

/** Split OCR text into trimmed, non-empty lines. */
export function toLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().slice(0, MAX_LINE_LENGTH))
    .filter((l) => l.length > 0)
    .slice(0, MAX_LINES);
}

/** The amount on a labelled line ("Total: $5.00"), or alone on the line below it. */
function amountAt(lines: string[], i: number): number | undefined {
  const inline = lines[i].match(/\$?\s?[\d,]+\.\d{2}(?!\d)/);
  if (inline) return parseMoney(inline[0]);
  // The email lays it out as "Grand total:" / "$217.91", and Shopify adds "USD".
  const next = lines[i + 1]?.match(/^(?:[A-Z]{3}\s*)?\$?\s?([\d,]+\.\d{2})(?:\s*[A-Z]{3})?$/);
  return next ? parseMoney(next[1]) : undefined;
}

/** Find an order total by scanning for a "total" label near the end. */
export function findOrderTotal(lines: string[]): number | undefined {
  // Prefer "Grand Total" / "Order Total" / "Total" — scan bottom-up.
  const patterns = [/grand\s*total/i, /order\s*total/i, /\btotal\b/i];
  for (const pattern of patterns) {
    for (let i = lines.length - 1; i >= 0; i--) {
      if (pattern.test(lines[i]) && !/sub\s*-?total/i.test(lines[i])) {
        const amount = amountAt(lines, i);
        if (amount !== undefined) return amount;
      }
    }
  }
  return undefined;
}

/** Every "Subtotal" on the receipt, with the line it is on. */
export function findSubtotals(lines: string[]): Array<{ line: number; amount: number }> {
  return lines.flatMap((text, line) => {
    const amount = /\bsub\s*-?total\b/i.test(text) ? amountAt(lines, line) : undefined;
    return amount === undefined ? [] : [{ line, amount }];
  });
}

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

/**
 * Try to find a purchase date in common receipt formats. Returns an ISO string at
 * midnight UTC, so that it is the printed day wherever the server is.
 */
export function findPurchaseDate(text: string): string | undefined {
  const iso = (year: number, month: number, day: number) =>
    month >= 1 && month <= 12 && day >= 1 && day <= 31
      ? new Date(Date.UTC(year, month - 1, day)).toISOString()
      : undefined;

  // e.g. 01/23/2026
  for (const [, m, d, y] of text.matchAll(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/g)) {
    const date = iso(Number(y.length === 2 ? `20${y}` : y), Number(m), Number(d));
    if (date) return date;
  }
  // "Jan 23, 2026" and "Aug 25th 2026": the ordinal suffix and the missing
  // comma are both things goBILDA's PDF invoice does.
  const named = text.match(
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i,
  );
  return named
    ? iso(Number(named[3]), MONTHS.indexOf(named[1].toLowerCase()) + 1, Number(named[2]))
    : undefined;
}
