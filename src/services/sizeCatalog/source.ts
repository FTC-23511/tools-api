import type { Vendor } from '@prisma/client';

/** Who made or sold an item, and where to buy it again. */

const BRANDS: Array<[RegExp, string]> = [
  [/\bv-?\s?belt\s?guys\b/i, 'V-Belt Guys'],
  // Spelled every which way on receipts and in conversation ("mecanixxty").
  [/\bmec+h?ani?x+i?ty\b/i, 'MECCANIXITY'],
  [/\buxcell\b/i, 'uxcell'],
  [/\bgobilda\b/i, 'goBILDA'],
  [/\bservocity\b/i, 'ServoCity'],
  [/\brev robotics\b/i, 'REV Robotics'],
];

const VENDOR_BRANDS: Partial<Record<Vendor, string>> = {
  UXCELL: 'uxcell',
  GOBILDA: 'goBILDA',
  REV: 'REV Robotics',
};

/** The shop on Amazon an item came from: "Sold by: Arelene". Not Amazon itself. */
function sellerOf(itemText: string): string | null {
  const seller = itemText.match(/\bsold by:?\s*([^|\n(]{2,60})/i)?.[1].trim();
  return seller && !/^amazon\b/i.test(seller) ? seller : null;
}

/**
 * Brand from the listing itself, then who sold it, then the vendor the receipt was
 * filed under, then (for stores like V-Belt Guys that have no vendor of their own
 * here) a store name printed elsewhere on the receipt. Null rather than a guess.
 */
export function detectBrand(params: {
  itemText: string;
  vendor: Vendor;
  receiptText?: string | null;
}): string | null {
  const find = (text: string) => BRANDS.filter(([re]) => re.test(text)).map(([, name]) => name);

  const inItem = find(params.itemText);
  if (inItem.length > 0) return inItem[0];

  // Every item on such a receipt names its own seller, so the rest of the receipt
  // says nothing about this one.
  if (/\bsold by\b/i.test(params.itemText)) return sellerOf(params.itemText);

  const byVendor = VENDOR_BRANDS[params.vendor];
  if (byVendor) return byVendor;

  // Two known names on one receipt means it can't say which this line is.
  const inReceipt = find(params.receiptText ?? '');
  return inReceipt.length === 1 ? inReceipt[0] : null;
}

const STORE_HOSTS = [
  'vbeltguys.com',
  'uxcell.com',
  'gobilda.com',
  'servocity.com',
  'revrobotics.com',
];
const NOT_A_PRODUCT = /^\/(?:$|account|order|cart|checkout|login|help|contact|unsubscribe)/i;

/**
 * Reduce a receipt link to a clean product page, or null if it isn't one.
 *
 * Only known stores are accepted and the query string is always dropped: links
 * in order emails are often click-trackers or signed account links, which must
 * not end up stored and shown to a whole team.
 */
export function cleanProductUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.replace(/&amp;/g, '&'));
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');

  if (host === 'amazon.com') {
    const asin = url.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?=\/|$)/i)?.[1];
    return asin ? `https://www.amazon.com/dp/${asin.toUpperCase()}` : null;
  }
  if (!STORE_HOSTS.includes(host) || NOT_A_PRODUCT.test(url.pathname)) return null;
  return `https://${url.hostname.toLowerCase()}${url.pathname}`;
}

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Product links in an HTML email, keyed by the text that was linked. */
export function extractProductLinks(html: string): Array<{ text: string; url: string }> {
  const links: Array<{ text: string; url: string }> = [];
  for (const [, attrs, inner] of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const url = href && cleanProductUrl(href[1] ?? href[2]);
    const text = normalize(inner.replace(/<[^>]*>/g, ' ').replace(/&[a-z0-9#]+;/gi, ' '));
    if (url && text) links.push({ text, url });
  }
  return links;
}

/** The same from links already found, as in a PDF. */
export function toProductLinks(
  links: Array<{ text: string; url: string }>,
): Array<{ text: string; url: string }> {
  return links.flatMap((link) => {
    const url = cleanProductUrl(link.url);
    return url ? [{ text: normalize(link.text), url }] : [];
  });
}

/** The link whose text is this item's name. Requires one unambiguous answer. */
export function linkForItem(
  name: string,
  links: Array<{ text: string; url: string }>,
): string | undefined {
  const wanted = normalize(name);
  const urls = new Set(links.filter((l) => l.text === wanted).map((l) => l.url));
  return urls.size === 1 ? [...urls][0] : undefined;
}

/** A product link sitting in plain pasted text next to the item. */
export function urlInText(text: string): string | null {
  for (const [raw] of text.matchAll(/https?:\/\/[^\s|<>"')]+/gi)) {
    const url = cleanProductUrl(raw);
    if (url) return url;
  }
  return null;
}
