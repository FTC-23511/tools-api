/**
 * Screws with their right answers worked out by hand, for checking what a receipt
 * for them puts in the screw catalog.
 *
 * The names are how each store lists its products (goBILDA, REV, and sellers on
 * Amazon and similar sites), not lines from real receipts.
 */
export interface ScrewProduct {
  name: string;
  sku?: string;
  thread: string;
  headType: string | null;
  lengthMm: number;
  /** Screws in a pack, or null when neither the name nor the SKU says. */
  pack: number | null;
}

const pad = (mm: number) => String(mm).padStart(4, '0');

const GOBILDA: ScrewProduct[] = [
  ...[6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 30, 35, 40, 45].flatMap((mm) => [
    {
      name: `2800 Series Zinc-Plated Steel Socket Head Screw (M4 x 0.7mm, ${mm}mm Length) - 25 Pack`,
      sku: `2800-0004-${pad(mm)}`,
      thread: 'M4',
      headType: 'SOCKET',
      lengthMm: mm,
      pack: 25,
    },
    {
      name: `2802 Series Zinc-Plated Steel Button Head Screw (M4 x 0.7mm, ${mm}mm Length) - 25 Pack`,
      sku: `2802-0004-${pad(mm)}`,
      thread: 'M4',
      headType: 'BUTTON',
      lengthMm: mm,
      pack: 25,
    },
  ]),
  ...[8, 10, 12, 16].flatMap((mm) => [
    {
      name: `Zinc-Plated Steel Hex Head Screw (M4 x 0.7mm, ${mm}mm Length) - 25 Pack`,
      sku: `2804-0004-${pad(mm)}`,
      thread: 'M4',
      headType: 'HEX',
      lengthMm: mm,
      pack: 25,
    },
    {
      name: `Zinc-Plated Steel Thread-Forming Socket Head Screw (M4 x ${mm}mm Length) - 25 Pack`,
      sku: `2806-0004-${pad(mm)}`,
      thread: 'M4',
      headType: 'THREAD_FORMING',
      lengthMm: mm,
      pack: 25,
    },
    // Bulk packs, once with the pack size in the name and once only in the SKU.
    {
      name: `M4 x 0.7mm Zinc-Plated Socket Head Screw (${mm}mm Length) - 250 Pack`,
      sku: `2800-0004-${pad(mm)}-250PK`,
      thread: 'M4',
      headType: 'SOCKET',
      lengthMm: mm,
      pack: 250,
    },
  ]),
  ...[6, 8, 10, 12].map((mm) => ({
    name: `Zinc-Plated Steel Socket Head Screw (M3 x 0.5mm, ${mm}mm Length) - 6 Pack`,
    sku: `2800-0003-${pad(mm)}`,
    thread: 'M3',
    headType: 'SOCKET',
    lengthMm: mm,
    pack: 6,
  })),
];

const REV_HEX_CAP: Array<[mm: number, sku: string, pack: number]> = [
  [6, 'REV-41-1713-PK100', 100],
  [8, 'REV-41-1359-PK100', 100],
  [10, 'REV-41-1123-PK100', 100],
  [16, 'REV-41-1360-PK100', 100],
  [20, 'REV-41-1124-PK100', 100],
  [25, 'REV-41-1715-PK100', 100],
  [35, 'REV-41-1125-PK50', 50],
];

const REV: ScrewProduct[] = [
  ...REV_HEX_CAP.flatMap(([mm, sku, pack]) =>
    // The store's page says "- 100 Pack"; the SKU says it either way.
    [` - ${pack} Pack`, ''].map((suffix) => ({
      name: `M3 x ${mm}mm Hex Cap Screws${suffix}`,
      sku,
      thread: 'M3',
      headType: 'HEX',
      lengthMm: mm,
      pack,
    })),
  ),
  { name: 'M3 X 8MM T-Slot Screw - 25 Pack', sku: 'REV-41-1907-PK25', thread: 'M3', headType: null, lengthMm: 8, pack: 25 },
  { name: 'M3 x 10mm Nylon Patch Set Screw - 10 Pack', sku: 'REV-41-1712-PK10', thread: 'M3', headType: 'SET', lengthMm: 10, pack: 10 },
];

