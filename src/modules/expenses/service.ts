import { prisma } from '../../lib/prisma.js';
import { isLibraryScrew } from '../../services/sizeCatalog/libraryScrews.js';

interface PartAgg {
  partId: string;
  name: string;
  sku: string | null;
  manufacturer: { id: string; name: string; slug: string };
  quantityPurchased: number;
  totalSpent: number;
  lastUnitCost: number | null;
  lastPurchasedAt: string | null;
  allExact: boolean;
  isScrew: boolean;
}

/** Listed after Hardware, which screws used to be under. */
const SCREWS = { id: 'screws', name: 'Screws', sort: 91 };

interface CategoryAgg {
  categoryId: string;
  categoryName: string;
  sort: number;
  parts: Map<string, PartAgg>;
}

/**
 * The day something was bought: the order date on its receipt, or when it was
 * added if there isn't one. An order date is a plain date ("2026-12-05"), so it
 * reads as the same day in every time zone.
 */
function boughtOn(entry: { createdAt: Date; receipt?: { purchasedAt: Date | null } | null }) {
  const ordered = entry.receipt?.purchasedAt;
  return ordered ? ordered.toISOString().slice(0, 10) : entry.createdAt.toISOString();
}

/**
 * The team's spending, grouped by category then by part — one row per part
 * ever purchased, categories in the app's normal display order and parts
 * within each ranked by spend. Built straight from ExpenseEntry (see
 * prisma/schema.prisma); this is a live aggregation, not a cached table, so
 * a newly-confirmed receipt or inventory adjustment shows up on the very
 * next call with no separate sync step.
 */
export async function getTeamExpenses(teamId: string) {
  const [entries, inventoryRows, manufacturers] = await Promise.all([
    prisma.expenseEntry.findMany({
      where: { teamId, OR: [{ partId: { not: null } }, { name: { not: null } }] },
      include: {
        receipt: { select: { vendor: true, purchasedAt: true } },
        part: {
          select: {
            id: true,
            name: true,
            sku: true,
            manufacturer: { select: { id: true, name: true, slug: true, vendor: true } },
            category: { select: { id: true, name: true, sort: true } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.inventoryItem.findMany({ where: { teamId }, select: { partId: true, quantity: true } }),
    prisma.manufacturer.findMany({ where: { vendor: { not: null } } }),
  ]);

  /** The row a purchase belongs to. Screws are told apart by name. */
  const itemOf = (entry: (typeof entries)[number]) => {
    const { part, receipt } = entry;
    if (part) {
      const isScrew = isLibraryScrew(part);
      return { ...part, category: isScrew ? SCREWS : part.category, isScrew };
    }
    // Excluded, not fabricated: a deleted part's spend history still exists as a
    // row (see the schema comment on ExpenseEntry.part), but with no name or
    // category to file it under, it can't appear in this grouped view.
    if (entry.name === null) return null;
    const manufacturer = manufacturers.find((m) => m.vendor === receipt?.vendor);
    return {
      id: `screw:${entry.name.toLowerCase()}`,
      name: entry.name,
      sku: null,
      manufacturer: manufacturer ?? { id: 'other', name: 'Other', slug: 'other' },
      category: SCREWS,
      isScrew: true,
    };
  };

  const ownedByPartId = new Map(inventoryRows.map((r) => [r.partId, r.quantity]));
  const categories = new Map<string, CategoryAgg>();

  // Oldest purchase first. Receipts can be added in any order, long after the
  // order itself.
  const byDay = entries
    .map((entry) => ({ entry, day: boughtOn(entry) }))
    .sort((a, b) => Date.parse(a.day) - Date.parse(b.day));

  for (const { entry, day } of byDay) {
    const item = itemOf(entry);
    if (!item) continue;
    const { category } = item;

    if (!categories.has(category.id)) {
      categories.set(category.id, {
        categoryId: category.id,
        categoryName: category.name,
        sort: category.sort,
        parts: new Map(),
      });
    }
    const categoryBucket = categories.get(category.id)!;

    if (!categoryBucket.parts.has(item.id)) {
      categoryBucket.parts.set(item.id, {
        partId: item.id,
        name: item.name,
        sku: item.sku,
        manufacturer: item.manufacturer,
        quantityPurchased: 0,
        totalSpent: 0,
        lastUnitCost: null,
        lastPurchasedAt: null,
        allExact: true,
        isScrew: item.isScrew,
      });
    }
    const partAgg = categoryBucket.parts.get(item.id)!;

    partAgg.quantityPurchased += entry.quantity;
    partAgg.totalSpent += Number(entry.totalCost);
    // Entries are iterated oldest-first, so the last write per part is the
    // most recent purchase — exactly what "last unit cost" should reflect.
    partAgg.lastUnitCost = Number(entry.unitCost);
    partAgg.lastPurchasedAt = day;
    if (entry.source !== 'RECEIPT') partAgg.allExact = false;
  }

  const categoryList = [...categories.values()]
    .sort((a, b) => a.sort - b.sort)
    .map((cat) => {
      const parts = [...cat.parts.values()]
        .map((p) => ({
          partId: p.partId,
          name: p.name,
          sku: p.sku,
          manufacturer: p.manufacturer,
          quantityPurchased: p.quantityPurchased,
          currentQuantityOwned: ownedByPartId.get(p.partId) ?? (p.isScrew ? null : 0),
          totalSpent: p.totalSpent,
          averageUnitCost: p.quantityPurchased > 0 ? p.totalSpent / p.quantityPurchased : 0,
          lastUnitCost: p.lastUnitCost,
          allExact: p.allExact,
          lastPurchasedAt: p.lastPurchasedAt,
        }))
        .sort((a, b) => b.totalSpent - a.totalSpent);
      return {
        categoryId: cat.categoryId,
        categoryName: cat.categoryName,
        totalSpent: parts.reduce((sum, p) => sum + p.totalSpent, 0),
        parts,
      };
    });

  const grandTotal = categoryList.reduce((sum, c) => sum + c.totalSpent, 0);

  return { generatedAt: new Date().toISOString(), grandTotal, categories: categoryList };
}
