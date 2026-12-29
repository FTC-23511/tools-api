import { readFileSync } from 'node:fs';
import type { Vendor } from '@prisma/client';
import { standardParts } from '../../prisma/data.js';
import type { ParsedReceipt } from '../../src/services/ocr/types.js';
import { makeTextPdf } from './makePdf.js';
import { LAYOUTS, orderTotal, type Layout, type LayoutItem } from './receiptLayouts.js';

/** Pushes the team's whole parts library through every receipt layout. */

export interface LibraryPart {
  id: string;
  name: string;
  sku: string | null;
  vendor: Vendor;
}

const SLUG_VENDOR: Record<string, Vendor> = {
  gobilda: 'GOBILDA',
  rev: 'REV',
  axon: 'AXON',
  ferra: 'FERRA',
  melonbotics: 'MELONBOTICS',
  offsetrobotics: 'OFFSET',
  mata: 'MATA',
  uxcell: 'UXCELL',
};

/** The library as `prisma/seed.ts` builds it: one row per manufacturer and SKU. */
export function loadLibrary(): LibraryPart[] {
  const scraped = (file: string, vendor: Vendor) =>
    (
      JSON.parse(readFileSync(`prisma/data/${file}-parts.json`, 'utf8')) as Array<{
        name: string;
        sku: string | null;
      }>
    ).map((p) => ({ name: p.name, sku: p.sku, vendor }));
  const all = [
    ...standardParts.map((p) => ({
      name: p.name,
      sku: p.sku,
      vendor: SLUG_VENDOR[p.manufacturerSlug],
    })),
    ...scraped('gobilda', 'GOBILDA'),
    ...scraped('rev-duo', 'REV'),
    ...scraped('servocity', 'GOBILDA'),
  ];
  const seen = new Set<string>();
  return all
    .filter(({ vendor, sku, name }) => {
      const key = `${vendor}::${sku ?? name}`;
      return !seen.has(key) && seen.add(key);
    })
    .map((p, i) => ({ ...p, id: `part-${i}` }));
}

/** Repeatable, so a score only moves when the code does. */
function random(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
}

const ITEMS_PER_RECEIPT = 7;

/** Orders of a few items each that between them use every given product once. */
export function makeOrders(products: Array<{ name: string; sku?: string | null }>): LayoutItem[][] {
  const next = random(23511);
  const items = products.map((p, i) => ({
    name: p.name,
    // Pages that group sizes together have no SKU of their own, so they get a
    // made-up one of the usual shape.
    sku: p.sku && !p.sku.startsWith('parent') ? p.sku : `9${String(i % 1000).padStart(3, '0')}-0001-0001`,
    quantity: next() < 0.4 ? 1 : 2 + Math.floor(next() * 14),
    unitPrice: Math.round((0.49 + next() * (next() < 0.1 ? 1500 : 40)) * 100) / 100,
  }));
  const orders: LayoutItem[][] = [];
  for (let i = 0; i < items.length; i += ITEMS_PER_RECEIPT) {
    orders.push(items.slice(i, i + ITEMS_PER_RECEIPT));
  }
  return orders;
}

export interface Reader {
  parse: (text: string, vendor: Vendor) => ParsedReceipt | null;
  htmlToText: (html: string) => string;
  pdfToText: (pdf: Buffer) => Promise<string | null>;
  normalizeWhitespace: (text: string) => string;
}

export interface LayoutScore {
  layout: string;
  items: number;
  /** Right in every field the layout prints. */
  exact: number;
  wrongName: number;
  wrongSku: number;
  wrongQuantity: number;
  wrongPrice: number;
  missed: number;
  invented: number;
  /** Quantities that were read correctly but not trusted. */
  unstated: number;
  receipts: number;
  wrongTotal: number;
  examples: string[];
}

/** The PDF helper only writes Latin-1, so other characters are dropped first. */
const latin1 = (s: string) => s.replace(/[^\x20-\xff]/g, '').replace(/ {2,}/g, ' ').trim();
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const cents = (n: number | undefined) => (n === undefined ? undefined : Math.round(n * 100));

