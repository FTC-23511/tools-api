import { describe, expect, it, vi } from 'vitest';

const findManyExpenseEntryMock = vi.fn();
const findManyInventoryItemMock = vi.fn();

vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    expenseEntry: { findMany: (...args: unknown[]) => findManyExpenseEntryMock(...args) },
    inventoryItem: { findMany: (...args: unknown[]) => findManyInventoryItemMock(...args) },
    manufacturer: { findMany: async () => [{ ...GOBILDA, vendor: 'GOBILDA' }] },
  },
}));

const { getTeamExpenses } = await import('../src/modules/expenses/service.js');

const MOTORS = { id: 'cat_motors', name: 'Motors', sort: 10 };
const HARDWARE = { id: 'cat_hardware', name: 'Hardware', sort: 90 };
const GOBILDA = { id: 'mfr_gobilda', name: 'goBILDA', slug: 'gobilda' };

function entry(overrides: Record<string, unknown>) {
  return {
    id: 'e_' + Math.random(),
    quantity: 1,
    unitCost: 10,
    totalCost: 10,
    source: 'RECEIPT',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    part: {
      id: 'part_1',
      name: 'Yellow Jacket Motor',
      sku: '5203-2402-0019',
      manufacturer: GOBILDA,
      category: MOTORS,
    },
    ...overrides,
  };
}

