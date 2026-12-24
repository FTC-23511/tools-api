import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { notFound } from '../../lib/errors.js';
import { beltCatalogSchema, beltEntrySchema, createBeltBody, updateBeltBody } from './schemas.js';
import { buildBeltCatalog, serializeBeltEntry } from './service.js';

const routes = async (app: FastifyInstance) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.get(
    '/',
    {
      preHandler: [app.requireAuth, app.requireTeam],
      schema: {
        tags: ['belts'],
        summary: "Your team's belts, grouped by pitch and listed by length",
        description:
          'Filled in automatically as receipts are uploaded. `needsReview` lists entries whose quantity, pitch or length the receipt left in doubt; those are not counted until fixed with PATCH /belts/:id.',
        security: [{ bearerAuth: [] }],
        response: { 200: beltCatalogSchema },
      },
    },
    async (req) =>
      buildBeltCatalog(
        await prisma.beltEntry.findMany({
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
        tags: ['belts'],
        summary: 'Add belts by hand, for ones bought without a receipt',
        security: [{ bearerAuth: [] }],
        body: createBeltBody,
        response: { 201: beltEntrySchema },
      },
    },
    async (req, reply) => {
      const { name, ...body } = req.body;
      const row = await prisma.beltEntry.create({
        data: {
          ...body,
          name: name ?? `${body.pitchMm}mm pitch belt, ${body.lengthMm}mm`,
          orderQuantity: body.quantity,
          confirmedByUser: true,
          teamId: req.auth!.teamId!,
        },
      });
      return reply.status(201).send(serializeBeltEntry(row));
    },
  );

  r.patch(
    '/:id',
    {
      preHandler: app.requireTeamAdmin,
      schema: {
        tags: ['belts'],
        summary: 'Verify how many belts were bought, or correct a size, brand or link',
        description:
          '`quantity` is individual belts, not packs. Sending it settles any doubt about the count. After this, editing the receipt line no longer changes the entry.',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string() }),
        body: updateBeltBody,
        response: { 200: beltEntrySchema },
      },
    },
    async (req) => {
      const existing = await prisma.beltEntry.findFirst({
        where: { id: req.params.id, teamId: req.auth!.teamId! },
        select: { id: true },
      });
      if (!existing) throw notFound('Belt not found');
      const row = await prisma.beltEntry.update({
        where: { id: existing.id },
        data: {
          ...req.body,
          confirmedByUser: true,
          ...(req.body.quantity !== undefined ? { quantityDoubts: [] } : {}),
        },
      });
      return serializeBeltEntry(row);
    },
  );

  r.delete(
    '/:id',
    {
      preHandler: app.requireTeamAdmin,
      schema: {
        tags: ['belts'],
        summary: 'Remove one belt purchase from the catalog',
        security: [{ bearerAuth: [] }],
        params: z.object({ id: z.string() }),
        response: { 204: z.null() },
      },
    },
    async (req, reply) => {
      const { count } = await prisma.beltEntry.deleteMany({
        where: { id: req.params.id, teamId: req.auth!.teamId! },
      });
      if (count === 0) throw notFound('Belt not found');
      return reply.status(204).send(null);
    },
  );
};

export default routes;
