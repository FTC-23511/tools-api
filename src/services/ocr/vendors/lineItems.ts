import type { ParsedLineItem } from '../types.js';
import { findOrderTotal, findSubtotals, parseMoney } from './common.js';

/**
 * Finding the line items in a receipt, whatever shape it arrives in.
 *
 * Receipts put the same few facts in very different orders. An OCR'd photo has a
 * whole item on one line; an email or a pasted table gives every field a line of
 * its own; goBILDA prints the name above the SKU and other stores below it;
 * Amazon puts the count first and Shopify puts it after the name.
 *
 * What they share is that an item's facts sit together and its price comes after
 * its name. So the receipt is first broken into fields (a name, a SKU, a
 * quantity, a price), and then read top to bottom: an item closes once it has a
 * price and the next name, SKU or leading quantity turns up. Nothing here depends
 * on which store it is, beyond the shape of its SKUs.
 */

type Field =
  /** `isName` when the layout itself says this line is the product's name. */
  | { kind: 'text'; text: string; isName?: boolean; lead?: number; tail?: number }
  | { kind: 'sku'; sku: string }
  /** Looks like a part number, but could be a variant such as "MK2-25T". */
  | { kind: 'code'; code: string }
  | { kind: 'quantity'; value: number }
  /** A number on its own: a quantity, going by what is around it. */
  | { kind: 'integer'; value: number }
  | { kind: 'money'; amount: number }
  /** Which of the two prices a store that prints only one is showing. */
  | { kind: 'priceIs'; price: SinglePrice; belowName?: boolean }
  /** A negative amount, which is a discount or a refund. */
  | { kind: 'discount' }
  /** Totals, shipping, payment: ends the item before it and is never part of one. */
  | { kind: 'break' };

type SinglePrice = 'unit' | 'line';
type Token = Field & { line: number };

/**
 * A price. With a dollar sign it can be anywhere. Without one it has to be the
 * last thing on the line, because names carry decimals of their own: "M2.6 x
 * 0.45mm", "Servo Gearbox (1.26 sec/60°, 8 RPM)".
 */
const AMOUNT = String.raw`[\d,]*\d\.\d{2}(?![\d.])`;
const DOLLARS = new RegExp(String.raw`\$\s?${AMOUNT}`, 'g');
const BARE_TAIL = new RegExp(String.raw`(?:^|\s)${AMOUNT}(?:\s+${AMOUNT})*$`);
const NEGATIVE = new RegExp(String.raw`[-−–]\s?\$\s?${AMOUNT}|\(\s*[-−]?\$\s?${AMOUNT}\s*\)|(?:^|\s)[-−]${AMOUNT}$`);

/**
 * Lines that end the item list, or are never items themselves.
 *
 * The payment / savings / tax-variant group matters as much as the totals one: a
 * receipt is littered with dollar amounts that aren't purchases — "Credit Card
 * ($217.91)", "Visa ending 4242", "You saved $12.00", "GST $4.10".
 */
