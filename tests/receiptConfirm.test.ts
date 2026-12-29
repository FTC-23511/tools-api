import { Prisma } from '@prisma/client';
import Fastify, { type FastifyInstance } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const dec = (n: number | null) => (n === null ? null : new Prisma.Decimal(n));

function makeLine(over: Partial<{ id: string; quantity: number; unitPrice: number | null; lineTotal: number | null }>) {
  const { id = 'l1', quantity = 2, unitPrice = 5, lineTotal = 10 } = over;
  return {
    id,
    rawText: null,
    parsedName: 'Nylon Spacer',
    parsedSku: null,
    quantity,
    unitPrice: dec(unitPrice),
    lineTotal: dec(lineTotal),
    matchConfidence: 1,
    applied: false,
    matchedPartId: 'p1' as string | null,
    matchedPart: {
      id: 'p1',
      name: 'Nylon Spacer',
      sku: null as string | null,
      lastKnownPrice: dec(4),
      manufacturer: { name: 'goBILDA', vendor: 'GOBILDA' },
    } as { id: string; name: string } | null,
    beltEntry: null,
    screwEntry: null as object | null,
    receiptId: 'r1',
  };
}

/** Just enough of a database to confirm a receipt against. */
let db: {
  lines: ReturnType<typeof makeLine>[];
  inventory: number;
  expenses: Array<{ quantity: number; unitCost: unknown; totalCost: unknown; source: string; partId: string | null; name: string | null }>;
  lastKnownPrice: number | null;
};

const receipt = () => ({
  id: 'r1',
  vendor: 'GOBILDA',
  status: 'PARSED',
  method: 'PASTED_TEXT',
  filePath: null,
  orderTotal: null,
  purchasedAt: null,
  createdAt: new Date('2026-12-01'),
  // Copies, as a query returns: a second request keeps what it read.
  lineItems: db.lines.map((l) => ({ ...l })),
});

const tx = {
  receiptLineItem: {
    updateMany: async ({ where }: { where: { id: string; applied: boolean } }) => {
      const line = db.lines.find((l) => l.id === where.id && l.applied === where.applied);
      if (line) line.applied = true;
      return { count: line ? 1 : 0 };
    },
    update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) =>
      Object.assign(db.lines.find((l) => l.id === where.id)!, data),
    findUniqueOrThrow: async ({ where }: { where: { id: string } }) => ({
      ...db.lines.find((l) => l.id === where.id)!,
      receipt: receipt(),
    }),
  },
  inventoryItem: {
    upsert: async ({ create }: { create: { quantity: number } }) => {
      db.inventory += create.quantity;
    },
  },
  expenseEntry: { create: async ({ data }: { data: (typeof db.expenses)[number] }) => db.expenses.push(data) },
  part: {
    findMany: async () => [],
    update: async ({ data }: { data: { lastKnownPrice: number } }) => {
      db.lastKnownPrice = data.lastKnownPrice;
    },
  },
  receipt: { update: async () => undefined },
};

/** Requests to hold back until this many have read the receipt. */
let simultaneous = 1;
let waiting: Array<() => void> = [];
async function readTogether() {
  const seen = receipt();
  await new Promise<void>((resolve) => {
    waiting.push(resolve);
    if (waiting.length >= simultaneous) waiting.splice(0).forEach((go) => go());
  });
  return seen;
}

vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    receipt: { findFirst: readTogether, findUniqueOrThrow: async () => receipt() },
    receiptLineItem: { findFirst: async () => ({ ...db.lines[0] }) },
    $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx),
  },
}));

const { default: routes } = await import('../src/modules/receipts/routes.js');

let app: FastifyInstance;
beforeEach(async () => {
  db = { lines: [makeLine({})], inventory: 0, expenses: [], lastKnownPrice: null };
  simultaneous = 1;
  waiting = [];
  app = Fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  const signIn = async (req: { auth?: unknown }) => {
    req.auth = { sub: 'u1', teamId: 't1', role: 'TEAM_ADMIN' };
  };
  for (const guard of ['requireAuth', 'requireTeam', 'requireTeamAdmin']) app.decorate(guard, signIn);
  await app.register(routes, { prefix: '/receipts' });
});
afterEach(() => app.close());

