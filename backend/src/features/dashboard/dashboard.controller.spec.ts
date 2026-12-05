import 'reflect-metadata';
import { ForbiddenException } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { ROLES_KEY } from 'src/shared/decorators/roles.decorator';
import { UserEntity } from 'src/auth/entities/user.entity';
import { DashboardController } from './dashboard.controller';
import { DashboardService } from './dashboard.service';

describe('DashboardController — acesso', () => {
  const service = {
    getAdminStats: jest.fn().mockResolvedValue({ ok: 'admin' }),
    getSpecialistStats: jest.fn().mockResolvedValue({ ok: 'specialist' }),
  };
  const controller = new DashboardController(
    service as unknown as DashboardService,
  );
  const as = (role: UserRole, id = 'user-1') => ({
    user: { id, role } as UserEntity,
  });

  beforeEach(() => jest.clearAllMocks());

  it('stats (vendas, clientes e comissões) é só do ADMIN', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, (controller as any).getAdminStats),
    ).toEqual([UserRole.ADMIN]);
  });

  it('specialist-stats aceita só ADMIN e SPECIALIST', () => {
    expect(
      Reflect.getMetadata(ROLES_KEY, (controller as any).getSpecialistStats),
    ).toEqual([UserRole.ADMIN, UserRole.SPECIALIST]);
  });

  it('especialista vê os próprios números', async () => {
    await expect(
      controller.getSpecialistStats(
        'spec-1',
        as(UserRole.SPECIALIST, 'spec-1'),
      ),
    ).resolves.toEqual({ ok: 'specialist' });
    expect(service.getSpecialistStats).toHaveBeenCalledWith('spec-1');
  });

  it('especialista não vê os números de outro', () => {
    expect(() =>
      controller.getSpecialistStats(
        'spec-2',
        as(UserRole.SPECIALIST, 'spec-1'),
      ),
    ).toThrow(ForbiddenException);
    expect(service.getSpecialistStats).not.toHaveBeenCalled();
  });

  it('admin vê os números de qualquer especialista', async () => {
    await expect(
      controller.getSpecialistStats('spec-2', as(UserRole.ADMIN)),
    ).resolves.toEqual({ ok: 'specialist' });
  });
});