const NOT_AN_ITEM =
  /sub\s*-?total|shipping|handling|\btax(?:es)?\b|\btotal\b|discount|coupon|promo|order\s*(?:#|number)|invoice|payment|billing|ship\s*to|bill\s*to|tracking|credit\s*card|debit\s*card|\bvisa\b|mastercard|\bamex\b|american\s*express|\bpaypal\b|card\s*ending|ending\s*in\s*\d|(?:[x*•]\s*){3,}\d{2,4}|cardholder|auth(?:orization)?\s*(?:code|#)|approval\s*(?:code|#)|you\s*saved|\bsavings\b|\brewards\b|loyalty|store\s*credit|^collected:|gift\s*card|\bgst\b|\bhst\b|\bpst\b|\bqst\b|\bvat\b|^(?:(?:processing|service|convenience|handling|recycling)\s+)?fees?\b|^(?:tip|merchandise|donation|dut(?:y|ies)|surcharge|insurance|package protection|amount (?:paid|due)|balance|change|cash|paid)\b|\brefund/i;

/** Lines that sit in among an item's fields without being one. */
const NOISE = new RegExp(
  [
    // Around the item list
    String.raw`^(?:from|to|date|subject|cc|sent|reply-to|phone|email|e-mail)\s*:`,
    String.raw`^(?:hi|hello|dear|thanks|thank\s+you)\b`,
    String.raw`\border\s+(?:confirmation|summary|details?|items?|date|placed|received|history|status)\b|^(?:your|view(?: or edit)?(?: your)?)\s+order\b|\border$`,
    String.raw`^\d+\s+items?(?=$|\s*[:(]|\s+\$)`,
    String.raw`^items?\s+(?:ordered|shipped|in\s+(?:this|your))\b|^placed\s+on\b|^or\s+visit\s+our\s+store`,
    String.raw`^we(?:'|’)?(?:re|ll| are| will)\b|^customer\s+information\b`,
    // Around each item on Amazon and BigCommerce
    String.raw`^(?:sold|supplied|shipped|fulfilled|ordered)\s+(?:by|on|from)\b`,
    String.raw`^(?:brand|condition|auto-delivered|availability)\s*:`,
    String.raw`^(?:return|refund)\s+(?:started|requested|approved|received|issued|completed?|in\s+progress)\b|^(?:refunded|returned)\b`,
    String.raw`^package\s+was\b|^view\s+related\b`,
    String.raw`^return(?:s|\b(?=\s+(?:or|window|eligib|and\s+product|items?|policy|complete)))`,
    String.raw`^(?:delivered|arriving|arrives|now\s+arriving|out\s+for\s+delivery|not\s+yet\s+(?:shipped|dispatched))\b`,
    String.raw`^your\s+(?:package|order|return|refund|item)\b|^\d+\s+shipments?\b|^shipment\s+\d`,
    String.raw`^(?:buy\s+it\s+again|view\s+(?:your\s+item|return)|get\s+product\s+support|track\s+(?:package|your|shipment)|leave\s+seller|write\s+a\s+product|ask\s+product|share\s+gift|back\s+to\s+top|in\s+stock|skip\s+to)\b`,
    // Bare dates and addresses of web pages or people
    String.raw`^(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?,?\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b`,
    String.raw`^\d{1,4}[\/-]\d{1,2}[\/-]\d{2,4}$|^\S+@\S+\.\S+$|^#?\d{7,}$(?<!\d{7,12})`,
  ].join('|'),
  'i',
);

/** Amazon heads each shipment with where it is, and that goes for all items under it. */
const RETURN_HEADING =
  /^(?:your\s+)?(?:return|refund)\s+(?:is\s+)?(?:started|requested|approved|received|issued|completed?|in\s+progress)\b|^(?:refunded|returned)\b/i;
const DELIVERY_HEADING = /^(?:delivered|arriving|arrives|now\s+arriving|out\s+for\s+delivery|shipped|not\s+yet)\b/i;

const HEADING = String.raw`(?:line\s+)?(?:items?|products?|names?|descriptions?|sku|code|mpn|part(?:\s*(?:no\.?|#|number))?|qty|quantity|ordered|unit|each|ea|per|price|cost|amount|total)`;
/** A table's column headings, all on one line or one cell at a time. */
const HEADINGS = new RegExp(String.raw`^(?:${HEADING}(?:\s*[:\/|])?\s*)+$`, 'i');

const QUANTITY_HEADING = /\b(?:qty|quantity)\b/i;
const NAME_HEADING = /\b(?:items?|products?|names?|descriptions?)\b/i;

const PRICE_LABEL = /^(?:(?:item|line|unit|extended|sale|your|list)\s+(?:price|cost|total|amount)|price|cost)\s*:?\s*(?=\$?\s?\d)/i;

const QUANTITY_CELL =
  /^(?:(?:[Qq]ty|QTY|[Qq]uantity|QUANTITY)\.?(?:\s+[Oo]rdered)?\s*[:x×]?\s*(\d{1,4})|[x×]\s*(\d{1,4})|(\d{1,3})\s*[xX×@])$/;
const SKU_LABEL = /^(?:sku|mpn|asin|item\s*(?:no\.?|#|number)|part\s*(?:no\.?|#|number))\s*[:#]?\s*(?=\S*\d)(\S+)$/i;
/** One word with a digit in it. Three digits at least, unless the store is known. */
const CODE = /^(?=\S*\d)[A-Z0-9][A-Z0-9._\/-]{3,24}$/i;
/** "300mm", "25T", "M3x10" and "10pcs" are sizes, not part numbers. */
const SIZE_WORD =
  /^(?:#|M)?\d{1,3}(?:[.\/]\d+)?(?:mm|cm|m|in|inch|ft|t|v|a|ma|w|g|kg|lb|oz|awg|rpm|pcs?|pk|packs?|ct|"|”)?(?:[x×].*)?$/i;
/** Certain enough to take off the front of a name. "5203" is a series, not a part. */
const isPartNumber = (word: string) =>
  CODE.test(word) && (word.match(/\d/g) ?? []).length >= 3 && !/^\d{4}$/.test(word) && !SIZE_WORD.test(word);
const VARIANT_WORD =
  /^(?:[\d.\/x×#"“”°:-]+(?:mm|cm|m|in|inch|ft|t|v|a|w|g|kg|lb|oz|awg|rpm|pcs?|pk|packs?|ct)?|M\d.*|x|\/|-|packs?|pcs|pieces?|sets?|of|tooth|teeth|black|white|red|blue|green|yellow|orange|gr[ae]y|silver|gold|purple|pink|clear|small|medium|large|xs|s|m|l|xl|left|right|male|female|default|title)$/i;

/** "300mm", "Black / 10 Pack" or "Length: 8mm": which one of a product it was. */
function isVariant(text: string): boolean {
  return (
    /^[A-Za-z][\w ()\/-]{0,30}:\s+\S/.test(text) ||
    text.split(/\s+/).every((word) => VARIANT_WORD.test(word.replace(/[(),]/g, '')))
  );
}

/** Whether a line break fell in the middle of a name. */
function isWrapped(before: string, after: string): boolean {
  const open = (s: string) => s.split('(').length - s.split(')').length;
  return (
    open(before) > 0 ||
    /(?:[-,\/&]|\b(?:x|with|for|and|of|to))$/i.test(before) ||
    /^(?:[)&,-]|(?!uxcell)[a-z]+(?:[\s,)]|$))/.test(after)
  );
}

/** McMaster-Carr counts in packs, in the column where other stores have a number. */
const PACKS_CELL = /^(\d{1,4})\s+(?:packs?|pkgs?)$/i;

const COLUMN_GAP = /\s*\t\s*| {2,}|\s\|\s/;

export interface SkuFormat {
  /** The shape of this store's SKUs, matched as a whole word. */
  pattern?: RegExp;
  /**
   * The store also has SKUs of no fixed shape, so any lone word with a digit next
   * to a name may be one.
   */
  anyCode?: boolean;
}

/** Break one line into fields. `skuFirst` when rows here start with their SKU. */
function readLine(line: string, format: SkuFormat, skuFirst: boolean): Field[] {
  const text = line
    .replace(/<?https?:\/\/[^\s>]+>?/gi, ' ')
    .replace(/\b(?:US|USD)\s?\$/g, '$')
    .replace(/(\d\.\d{2})\s*(?:USD|CAD)\b/g, '$1')
    // "Item price: $5.99" and "Item total: $11.98" are only the prices.
    .replace(PRICE_LABEL, '')
    .trim();
  if (!text) return [];

  const hasSku = format.pattern?.test(text) ?? false;
  if (!hasSku) {
    if (NEGATIVE.test(text)) return NOT_AN_ITEM.test(text) ? [{ kind: 'break' }] : [{ kind: 'discount' }];
    // Amazon names the seller straight after the item, and prices it singly.
    if (/^sold\s+by\b/i.test(text)) return [{ kind: 'priceIs', price: 'unit', belowName: true }];
    if (HEADINGS.test(text) && !/^(?:sub)?total\W*$/i.test(text)) return [];
    if (NOISE.test(text)) return NOT_AN_ITEM.test(text) ? [{ kind: 'break' }] : [];
    if (NOT_AN_ITEM.test(text)) return [{ kind: 'break' }];
  }

  // Columns are two or more spaces apart, or a tab. Neighbouring cells of text
  // are put back together, and so is a series number ("1802  Series Servo Frame"):
  // some names have a double space in them.
  const fields: Field[] = [];
  const oneCell = /^\d{1,4}\s+of\s*:/i.test(text);
  const cells = oneCell ? [text.replace(/\s+/g, ' ')] : text.split(COLUMN_GAP);
  // Beside a price and no other number, "2 packs" is how many were bought. Beside
  // a number, or on a line of its own, it says how the product is sold.
  const countsPacks =
    cells.length > 2 && /\d\.\d{2}/.test(cells.at(-1)!) && !cells.some((c) => /^\d{1,4}$/.test(c));
  for (const cell of cells) {
    const packs = countsPacks && cell.match(PACKS_CELL)?.[1];
    if (packs) {
      fields.push({ kind: 'quantity', value: Number(packs) });
      continue;
    }
    for (const field of readCell(cell, format, skuFirst && fields.length <= 1)) {
      const last = fields.at(-1);
      if (field.kind === 'text' && last?.kind === 'text' && !last.isName) {
        fields[fields.length - 1] = { ...field, text: `${last.text} ${field.text}`, lead: last.lead };
      } else if (field.kind === 'text' && last?.kind === 'integer' && last.value >= 1000) {
        fields[fields.length - 1] = { ...field, text: `${last.value} ${field.text}` };
      } else fields.push(field);
    }
  }
  return fields;
}

/** Break a cell into fields. One that is only a price or a number is the easy case. */
function readCell(cell: string, format: SkuFormat, skuFirst: boolean): Field[] {
  let text = cell.trim();

  const dollars = [...text.matchAll(DOLLARS)];
  const from = dollars[0]?.index ?? text.match(BARE_TAIL)?.index;
  if (from !== undefined) {
    const amounts = dollars.length > 0 ? dollars.map((m) => m[0]) : text.slice(from).trim().split(/\s+/);
    const money = amounts
      // A price written twice with no gap is one price, said again for a screen reader.
      .filter((a, i) => i === 0 || a !== amounts[i - 1] || !text.includes(a + a))
      .map((a): Field => ({ kind: 'money', amount: parseMoney(a)! }));
    // Anything after the price ("each", "in stock") is not part of the name.
    return [...readCell(text.slice(0, from), format, skuFirst), ...money];
  }
  // Bullets, and the specks an OCR sees in the gap between two columns.
  text = text.replace(/^[*•·]\s+/, '').replace(/(?:\s+[^\p{L}\p{N}\s$)"”″°]{1,3})+$/u, '');
  if (!text) return [];
  if (/^free$/i.test(text)) return [{ kind: 'money', amount: 0 }];
  if (/^(?:n\/a|each|ea\.?|[|=:-]+)$/i.test(text)) return [];

  if (/^\d{1,4}$/.test(text)) return [{ kind: 'integer', value: Number(text) }];
  const quantity = text.match(QUANTITY_CELL);
  if (quantity) return [{ kind: 'quantity', value: Number(quantity[1] ?? quantity[2] ?? quantity[3]) }];
  const labelled = text.match(SKU_LABEL)?.[1];
  if (labelled) return [{ kind: 'sku', sku: labelled }];

  const sku = format.pattern && text.match(format.pattern);
  if (sku) {
    const before = text.slice(0, sku.index).replace(/\bsku\s*:?\s*$/i, '');
    const after = text.slice(sku.index! + sku[0].length);
    return [
      ...readCell(before.replace(/[\s([-]+$/, ''), format, false),
      { kind: 'sku', sku: sku[0] },
      ...readCell(after.replace(/^[\s)\]:-]+/, ''), format, false),
    ];
  }

  const digits = text.replace(/\D/g, '').length;
  if (CODE.test(text) && (format.anyCode || digits >= 3) && !SIZE_WORD.test(text)) {
    // A long number is only a SKU at a store known to use them.
    return format.anyCode || !/^\d+$/.test(text) ? [{ kind: 'code', code: text }] : [];
  }
  if (skuFirst) {
    const [, lead, code, rest] = text.match(/^(?:(\d{1,3})\s+)?(\S+)\s+(\S.*)$/) ?? [];
    if (code && isPartNumber(code)) {
      return [
        ...(lead ? [{ kind: 'integer', value: Number(lead) } as const] : []),
        { kind: 'sku', sku: code },
        ...readCell(rest, format, false),
      ];
    }
  }
  return readName(text);
}

/** A cell with a name in it, and perhaps the quantity run together with it. */
function readName(text: string): Field[] {
  // Amazon's invoice: "2 of: uxcell M3x10mm ... Screws 50pcs".
  const of = text.match(/^(\d{1,4})\s+of\s*:\s*(\S.*)$/i);
  if (of) {
    return [
      { kind: 'quantity', value: Number(of[1]) },
      { kind: 'text', text: of[2], isName: true },
      { kind: 'priceIs', price: 'unit' },
    ];
  }
  // Shopify: "Axon MAX MK2 × 2", or "× 1 of 2" for part of an order.
  const times = text.match(/^(\S.*?)\s*×\s*(\d{1,4})(?:\s+of\s+\d{1,4})?$/);
  if (times) {
    return [
      { kind: 'text', text: times[1], isName: true },
      { kind: 'quantity', value: Number(times[2]) },
      { kind: 'priceIs', price: 'line' },
    ];
  }

  // "Hub Qty 2", "Hub x 2", "Hub 2 x" and "2 x Hub". Not "27 x 44 Hole", nor
  // "1 x 3 Hole Plate": there, a number is on both sides. "Kit V2 x 4" is fine,
  // but "M3 x 10" is a size.
  const after =
    text.match(/^(\S.*?)[\s,;-]+(?:qty|quantity)\.?\s*[:x×]?\s*(\d{1,4})$/i) ??
    text.match(/^(\S.*?(?:[^\s\d.]|\s(?!M\d)[A-Z]+\d+))\s+[x×]\s?(\d{1,3})$/i) ??
    text.match(/^(\S.*?[^\s\d.])\s+(\d{1,3})\s*[x×@]$/i);
  if (after) {
    return [
      { kind: 'text', text: after[1] },
      { kind: 'quantity', value: Number(after[2]) },
    ];
  }
  const before =
    text.match(/^(\d{1,3})\s*[x×]\s+(?=[A-Z(#"])(\S.*)$/i) ??
    text.match(/^(?:qty|quantity)\.?\s*[:x×]?\s*(\d{1,4})[\s,;-]+(\S.*)$/i);
  if (before) {
    return [
      { kind: 'quantity', value: Number(before[1]) },
      { kind: 'text', text: before[2] },
    ];
  }
  // A number at either end may be the quantity or part of the name ("4 Hole
  // Beam"). The prices settle it later.
  return [
    {
      kind: 'text',
      text,
      lead: Number(text.match(/^(\d{1,4})\s+(?![x×]\s*\d)/i)?.[1]) || undefined,
      tail: Number(text.match(/\s(\d{1,4})$/)?.[1]) || undefined,
    },
  ];
}

interface Draft {
  texts: Array<Extract<Token, { kind: 'text' }>>;
  sku?: string;
  /** How many texts came before the SKU. */
  skuAt: number;
  quantity?: number;
  prices: number[];
  priceIs?: SinglePrice;
  firstLine: number;
  lastLine: number;
}

/** A part number in the first column with a name beside it, which only a new row has. */
function startsRow(tokens: Token[], i: number): boolean {
  const [before, token, beside] = [tokens[i - 1], tokens[i], tokens[i + 1]];
  return (
    token.kind === 'code' &&
    beside?.kind === 'text' &&
    before?.line !== token.line &&
    beside.line === token.line &&
    isPartNumber(token.code) &&
    !isVariant(beside.text)
  );
}

/**
 * Make one name of the lines directly above `line`. A long one wraps between any
 * two words ("270mm Pitch Length x 6mm" / "Width x 2.4mm Height"), so nothing in
 * the text itself says that it goes on.
 */
function joinNameAbove(draft: Draft, line: number): void {
  const name: Draft['texts'] = [];
  let at = line;
  while (draft.texts.length > 0 && at - draft.texts.at(-1)!.line <= 1) {
    const text = draft.texts.pop()!;
    at = text.line;
    // The alt text of the product photo repeats the name.
    if (text.text !== name[0]?.text) name.unshift(text);
  }
  if (name.length === 0) return;
  const text = name.reduce((all, t) => `${all}${/\S-$/.test(all) || !all ? '' : ' '}${t.text}`, '');
  draft.texts.push({ ...name.at(-1)!, text, lead: name[0].lead, isName: true });
  draft.skuAt = Math.min(draft.skuAt, draft.texts.length);
}

/** Group fields into items. An item is over once it has a price and another begins. */
function groupFields(tokens: Token[], nameAboveSku: boolean): Draft[] {
  const drafts: Draft[] = [];
  let open: Draft | null = null;
  const close = () => {
    if (open) drafts.push(open);
    open = null;
  };
  const start = (line: number): Draft => {
    close();
    open = { texts: [], skuAt: 0, prices: [], firstLine: line, lastLine: line };
    return open;
  };

  tokens.forEach((token, i) => {
    const next = tokens[i + 1]?.kind;
    const named = next === 'text' || next === 'sku' || next === 'code';
    const priced = open !== null && open.prices.length > 0;
    const { line } = token;

    switch (token.kind) {
      case 'break':
        close();
        return;
      case 'discount':
        // "TEAM10" / "-$5.00": what was thought to be a name is the discount's.
        if (open && !priced && !open.sku && open.quantity === undefined) open = null;
        return;
      case 'text': {
        const draft: Draft = open && !priced ? open : start(line);
        draft.texts.push(token);
        break;
      }
      case 'code':
        // Directly under a name, or directly above one. Otherwise it is a variant.
        if (open && !priced && open.texts.length > 0 && !open.sku && next !== 'text') {
          open.sku = token.code;
          open.skuAt = open.texts.length;
        } else if (next === 'text' && (!open || priced || startsRow(tokens, i))) {
          start(line).sku = token.code;
        } else if (open && !priced) {
          open.texts.push({ kind: 'text', text: token.code, line });
        }
        break;
      case 'sku': {
        let draft: Draft = open && !priced ? open : start(line);
        if (draft.sku) {
          // The item before had no price, and may have taken this one's name.
          const taken = nameAboveSku && draft.texts.length > draft.skuAt ? draft.texts.pop() : undefined;
          draft = start(line);
          if (taken) draft.texts.push(taken);
        }
        draft.sku = token.sku;
        draft.skuAt = draft.texts.length;
        break;
      }
      case 'integer':
      case 'quantity': {
        // Above a name, a quantity belongs to the item it introduces, unless the
        // item it is under is still waiting for one, or it is on the end of that
        // item's name. Anywhere else, such as between two prices, it is this item's.
        const before = tokens[i - 1];
        const waiting =
          open !== null &&
          open.quantity === undefined &&
          tokens[i + 1]?.line !== line &&
          ((before?.kind === 'text' && before.line === line) ||
            (priced ? token.kind === 'quantity' : open.sku !== undefined));
        const leads: boolean = named && !waiting;
        const draft: Draft | null = leads ? start(line) : open;
        if (draft) draft.quantity ??= token.value;
        break;
      }
      case 'priceIs':
        if (!open) return;
        open.priceIs = token.price;
        // Amazon's seller line comes straight after the name.
        if (token.belowName && !priced) joinNameAbove(open, line);
        break;
      case 'money':
        if (!open) return;
        open.prices.push(token.amount);
        break;
    }
    if (open) (open as Draft).lastLine = line;
  });
  close();
  return drafts;
}

/** Put a draft's lines of text together as its name, leaving out what isn't one. */
function readTexts(draft: Draft, typicalTexts: number, nameAboveSku: boolean) {
  // The alt text of the product photo repeats the name directly above it.
  type Text = Draft['texts'][number];
  const texts: Array<Text & { afterSku: boolean }> = [];
  let repeated = false;
  draft.texts.forEach((t, i) => {
    const afterSku = draft.sku !== undefined && i >= draft.skuAt;
    const last = texts.at(-1);
    if (last?.text === t.text) {
      last.isName = true;
      repeated = true;
    } else if (last && last.afterSku === afterSku && !last.isName && isWrapped(last.text, t.text)) {
      last.text = `${last.text}${/\S-$/.test(last.text) ? '' : ' '}${t.text}`;
      last.isName ||= t.isName;
      last.tail = t.tail;
    } else texts.push({ ...t, afterSku });
  });
  if (texts.length === 0) return null;

  let at = texts.findIndex((t) => t.isName);
  let following: typeof texts = [];
  if (at >= 0) {
    // Only a layout that marks its names is sure that what follows is a variant.
    following = repeated || draft.priceIs === 'unit' ? [] : texts.slice(at + 1);
  } else if (draft.sku) {
    const below = texts.findIndex((t) => t.afterSku);
    const above = below < 0 ? texts.length - 1 : below - 1;
    at = below < 0 || (above >= 0 && (nameAboveSku || isVariant(texts[below].text))) ? above : below;
  } else {
    // Every item in one receipt is laid out alike, so any more lines than usual
    // are something else that happened to come before the name.
    at = Math.max(0, texts.length - typicalTexts);
    while (at > 0 && isVariant(texts[at].text)) at--;
    if (typicalTexts > 1) following = texts.slice(at + 1);
  }
  const extras = following.length > 0 ? following : texts.slice(at + 1).filter((t) => isVariant(t.text));
  return { ...texts[at], extras: extras.map((t) => t.text) };
}

/**
 * Take a quantity off the end of a name, for a row whose columns ran together:
 * "45 Degree Mounting Block 4  $31.96" under "Product Quantity Price".
 */
function takeColumnQuantity(draft: Draft, end: 'lead' | 'tail'): void {
  const text = draft.texts.filter((t) => t[end] !== undefined).at(-1);
  if (!text || draft.quantity !== undefined || draft.prices.length !== 1) return;
  draft.quantity = text[end];
  text.text = text.text.replace(end === 'lead' ? /^\d+\s+/ : /\s+\d+$/, '');
}

const cents = (n: number) => Math.round(n * 100);
/** How many times `unit` goes into `total`, when it is a whole number of times. */
function timesInto(unit: number, total: number): number | null {
  const n = Math.round(total / unit);
  return unit > 0 && n > 0 && Math.abs(cents(total) - n * cents(unit)) <= 1 ? n : null;
}

interface Item extends ParsedLineItem {
  /** Set while it isn't settled which price this is. */
  single?: { price: number; is?: SinglePrice };
  firstLine: number;
}

function toItem(draft: Draft, texts: ReturnType<typeof readTexts>, lines: string[]): Item {
  let name = texts?.text ?? '';
  let { quantity } = draft;
  const { prices } = draft;
  const first = prices[0];
  const last = prices.at(-1);

  let unitPrice = first;
  let lineTotal = last;
  if (prices.length > 1 && first > last!) {
    // Either the total was read first, being level with the name in a column of
    // its own, or this is what the line cost before and after a discount.
    if (quantity && quantity > 1 && draft.priceIs !== 'line' && timesInto(last!, first) === quantity) {
      unitPrice = last!;
      lineTotal = first;
    } else unitPrice = Math.round(cents(last!) / (quantity || 1)) / 100;
  } else if (prices.length > 1) {
    // Two prices are the unit price and the line total, and the one goes into the
    // other as many times as were bought. That tells a quantity run into the
    // name from a name that has a number at its end.
    const times = timesInto(first, last!);
    if (quantity === undefined && times !== null) {
      if (texts?.tail === times) name = name.replace(/\s+\d+$/, '');
      else if (texts?.lead === times) name = name.replace(/^\d+\s+/, '');
      quantity = times;
    } else if (quantity) {
      // No discount makes a line cost more than its price times its quantity, so
      // then it is the quantity that was misread.
      if (times !== null && times > quantity) quantity = times;
      // With three, the first is what it cost before a discount.
      unitPrice = prices.find((p) => timesInto(p, last!) === quantity) ?? first;
      if (draft.priceIs === 'line') unitPrice = Math.round(cents(last!) / quantity) / 100;
    }
  }

  name = [name, ...(texts?.extras ?? [])].join(' - ').replace(/\s{2,}/g, ' ').trim();
  return {
    rawText: lines.slice(draft.firstLine, draft.lastLine + 1).join(' | '),
    sku: draft.sku,
    name: name.length >= 2 ? name : (draft.sku ?? name),
    quantity: quantity || 1,
    quantityStated: Boolean(quantity),
    unitPrice,
    lineTotal,
    single: prices.length === 1 ? { price: first, is: draft.priceIs } : undefined,
    firstLine: draft.firstLine,
  };
}

/**
 * Settle the lines that print one price, and drop what isn't an item, by checking
 * against the receipt's own arithmetic.
 */
function reconcile(items: Item[], lines: string[]): Item[] {
  const subtotals = findSubtotals(lines);
  const sumTo = (list: Item[], is: SinglePrice) =>
    list.reduce((sum, i) => sum + (i.single ? cents(i.single.price) * (is === 'unit' ? i.quantity : 1) : cents(i.lineTotal ?? 0)), 0);

  // Items that already add up to a subtotal printed above whatever comes next
  // leave nothing for it to be but a fee.
  for (const { line, amount } of subtotals) {
    const before = items.filter((i) => i.firstLine < line);
    if (before.length === 0 || before.length === items.length) continue;
    const itemsBelow = subtotals.some((s) => s.line > line && s.amount !== amount);
    if (!itemsBelow && [sumTo(before, 'unit'), sumTo(before, 'line')].includes(cents(amount))) {
      items = before;
      break;
    }
  }

  const printed = subtotals.length > 0 ? subtotals.map((s) => s.amount) : [findOrderTotal(lines)];
  const matches = (is: SinglePrice) =>
    printed.some((amount) => amount !== undefined && Math.abs(cents(amount) - sumTo(items, is)) <= 1);
  const agreed = matches('unit') === matches('line') ? undefined : matches('unit') ? 'unit' : 'line';

  return items.map((item) => {
    if (!item.single) return item;
    const { price, is: marked } = item.single;
    // Stores that print one price per line nearly always print the line's total.
    const is = agreed ?? marked ?? 'line';
    return {
      ...item,
      unitPrice: is === 'unit' ? price : Math.round(cents(price) / item.quantity) / 100,
      lineTotal: is === 'unit' ? Math.round(cents(price) * item.quantity) / 100 : price,
      // Amazon only prints a quantity above one. When its single prices add up to
      // the subtotal, each really was bought the number of times read here.
      quantityStated: item.quantityStated || (marked === 'unit' && matches('unit')),
    };
  });
}

/** Whether the lines with an item and its price on them all begin with a part number. */
function everyRowStartsWithCode(lines: string[]): boolean {
  const rows = lines.filter((l) => /[a-z]{3}.*\d\.\d{2}$/i.test(l) && !NOT_AN_ITEM.test(l));
  return (
    rows.length > 1 &&
    rows.every((l) => {
      const [first, ...others] = l.replace(/^\d{1,3}\s+/, '').split(COLUMN_GAP);
      return isPartNumber(first.split(' ')[0]) && !others.some(isPartNumber);
    })
  );
}

/** Extract the line items from a receipt's lines. */
export function parseLineItems(lines: string[], format: SkuFormat): ParsedLineItem[] {
  const heading = lines.find((l) => HEADINGS.test(l) && /sku|code|part|mpn/i.test(l));
  const known: SkuFormat = { ...format, anyCode: format.anyCode || heading !== undefined };
  const startsWithSku = (l: string) => {
    const at = format.pattern ? l.replace(/^\d{1,3}\s+/, '').search(format.pattern) : -1;
    return at === 0 && /\d\.\d{2}/.test(l);
  };
  const skuFirst =
    lines.some(startsWithSku) ||
    (heading !== undefined && /^(?:qty\s+|quantity\s+)?(?:sku|code|part|mpn)\S*\s+\S/i.test(heading)) ||
    (heading === undefined && known.anyCode === true && everyRowStartsWithCode(lines));

  // Under "Line  Product  Ordered", rows start with their place in the list.
  const numbered = lines.some((l) => HEADINGS.test(l) && /^line\s+(?!items?\b)/i.test(l));
  const tokens = lines.flatMap((text, line) =>
    readLine(numbered ? text.replace(/^\d{1,3}\s+(?=\S)/, '') : text, known, skuFirst).map(
      (field): Token => ({ ...field, line }),
    ),
  );

  // Whether names sit above their SKUs or below, going by the ones that can only
  // be read one way.
  const votes = tokens.reduce((sum, token, i) => {
    if (token.kind !== 'sku' && token.kind !== 'code') return sum;
    const above = tokens[i - 1]?.kind === 'text';
    const below = tokens[i + 1]?.kind === 'text';
    return above === below ? sum : sum + (above ? 1 : -1);
  }, 0);
  const nameAboveSku = votes > 0;

  // Whether each line is under a heading that says its items are going back.
  let returning = false;
  const isReturning = lines.map((l) => {
    if (RETURN_HEADING.test(l)) returning = true;
    else if (DELIVERY_HEADING.test(l)) returning = false;
    return returning;
  });

  const isKnownSku = (sku: string | undefined) => sku !== undefined && (format.pattern?.test(sku) ?? false);
  const drafts = groupFields(tokens, nameAboveSku).filter(
    (d) =>
      (d.texts.length > 0 || d.sku) &&
      // A price is what sets a purchase apart from an address or a heading. The
      // store's own SKU does too, on a packing slip that leaves prices out.
      (d.prices.length > 0 || (isKnownSku(d.sku) && (d.texts.length > 0 || d.quantity !== undefined))),
  );

  const columns = lines.find((l) => HEADINGS.test(l) && QUANTITY_HEADING.test(l) && NAME_HEADING.test(l));
  if (columns) {
    const end = columns.search(QUANTITY_HEADING) < columns.search(NAME_HEADING) ? 'lead' : 'tail';
    for (const draft of drafts) takeColumnQuantity(draft, end);
  }

  // The first item also collects whatever came before it, so it has no say.
  const counts = drafts.slice(1).map((d) => new Set(d.texts.map((t) => t.text)).size);
  const typicalTexts = Math.max(1, counts.sort((a, b) => a - b)[Math.floor((counts.length - 1) / 2)] ?? 1);

  const items = drafts.map((d) => toItem(d, readTexts(d, typicalTexts, nameAboveSku), lines));
  return reconcile(items.filter((i) => i.name.length > 0), lines).map(
    ({ single: _single, firstLine, ...item }) =>
      isReturning[firstLine] ? { ...item, returnStarted: true } : item,
  );
}