/** Render one order and read it back. */
export async function readLayout(reader: Reader, layout: Layout, order: LayoutItem[], vendor: Vendor) {
  const rendered = layout.render(order);
  const text =
    layout.kind === 'html'
      ? reader.normalizeWhitespace(reader.htmlToText(rendered))
      : layout.kind === 'pdf'
        ? ((await reader.pdfToText(makeTextPdf(rendered.split('\n')))) ?? '')
        : reader.normalizeWhitespace(rendered);
  const parsed = reader.parse(text, vendor);
  return { text, parsed, items: parsed?.items ?? [] };
}

export async function scoreLayout(
  reader: Reader,
  layout: Layout,
  orders: LayoutItem[][],
  vendor: Vendor,
): Promise<LayoutScore> {
  const score: LayoutScore = {
    layout: layout.id, items: 0, exact: 0, wrongName: 0, wrongSku: 0, wrongQuantity: 0,
    wrongPrice: 0, missed: 0, invented: 0, unstated: 0, receipts: 0, wrongTotal: 0, examples: [],
  };
  const note = (text: string) => score.examples.length < 40 && score.examples.push(text);

  for (const original of orders) {
    const order = layout.kind === 'pdf' ? original.map((i) => ({ ...i, name: latin1(i.name) })) : original;
    const { parsed, items: got } = await readLayout(reader, layout, order, vendor);

    score.receipts++;
    if (cents(parsed?.orderTotal) !== cents(orderTotal(order))) score.wrongTotal++;
    score.items += order.length;
    score.missed += Math.max(0, order.length - got.length);
    score.invented += Math.max(0, got.length - order.length);
    if (got.length !== order.length) note(`${got.length} items for ${order.length}: ${got.map((g) => g.name).join(' ## ')}`);

    // Items come out in the order they were printed, so pair by name and fall
    // back to position. Each expected item is then right or wrong on its own.
    const left = [...got];
    order.forEach((want, i) => {
      const named = left.findIndex((g) => squash(g.name) === squash(want.name));
      const at = named >= 0 ? named : got.length === order.length ? left.indexOf(got[i]) : -1;
      if (at < 0) return;
      const [item] = left.splice(at, 1);
      const total = Math.round(want.unitPrice * want.quantity * 100);
      const nameOk = squash(item.name) === squash(want.name);
      const skuOk = !layout.sku || item.sku === want.sku;
      const quantityOk = item.quantity === want.quantity;
      const priceOk = cents(item.unitPrice) === cents(want.unitPrice) && cents(item.lineTotal) === total;
      if (!nameOk) score.wrongName++;
      if (!skuOk) score.wrongSku++;
      if (!quantityOk) score.wrongQuantity++;
      if (!priceOk) score.wrongPrice++;
      if (quantityOk && !item.quantityStated) score.unstated++;
      if (nameOk && skuOk && quantityOk && priceOk) score.exact++;
      else
        note(
          `want ${JSON.stringify(want)} got ${JSON.stringify({
            name: item.name, sku: item.sku, quantity: item.quantity, unitPrice: item.unitPrice, lineTotal: item.lineTotal,
          })}`,
        );
    });
  }
  return score;
}

export async function scoreAllLayouts(reader: Reader, only?: RegExp): Promise<LayoutScore[]> {
  const library = loadLibrary();
  const scores: LayoutScore[] = [];
  for (const layout of LAYOUTS) {
    if (only && !only.test(layout.id)) continue;
    // A layout with SKUs is read as the vendor whose SKUs they are. One without
    // could come from any store, so every name goes through it.
    const runs: Array<[string, Vendor, LibraryPart[]]> = layout.sku
      ? [
          ['goBILDA', 'GOBILDA', library.filter((p) => p.vendor === 'GOBILDA')],
          ['REV', 'REV', library.filter((p) => p.vendor === 'REV')],
        ]
      : [['any', 'OTHER', library]];
    for (const [label, vendor, parts] of runs) {
      const products = parts.map((p, i) => ({
        ...p,
        sku: p.sku ?? (vendor === 'REV' ? `REV-99-${1000 + i}` : null),
      }));
      const score = await scoreLayout(reader, layout, makeOrders(products), vendor);
      scores.push({ ...score, layout: `${layout.id} (${label})` });
    }
  }
  return scores;
}
