import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { notFound } from '../../lib/errors.js';
import {
  createScrewBody,
  screwCatalogSchema,
  screwEntrySchema,
  updateScrewBody,
} from './schemas.js';
import { buildScrewCatalog, serializeScrewEntry } from './service.js';

const routes = async (app: FastifyInstance) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/',
    {
      preHandler: [app.requireAuth, app.requireTeam],
      schema: {
        tags: ['screws'],
        summary: "Your team's screws, grouped by thread and head type and listed by length",
        description:
          'Filled in automatically as receipts are uploaded. `needsReview` lists entries whose quantity, thread or length the receipt left in doubt; those are not counted until fixed with PATCH /screws/:id.',
        security: [{ bearerAuth: [] }],
        response: { 200: screwCatalogSchema },
      },
    },
    async (req) =>
      buildScrewCatalog(
        await prisma.screwEntry.findMany({
          where: { teamId: req.auth!.teamId! },
          orderBy: { createdAt: 'desc' },
        }),
      ),
  );

  r.post(
    '/',
    {
      preHandler: app.requireTeamAdmin,
      schema: {
        tags: ['screws'],
        summary: 'Add screws by hand, for ones bought without a receipt',
        security: [{ bearerAuth: [] }],
        body: createScrewBody,
        response: { 201: screwEntrySchema },
      },
    },
    async (req, reply) => {
      const { name, ...body } = req.body;
      const row = await prisma.screwEntry.create({
        data: {
          ...body,
          name: name ?? `${body.thread} screw, ${body.lengthMm}mm`,
          orderQuantity: body.quantity,
          confirmedByUser: true,
          teamId: req.auth!.teamId!,
        },
      });
      return reply.status(201).send(serializeScrewEntry(row));
    },
  );

  r.patch(
    '/:id',
    {
      preHandler: app.requireTeamAdmin,
      schema: {
        tags: ['screws'],
        summary: 'Verify how many screws were bought, or correct a size, brand or link',
        description:
          '`quantity` is individual screws, not packs. Sending it settles any doubt about the count. After this, editing the receipt line no longer changes the entry.',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string() }),
        body: updateScrewBody,
        response: { 200: screwEntrySchema },
      },
    },
    async (req) => {
      const existing = await prisma.screwEntry.findFirst({
        where: { id: req.params.id, teamId: req.auth!.teamId! },
        select: { id: true, thread: true },
      });
      if (!existing) throw notFound('Screw not found');
      const { thread } = req.body;
      const row = await prisma.screwEntry.update({
        where: { id: existing.id },
        data: {
          // The old pitch belonged to the old thread, unless a new one is sent too.
          ...(thread !== undefined && thread !== existing.thread ? { threadPitchMm: null } : {}),
          ...req.body,
          confirmedByUser: true,
          ...(req.body.quantity !== undefined ? { quantityDoubts: [] } : {}),
        },
      });
      return serializeScrewEntry(row);
    },
  );

  r.delete(
    '/:id',
    {
      preHandler: app.requireTeamAdmin,
      schema: {
        tags: ['screws'],
        summary: 'Remove one screw purchase from the catalog',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string() }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { count } = await prisma.screwEntry.deleteMany({
        where: { id: req.params.id, teamId: req.auth!.teamId! },
      });
      if (count === 0) throw notFound('Screw not found');
      return reply.status(204).send(null);
    },
  );
};

export default routes;
