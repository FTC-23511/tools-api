/**
 * Renders the same order in every layout a receipt is known to arrive in.
 *
 * These are for measuring at scale: thousands of real product names pushed
 * through each layout, with the right answer known in advance. The layouts are
 * reconstructions, not receipts. Where each one comes from:
 *
 *  - goBILDA email and PDF invoice: the two redacted real orders in
 *    tests/fixtures/receipts. goBILDA, ServoCity and REV all run on BigCommerce,
 *    whose email and invoice templates these are.
 *  - Shopify email: the "Title × 2" line, variant line and single line price in
 *    Shopify's default order confirmation template.
 *  - Amazon order page and invoice: the public sample pages of the open source
 *    `amazon-orders` library, and Amazon's older printable invoice ("2 of: ...").
 *  - Column tables: Shopify's Order Printer invoice, and generic store emails.
 */

export interface LayoutItem {
  name: string;
  sku?: string;
  quantity: number;
  unitPrice: number;
}

export interface Layout {
  id: string;
  kind: 'text' | 'html' | 'pdf';
  /** Whether the layout prints SKUs. */
  sku: boolean;
  /** Which price a line shows: some stores print only one of the two. */
  prices: 'both' | 'line' | 'unit';
  render: (items: LayoutItem[]) => string;
}

