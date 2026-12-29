/**
 * Moves the goBILDA and REV screws that teams have in inventory to their Screws
 * page. Run once, after the backend that lists screws there is live:
 *
 *   npx tsx scripts/move-screws.ts            shows what would move
 *   npx tsx scripts/move-screws.ts --apply    moves it
 *
 * Inventory counts packs and the Screws page counts single screws, so six packs of
 * 6 become 36. Where the pack size isn't known the page asks for the count. Each
 * team's screws move in one transaction, so running it again finds nothing twice.
 */
import { prisma } from '../src/lib/prisma.js';
import { isLibraryScrew } from '../src/services/sizeCatalog/libraryScrews.js';
import { toMovedScrew } from '../src/services/sizeCatalog/moveScrews.js';

const apply = process.argv.includes('--apply');

const items = await prisma.inventoryItem.findMany({
  include: {
    team: { select: { number: true } },
    part: { include: { manufacturer: { select: { name: true, vendor: true } } } },
  },
  orderBy: [{ teamId: 'asc' }, { createdAt: 'asc' }],
});
const screws = items.filter((i) => isLibraryScrew(i.part));

for (const teamId of new Set(screws.map((i) => i.teamId))) {
  const own = screws.filter((i) => i.teamId === teamId);
  console.log(`\nTeam ${own[0].team.number}`);
  const entries = own.map(toMovedScrew);
  own.forEach((item, i) => {
    const { quantity } = entries[i];
    // Neither has a place on the Screws page, so they are printed for the record.
    const lost = [item.location && `kept in "${item.location}"`, item.notes && `note "${item.notes}"`];
    console.log(
      `  ${item.quantity} x ${item.part.name} -> ${quantity === null ? 'count to be checked' : `${quantity} screws`}`,
      lost.filter(Boolean).join(', '),
    );
  });
  if (apply) {
    await prisma.$transaction([
      prisma.screwEntry.createMany({ data: entries.filter((e) => e.quantity !== 0) }),
      prisma.inventoryItem.deleteMany({ where: { id: { in: own.map((i) => i.id) } } }),
    ]);
  }
}

console.log(
  screws.length === 0
    ? '\nNo goBILDA or REV screws in any inventory.'
    : apply
      ? `\nMoved ${screws.length}.`
      : `\n${screws.length} would move. Run again with --apply to move them.`,
);
await prisma.$disconnect();