const screw = (
  name: string,
  thread: string,
  headType: string | null,
  lengthMm: number,
  pack: number | null,
): ScrewProduct => ({ name, thread, headType, lengthMm, pack });

const MARKETPLACE: ScrewProduct[] = [
  screw('Uxcell Phillips Pan Head Screws, 40 Pack M3-0.5 x 20mm 304 Stainless Steel 18-8 Full Thread Pan Head Machine', 'M3', 'PAN', 20, 40),
  screw('Uxcell M3x0.5x4mm 100Pack Metal Flat Round Head Screws Phillips Drive Machine Bolt', 'M3', null, 4, 100),
  screw('Unique Bargains 100Pcs Black M3 x 8mm Alloy Steel Hex Socket Button Head Machine Screws Bolts', 'M3', 'BUTTON', 8, 100),
  screw('M3-0.50 Socket Head Cap Screw, Black Oxide Alloy Steel, 8 mm Length, 100 PK', 'M3', 'SOCKET', 8, 100),
  screw('M3 x 0.5 x 8mm Button Socket Cap Screw - Steel - Black Oxide - DIN 125B - Class 10.9 - Pkg of 100', 'M3', 'BUTTON', 8, 100),
  screw('uxcell M3x10mm 304 Stainless Steel Hex Socket Head Cap Screws Bolts 50pcs', 'M3', 'SOCKET', 10, 50),
  screw('M4 x 12mm Button Head Socket Cap Bolts Screws, 304 Stainless Steel 18-8, Allen Hex Drive, Black Oxide, Fully Machine Thread, Pack of 60', 'M4', 'BUTTON', 12, 60),
  screw('100PCS M2.5 x 6mm Flat Head Countersunk Screws, 10.9 Grade Alloy Steel', 'M2.5', 'FLAT', 6, 100),
  screw('#6-32 x 1/2" Button Head Socket Cap Screws (50 Pack)', '6-32', 'BUTTON', 12.7, 50),
  screw('1/4-20 x 3/4" Hex Head Cap Bolts, Zinc Plated, 25 pcs', '1/4-20', 'HEX', 19.05, 25),
  // Nothing says how many are in these, so a person has to be asked.
  screw('M3 x 16mm Button Head Socket Cap Screws', 'M3', 'BUTTON', 16, null),
  screw('M5-0.8 x 20mm Socket Head Cap Screws, Black Oxide Finish', 'M5', 'SOCKET', 20, null),
];

export const SCREWS = { GOBILDA, REV, OTHER: MARKETPLACE };

/** Things sold alongside screws, or named after them, that aren't screws. */
export const NOT_SCREWS = [
  '2920 Series Steel Set-Screw Collar (8mm Bore) - 2 Pack',
  '1314 Series Steel Set-Screw Hub (6mm Bore)',
  '3501 Series Lead Screw (8mm Lead, 4 Start, 300mm Length)',
  '2315 Series, Steel Miter Gear (MOD 1.25, Set-Screw, 6mm D-Bore, 30 Tooth)',
  '6A BEC / Voltage Regulator (5-30V Input, 3.3V, 5V, 6V, 8.4V, 12V Output, Screw Terminals)',
  '2812 Series Zinc-Plated Steel Nylock Nut (M4 x 0.7mm, 7mm Hex) - 25 Pack',
  '1501 Series M4 x 0.7mm Standoff (6mm OD, 25mm Length) - 4 Pack',
  'M4 Socket Head Screw Assortment Pack (600 Pcs)',
  'M3 Nylock Nuts - 100 Pack',
  '#2 x 4" Length Phillips Head Screwdriver',
  'M3 x 8mm Screws and Nuts Assortment Kit 480pcs',
  '2.5mm Ball-End Hex Screwdriver for M3 Screws',
];