describe('getTeamExpenses', () => {
  it('returns an empty breakdown with no entries', async () => {
    findManyExpenseEntryMock.mockResolvedValueOnce([]);
    findManyInventoryItemMock.mockResolvedValueOnce([]);
    const result = await getTeamExpenses('team_1');
    expect(result).toEqual({ generatedAt: expect.any(String), grandTotal: 0, categories: [] });
  });

  it('sums quantity and cost across multiple purchases of the same part', async () => {
    findManyExpenseEntryMock.mockResolvedValueOnce([
      entry({ quantity: 2, unitCost: 10, totalCost: 20, createdAt: new Date('2026-01-01') }),
      entry({ quantity: 3, unitCost: 12, totalCost: 36, createdAt: new Date('2026-02-01') }),
    ]);
    findManyInventoryItemMock.mockResolvedValueOnce([{ partId: 'part_1', quantity: 4 }]);

    const result = await getTeamExpenses('team_1');
    expect(result.grandTotal).toBe(56);
    expect(result.categories).toHaveLength(1);
    const part = result.categories[0].parts[0];
    expect(part.quantityPurchased).toBe(5);
    expect(part.totalSpent).toBe(56);
    expect(part.averageUnitCost).toBeCloseTo(56 / 5);
    // Entries are processed oldest-first, so "last" reflects the Feb purchase.
    expect(part.lastUnitCost).toBe(12);
    expect(part.lastPurchasedAt).toBe(new Date('2026-02-01').toISOString());
    expect(part.currentQuantityOwned).toBe(4);
    expect(part.allExact).toBe(true);
  });

  it('goes by the order date on the receipt, whatever order receipts were added in', async () => {
    const receipt = (day: string | null) => ({ vendor: 'GOBILDA', purchasedAt: day && new Date(day) });
    findManyExpenseEntryMock.mockResolvedValueOnce([
      entry({ unitCost: 12, createdAt: new Date('2026-12-28'), receipt: receipt('2026-10-09') }),
      entry({ unitCost: 10, createdAt: new Date('2026-12-29'), receipt: receipt('2026-02-10') }),
    ]);
    findManyInventoryItemMock.mockResolvedValueOnce([]);
    const [part] = (await getTeamExpenses('team_1')).categories[0].parts;
    expect(part.lastPurchasedAt).toBe('2026-10-09');
    expect(part.lastUnitCost).toBe(12);

    // No date on the receipt: the day it was added is the best we have.
    findManyExpenseEntryMock.mockResolvedValueOnce([
      entry({ createdAt: new Date('2026-12-28T20:00:00Z'), receipt: receipt(null) }),
    ]);
    findManyInventoryItemMock.mockResolvedValueOnce([]);
    const [undated] = (await getTeamExpenses('team_1')).categories[0].parts;
    expect(undated.lastPurchasedAt).toBe('2026-12-28T20:00:00.000Z');
  });

  it('flags a part as not-all-exact once any entry is estimated or manual', async () => {
    findManyExpenseEntryMock.mockResolvedValueOnce([
      entry({ source: 'RECEIPT' }),
      entry({ source: 'ESTIMATED' }),
    ]);
    findManyInventoryItemMock.mockResolvedValueOnce([]);

    const result = await getTeamExpenses('team_1');
    expect(result.categories[0].parts[0].allExact).toBe(false);
  });

  it('groups separate parts under separate categories, ranked by spend within each', async () => {
    findManyExpenseEntryMock.mockResolvedValueOnce([
      entry({ totalCost: 5, part: { id: 'part_cheap', name: 'Cheap Motor', sku: null, manufacturer: GOBILDA, category: MOTORS } }),
      entry({ totalCost: 50, part: { id: 'part_expensive', name: 'Expensive Motor', sku: null, manufacturer: GOBILDA, category: MOTORS } }),
      entry({ totalCost: 7, part: { id: 'part_screw', name: 'Screw Pack', sku: null, manufacturer: GOBILDA, category: HARDWARE } }),
    ]);
    findManyInventoryItemMock.mockResolvedValueOnce([]);

    const result = await getTeamExpenses('team_1');
    // Category order follows Category.sort (Motors=10 before Hardware=90),
    // not spend — matches the rest of the app's category ordering.
    expect(result.categories.map((c) => c.categoryName)).toEqual(['Motors', 'Hardware']);
    expect(result.categories[0].totalSpent).toBe(55);
    // Within a category, highest spender first.
    expect(result.categories[0].parts.map((p) => p.name)).toEqual(['Expensive Motor', 'Cheap Motor']);
    expect(result.grandTotal).toBe(62);
  });

  it('puts screws together under Screws, whether or not they are in the library', async () => {
    const name = 'Socket Head Screw (M3 x 0.5mm, 6mm Length) - 6 Pack';
    const inLibrary = { id: 'part_2', name, sku: '2800-0003-0006', manufacturer: { ...GOBILDA, vendor: 'GOBILDA' }, category: HARDWARE };
    const receipt = { vendor: 'GOBILDA' };
    const m4 = 'Socket Head Screw (M4 x 0.7mm, 10mm Length) - 25 Pack';
    findManyExpenseEntryMock.mockResolvedValueOnce([
      entry({ part: inLibrary, totalCost: 2 }),
      entry({ part: null, name: m4, receipt, quantity: 3, unitCost: 2.99, totalCost: 8.97 }),
      entry({ part: null, name: m4, receipt, quantity: 1, unitCost: 2.99, totalCost: 2.99 }),
      entry({ totalCost: 40 }),
    ]);
    findManyInventoryItemMock.mockResolvedValueOnce([]);

    const { categories, grandTotal } = await getTeamExpenses('team_1');
    expect(grandTotal).toBeCloseTo(53.96);
    expect(categories.map((c) => c.categoryName)).toEqual(['Motors', 'Screws']);
    expect(categories[1].parts).toMatchObject([
      { name: m4, manufacturer: { name: 'goBILDA' }, quantityPurchased: 4, currentQuantityOwned: null },
      { name, quantityPurchased: 1, currentQuantityOwned: null },
    ]);
  });

  it('excludes entries whose part has since been deleted (partId set null)', async () => {
    findManyExpenseEntryMock.mockResolvedValueOnce([{ ...entry({}), part: null, name: null }]);
    findManyInventoryItemMock.mockResolvedValueOnce([]);

    const result = await getTeamExpenses('team_1');
    expect(result.categories).toEqual([]);
    expect(result.grandTotal).toBe(0);
  });

  it('queries only this team\'s entries that say what was bought', async () => {
    findManyExpenseEntryMock.mockResolvedValueOnce([]);
    findManyInventoryItemMock.mockResolvedValueOnce([]);
    await getTeamExpenses('team_42');
    expect(findManyExpenseEntryMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: { teamId: 'team_42', OR: [{ partId: { not: null } }, { name: { not: null } }] } }),
    );
    expect(findManyInventoryItemMock).toHaveBeenCalledWith(
      expect.objectContaining({ where: { teamId: 'team_42' } }),
    );
  });
});
