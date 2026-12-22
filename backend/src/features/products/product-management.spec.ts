import { ProductType, UserRole } from '@prisma/client';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from 'src/shared/decorators/roles.decorator';
import { CarsController } from '../cars/cars.controller';
import { CarsService } from '../cars/cars.service';
import { BoatsController } from '../boats/boats.controller';
import { BoatsService } from '../boats/boats.service';
import { AircraftsController } from '../aircrafts/aircrafts.controller';
import { AircraftsService } from '../aircrafts/aircrafts.service';

// Gestão de produtos pelo admin (#249): mesma regra para os três tipos.
const TYPES = [
  {
    type: ProductType.CAR,
    model: 'car',
    Controller: CarsController,
    Service: CarsService,
    list: 'getAllCars',
    adminList: 'getAllCarsForAdmin',
  },
  {
    type: ProductType.BOAT,
    model: 'boat',
    Controller: BoatsController,
    Service: BoatsService,
    list: 'getAllBoats',
    adminList: 'getAllBoatsForAdmin',
  },
  {
    type: ProductType.AIRCRAFT,
    model: 'aircraft',
    Controller: AircraftsController,
    Service: AircraftsService,
    list: 'getAllAircrafts',
    adminList: 'getAllAircraftsForAdmin',
  },
] as const;

const admin = { id: 'admin-1', role: UserRole.ADMIN } as any;

describe.each(TYPES)('Gestão de produtos — $type', (t) => {
  function mkService(products: unknown[] = [], owners: unknown[] = []) {
    const findMany = jest.fn().mockResolvedValue(products);
    const prisma = {
      [t.model]: { findMany, count: jest.fn().mockResolvedValue(0) },
      user: { findMany: jest.fn().mockResolvedValue(owners) },
      $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
    } as any;
    const service = new (t.Service as any)(prisma, {} as any);
    return { service, findMany };
  }

  function mkController(service: Record<string, jest.Mock>) {
    const actorContext = {
      resolve: jest.fn(async (_user, target) => ({ specialistId: target })),
      assertResourceSpecialist: jest.fn(),
    };
    const audit = { record: jest.fn().mockResolvedValue(undefined) };
    const tx = { name: 'tx' };
    const prisma = { $transaction: jest.fn(async (callback) => callback(tx)) };
    const controller = new (t.Controller as any)(
      service,
      {},
      actorContext,
      audit,
      prisma,
    );
    return { controller, actorContext, audit, tx };
  }

  it.each([
    ['active', { is_active: true }],
    ['inactive', { is_active: false }],
    [undefined, {}],
  ])('a gestão filtra a situação %s', async (status, expected) => {
    const { service, findMany } = mkService();

    await service[t.list](
      { page: 1, perPage: 20, appliedFilters: { status } },
      true,
    );

    expect(findMany.mock.calls[0][0].where).toEqual(expected);
  });

  it('a listagem pública ignora status e traz só ativos', async () => {
    const { service, findMany } = mkService();

    await service[t.list]({
      page: 1,
      perPage: 20,
      appliedFilters: { status: 'inactive' },
    });

    expect(findMany.mock.calls[0][0].where).toEqual({ is_active: true });
  });

  it('a gestão diz em quais produtos o admin não pode agir pelo dono', async () => {
    const product = (id: string, specialist_id: string | null) => ({
      id,
      specialist_id,
      valor: { toNumber: () => 1 },
      images: [],
    });
    const owner = (id: string, extra: object = {}) => ({
      id,
      role: UserRole.SPECIALIST,
      is_active: true,
      speciality: t.type,
      ...extra,
    });
    const { service } = mkService(
      [
        product('ok', 'spec-ok'),
        product('inativo', 'spec-off'),
        product('outra', 'spec-outra'),
        product('papel', 'spec-papel'),
        product('sem-dono', null),
      ],
      [
        owner('spec-ok'),
        owner('spec-off', { is_active: false }),
        owner('spec-outra', {
          speciality:
            t.type === ProductType.CAR ? ProductType.BOAT : ProductType.CAR,
        }),
        owner('spec-papel', { role: UserRole.CUSTOMER }),
      ],
    );

    const { data } = await service[t.list](
      { page: 1, perPage: 20, appliedFilters: {} },
      true,
    );

    expect(
      Object.fromEntries(data.map((p: any) => [p.id, p.owner_block])),
    ).toEqual({
      ok: null,
      inativo: 'O especialista está inativo.',
      outra:
        'A especialidade do especialista não corresponde a este tipo de produto.',
      papel: 'O usuário não é um especialista.',
      'sem-dono': 'Produto sem especialista responsável.',
    });
  });

  it('admin sem especialista selecionado lista produtos de todos', async () => {
    const service = {
      [t.list]: jest.fn().mockResolvedValue({ data: [], count: 0 }),
    };
    const { controller, actorContext } = mkController(service);

    await controller[t.adminList]({ status: 'inactive' }, admin);

    expect(actorContext.resolve).not.toHaveBeenCalled();
    expect(service[t.list]).toHaveBeenCalledWith(
      { page: 1, perPage: 20, appliedFilters: { status: 'inactive' } },
      true,
    );
  });

  it('libera ADMIN e SPECIALIST para reativar', () => {
    const roles = new Reflector().get(
      ROLES_KEY,
      t.Controller.prototype.reactivate,
    );
    expect(roles).toEqual(
      expect.arrayContaining([UserRole.ADMIN, UserRole.SPECIALIST]),
    );
  });

  it('reativa em nome do dono e audita na mesma transação', async () => {
    const service = {
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'p-1', specialist_id: 'spec-1' }),
      reactivate: jest.fn().mockResolvedValue({ ok: true }),
    };
    const { controller, actorContext, audit, tx } = mkController(service);

    await expect(
      controller.reactivate('p-1', admin, 'spec-1'),
    ).resolves.toEqual({ ok: true });

    expect(actorContext.resolve).toHaveBeenCalledWith(admin, 'spec-1', t.type);
    expect(actorContext.assertResourceSpecialist).toHaveBeenCalledWith(
      { specialistId: 'spec-1' },
      'spec-1',
    );
    expect(service.reactivate).toHaveBeenCalledWith('p-1', tx);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'PRODUCT_REACTIVATE',
        resourceType: t.type,
        resourceId: 'p-1',
      }),
      tx,
    );
  });

  it('desativa mesmo com o dono bloqueado, mas confere a quem o produto pertence', async () => {
    const service = {
      findOne: jest
        .fn()
        .mockResolvedValue({ id: 'p-1', specialist_id: 'spec-1' }),
      remove: jest.fn().mockResolvedValue({ ok: true }),
    };
    const { controller, actorContext, audit, tx } = mkController(service);

    await controller.remove('p-1', admin, 'spec-1');

    expect(actorContext.resolve).toHaveBeenCalledWith(admin, 'spec-1', t.type, {
      allowBlockedOwner: true,
    });
    expect(actorContext.assertResourceSpecialist).toHaveBeenCalledWith(
      { specialistId: 'spec-1' },
      'spec-1',
    );
    expect(service.remove).toHaveBeenCalledWith('p-1', tx);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'PRODUCT_DEACTIVATE' }),
      tx,
    );
  });
});