const confirm = async () => (await app.inject({ method: 'POST', url: '/receipts/r1/confirm', payload: {} })).json();

describe('confirming a receipt', () => {
  it('applies each line once, even when the button is clicked twice', async () => {
    // The second click reads the receipt before the first has written anything.
    simultaneous = 2;
    const [first, second] = await Promise.all([confirm(), confirm()]);
    expect(first.appliedCount + second.appliedCount).toBe(1);
    expect([...first.skipped, ...second.skipped]).toEqual([{ lineItemId: 'l1', reason: 'already applied' }]);

    simultaneous = 1;
    expect((await confirm()).appliedCount).toBe(0);
    expect(db.inventory).toBe(2);
    expect(db.expenses).toHaveLength(1);
  });

  it('records what the line really came to', async () => {
    // Three at $5.00 with $1.50 off.
    db.lines = [makeLine({ quantity: 3, lineTotal: 13.5 })];
    await confirm();
    expect(db.expenses.map((e) => [e.quantity, Number(e.unitCost), Number(e.totalCost), e.source])).toEqual([
      [3, 5, 13.5, 'RECEIPT'],
    ]);
    expect(db.lastKnownPrice).toBe(5);
  });

  it('falls back to the known price of the part when the receipt has none', async () => {
    db.lines = [makeLine({ quantity: 3, unitPrice: null, lineTotal: null })];
    await confirm();
    expect(db.expenses.map((e) => [Number(e.totalCost), e.source])).toEqual([[12, 'ESTIMATED']]);
  });

  it('does not make a part cost nothing because one was free', async () => {
    db.lines = [makeLine({ quantity: 1, unitPrice: 0, lineTotal: 0 })];
    await confirm();
    expect(db.expenses.map((e) => Number(e.totalCost))).toEqual([0]);
    expect(db.lastKnownPrice).toBeNull();
  });
});

describe('screws', () => {
  const screwEntry = {
    id: 's1', thread: 'M4', headType: 'SOCKET', lengthMm: dec(10), quantity: 50, orderQuantity: 2, packSize: 25, quantityDoubts: [],
  };
  const name = 'Socket Head Screw (M4 x 0.7mm, 10mm Length) - 25 Pack';

  it('are only on the Screws page, and still count as spending', async () => {
    db.lines = [{ ...makeLine({}), parsedName: name, matchedPartId: null, matchedPart: null, screwEntry }];
    const res = await confirm();
    expect(res).toMatchObject({ appliedCount: 0, screwCount: 1, skipped: [] });
    expect(res.receipt.lineItems[0]).toMatchObject({ applied: true, destination: 'SCREWS' });
    expect(db.inventory).toBe(0);
    expect(db.expenses).toMatchObject([{ partId: null, name, quantity: 2 }]);
  });

  it("are not added to inventory for matching one of goBILDA's in the library either", async () => {
    const line = makeLine({});
    db.lines = [{ ...line, parsedName: name, matchedPart: { ...line.matchedPart!, name }, screwEntry }];
    expect(await confirm()).toMatchObject({ appliedCount: 0, screwCount: 1 });
    expect(db.inventory).toBe(0);
    expect(db.expenses).toMatchObject([{ partId: null, name }]);
  });

  it('go to inventory when someone picks a part of the team for them', async () => {
    db.lines = [{ ...makeLine({}), parsedName: name, screwEntry }];
    expect(await confirm()).toMatchObject({ appliedCount: 1, screwCount: 0 });
    expect(db.inventory).toBe(2);
    expect(db.expenses).toMatchObject([{ partId: 'p1', name: null }]);
  });
});

describe('correcting a quantity', () => {
  it('carries through to the line total, inventory and expenses', async () => {
    const res = await app.inject({ method: 'PATCH', url: '/receipts/r1/lines/l1', payload: { quantity: 4 } });
    expect(res.json()).toMatchObject({ quantity: 4, unitPrice: 5, lineTotal: 20 });

    await confirm();
    expect(db.inventory).toBe(4);
    expect(db.expenses.map((e) => Number(e.totalCost))).toEqual([20]);
  });
});