const usd = (n: number) => `$${n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
const line = (item: LayoutItem) => Math.round(item.unitPrice * item.quantity * 100) / 100;
export const orderSubtotal = (items: LayoutItem[]) => items.reduce((sum, i) => sum + line(i), 0);
/** Every layout charges the same shipping and tax on top. */
export const orderTotal = (items: LayoutItem[]) => orderSubtotal(items) + 11.99 + 4.87;

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const stackedTotals = (items: LayoutItem[]) => [
  'Subtotal:',
  usd(orderSubtotal(items)),
  'Shipping:',
  '$11.99',
  'Tax:',
  '$4.87',
  'Grand total:',
  usd(orderTotal(items)),
];
const inlineTotals = (items: LayoutItem[]) => [
  `Subtotal: ${usd(orderSubtotal(items))}`,
  'Shipping: $11.99',
  'Tax: $4.87',
  `Order Total: ${usd(orderTotal(items))}`,
];

const ADDRESS = ['Ship To', 'Team Robotics', '1 Redacted St', 'Redacted, WA 00000', 'United States'];

/** Break a cell's text the way a PDF table column does. */
function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let current = '';
  for (const word of text.split(' ')) {
    if (current && `${current} ${word}`.length > width) {
      lines.push(current);
      current = word;
    } else {
      current = current ? `${current} ${word}` : word;
    }
  }
  return [...lines, current];
}

const table = (header: string[], rows: string[][]) =>
  `<table><tr>${header.map((h) => `<th>${h}</th>`).join('')}</tr>${rows
    .map((row) => `<tr>${row.map((cell) => `<td>${cell}</td>`).join('')}</tr>`)
    .join('\n')}</table>`;

export const LAYOUTS: Layout[] = [
  {
    id: 'bigcommerce-email-text',
    kind: 'text',
    sku: true,
    prices: 'both',
    render: (items) =>
      [
        'From: Store <sales@example.com>',
        'Date: Tue, Aug 25, 2026 at 5:15 PM',
        'Subject: Your Order Confirmation (#200131241)',
        'Thanks for your order',
        'Order #200131241',
        // The name comes twice: once as the image's alt text.
        ...items.flatMap((i, n) => [
          i.name,
          i.name,
          i.sku!,
          ...(n % 2 ? ['Brand: Store'] : []),
          usd(i.unitPrice),
          `Qty: ${i.quantity}`,
          usd(line(i)),
        ]),
        ...stackedTotals(items),
        ...ADDRESS,
      ].join('\n'),
  },
  {
    id: 'bigcommerce-email-html',
    kind: 'html',
    sku: true,
    prices: 'both',
    render: (items) =>
      `<html><body><h1>Thanks for your order</h1><p>Order #200131241</p><p>Aug 25, 2026</p><table>${items
        .map(
          (i) =>
            `<tr><td><img src="x.jpg" alt="${escapeHtml(i.name)}"></td><td><p><a href="https://example.com/x">${escapeHtml(i.name)}</a></p>` +
            `<p>${i.sku}</p><p>${usd(i.unitPrice)}</p><p>Qty: ${i.quantity}</p></td><td>${usd(line(i))}</td></tr>`,
        )
        .join('\n')}</table><table>${[
        ['Subtotal:', usd(orderSubtotal(items))],
        ['Shipping:', '$11.99'],
        ['Tax:', '$4.87'],
        ['Grand total:', usd(orderTotal(items))],
      ]
        .map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`)
        .join('')}</table></body></html>`,
  },
  {
    id: 'bigcommerce-invoice-pdf',
    kind: 'pdf',
    sku: true,
    prices: 'both',
    render: (items) =>
      [
        'Bill To',
        ...ADDRESS.slice(1),
        ...ADDRESS,
        '#200131241',
        `Credit Card (${usd(orderTotal(items))})`,
        'Aug 25th 2026',
        'Order Items',
        'Qty Code/SKU Product Name Price Total',
        ...items.flatMap((i) => {
          // The SKU cell is narrow enough that only a hyphenated one wraps.
          const at = i.sku!.length > 12 ? i.sku!.lastIndexOf('-', 10) + 1 : 0;
          const sku = at > 0 ? [i.sku!.slice(0, at), i.sku!.slice(at)] : [i.sku!];
          const name = wrap(i.name, 41);
          const prices = `${usd(i.unitPrice)} ${usd(line(i))}`;
          return [`${i.quantity} ${sku[0]}`, ...sku.slice(1), ...name, prices];
        }),
        `Subtotal ${usd(orderSubtotal(items))}`,
        'Shipping $11.99',
        'Tax $4.87',
        `Grand total ${usd(orderTotal(items))}`,
      ].join('\n'),
  },
  {
    id: 'sku-first-stacked',
    kind: 'text',
    sku: true,
    prices: 'both',
    render: (items) =>
      [
        'Order Confirmation',
        'Invoice 88213',
        '02/14/2026',
        ...items.flatMap((i) => [i.sku!, i.name, `Quantity ${i.quantity}`, usd(i.unitPrice), usd(line(i))]),
        ...inlineTotals(items),
      ].join('\n'),
  },
  {
    id: 'single-line',
    kind: 'text',
    sku: true,
    prices: 'both',
    render: (items) =>
      [
        'Order #1047500   Mar 9, 2026',
        ...items.map((i) => `${i.sku} ${i.name}  Qty ${i.quantity}  ${usd(i.unitPrice)}  ${usd(line(i))}`),
        ...inlineTotals(items),
      ].join('\n'),
  },
  {
    id: 'single-line-bare-qty',
    kind: 'text',
    sku: true,
    prices: 'both',
    render: (items) =>
      [
        'Order #1047500   Mar 9, 2026',
        'SKU Item Qty Price Total',
        ...items.map((i) => `${i.sku} ${i.name} ${i.quantity} ${usd(i.unitPrice)} ${usd(line(i))}`),
        ...inlineTotals(items),
      ].join('\n'),
  },
  {
    id: 'column-table-html',
    kind: 'html',
    sku: true,
    prices: 'both',
    render: (items) =>
      `<html><body><h2>Order Confirmation</h2><p>Mar 9, 2026</p>${table(
        ['Item', 'SKU', 'Qty', 'Price', 'Total'],
        items.map((i) => [escapeHtml(i.name), i.sku!, String(i.quantity), usd(i.unitPrice), usd(line(i))]),
      )}${inlineTotals(items)
        .map((l) => `<p>${l}</p>`)
        .join('')}</body></html>`,
  },
  {
    id: 'column-table-pasted',
    kind: 'text',
    sku: true,
    prices: 'both',
    // Copying a table out of a browser separates its cells with tabs.
    render: (items) =>
      [
        'Order Confirmation',
        'Mar 9, 2026',
        'Item\tSKU\tQty\tPrice\tTotal',
        ...items.map((i) => [i.name, i.sku, i.quantity, usd(i.unitPrice), usd(line(i))].join('\t')),
        ...inlineTotals(items),
      ].join('\n'),
  },
  {
    id: 'stacked-no-sku',
    kind: 'text',
    sku: false,
    prices: 'both',
    render: (items) =>
      [
        'Acme Components',
        'Order Confirmation - Feb 3, 2026',
        ...items.flatMap((i) => [i.name, `Qty: ${i.quantity}`, usd(i.unitPrice), usd(line(i))]),
        ...inlineTotals(items),
      ].join('\n'),
  },
  {
    id: 'quantity-first-html',
    kind: 'html',
    sku: false,
    prices: 'line',
    render: (items) =>
      `<html><body><h1>Invoice</h1><p>Mar 9, 2026</p>${table(
        ['Quantity', 'Item', 'Price'],
        items.map((i) => [String(i.quantity), escapeHtml(i.name), usd(line(i))]),
      )}${inlineTotals(items)
        .map((l) => `<p>${l}</p>`)
        .join('')}</body></html>`,
  },
  {
    id: 'shopify-email-text',
    kind: 'text',
    sku: false,
    prices: 'line',
    render: (items) =>
      [
        'Acme Robotics',
        'Order #1234',
        'Thank you for your purchase!',
        "We're getting your order ready to be shipped. We will notify you when it has been sent.",
        'View your order',
        'or Visit our store',
        'Order summary',
        ...items.flatMap((i) => [`${i.name} × ${i.quantity}`, usd(line(i))]),
        'Subtotal',
        usd(orderSubtotal(items)),
        'Shipping',
        '$11.99',
        'Taxes',
        '$4.87',
        'Total',
        `${usd(orderTotal(items))} USD`,
        'Customer information',
        'Shipping address',
        ...ADDRESS.slice(1),
      ].join('\n'),
  },
  {
    id: 'shopify-email-html',
    kind: 'html',
    sku: false,
    prices: 'line',
    render: (items) =>
      `<html><body><table><tr><td>Acme Robotics</td><td>Order #1234</td></tr></table><h2>Thank you for your purchase!</h2>` +
      `<p>We're getting your order ready to be shipped.</p><h3>Order summary</h3><table>${items
        .map(
          (i) =>
            `<tr><td><table><tr><td><img src="x.png"></td><td><span>${escapeHtml(i.name)}&nbsp;&times;&nbsp;${i.quantity}</span><br/></td>` +
            `<td><p>${usd(line(i))}</p></td></tr></table></td></tr>`,
        )
        .join('')}</table><table>${[
        ['Subtotal', usd(orderSubtotal(items))],
        ['Shipping', '$11.99'],
        ['Taxes', '$4.87'],
        ['Total', `${usd(orderTotal(items))} USD`],
      ]
        .map(([k, v]) => `<tr><td><p><span>${k}</span></p></td><td><strong>${v}</strong></td></tr>`)
        .join('')}</table></body></html>`,
  },
  {
    id: 'amazon-order-page',
    kind: 'text',
    sku: false,
    prices: 'unit',
    render: (items) =>
      [
        'Order Details',
        'Order placed December 1, 2026',
        'Order # 112-0000000-0000000',
        ...ADDRESS,
        'Payment method',
        'Visa ending in 0000',
        'Order Summary',
        'Item(s) Subtotal:',
        usd(orderSubtotal(items)),
        'Shipping & Handling:',
        '$11.99',
        'Total before tax:',
        usd(orderSubtotal(items) + 11.99),
        'Estimated tax to be collected:',
        '$4.87',
        'Grand Total:',
        usd(orderTotal(items)),
        'Delivered December 4',
        'Your package was left near the front door or porch.',
        ...items.flatMap((i, n) => [
          // The count is a badge on the photo, and only appears above one.
          ...(i.quantity > 1 ? [String(i.quantity)] : []),
          i.name,
          `Sold by: ${n % 2 ? 'uxcell' : 'Amazon.com Services, Inc'}`,
          ...(n % 3 ? [] : ['Supplied by: Other']),
          'Return or replace items: Eligible through January 31, 2027',
          // The price is on the page twice, once for screen readers.
          n % 2 ? usd(i.unitPrice) : `${usd(i.unitPrice)}${usd(i.unitPrice)}`,
          'Buy it again',
          'View your item',
        ]),
        'Get product support Track package Return or replace items Share gift receipt Write a product review',
        'Back to top',
      ].join('\n'),
  },
  {
    id: 'amazon-invoice',
    kind: 'text',
    sku: false,
    prices: 'unit',
    render: (items) =>
      [
        'Final Details for Order #112-0000000-0000000',
        'Order Placed: December 1, 2026',
        `Order Total: ${usd(orderTotal(items))}`,
        'Shipped on December 2, 2026',
        'Items Ordered Price',
        ...items.flatMap((i, n) => [
          `${i.quantity} of: ${i.name}`,
          `Sold by: ${n % 2 ? 'uxcell' : 'Amazon.com Services, Inc'} (seller profile)`,
          'Condition: New',
          usd(i.unitPrice),
        ]),
        'Shipping Address:',
        ...ADDRESS.slice(1),
        'Shipping Speed:',
        'Two-Day Shipping',
        `Item(s) Subtotal: ${usd(orderSubtotal(items))}`,
        'Shipping & Handling: $11.99',
        `Total before tax: ${usd(orderSubtotal(items) + 11.99)}`,
        'Sales Tax: $4.87',
        `Total for This Shipment: ${usd(orderTotal(items))}`,
        'Payment information',
        'Payment Method:',
        'Visa | Last digits: 0000',
        `Grand Total: ${usd(orderTotal(items))}`,
      ].join('\n'),
  },
];
