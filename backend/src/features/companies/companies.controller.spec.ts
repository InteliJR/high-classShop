import 'reflect-metadata';
import { UserRole } from '@prisma/client';
import { ROLES_KEY } from 'src/shared/decorators/roles.decorator';
import { IS_PUBLIC_KEY } from 'src/shared/decorators/public.decorator';
import { CompaniesController } from './companies.controller';

// Só os metadados das rotas importam aqui; o serviço real puxa o sanitizador
// de logo (isomorphic-dompurify, ESM), que o jest não carrega.
jest.mock('./companies.service', () => ({ CompaniesService: class {} }));

const handler = (name: keyof CompaniesController) =>
  CompaniesController.prototype[name] as (...args: unknown[]) => unknown;

describe('CompaniesController — acesso', () => {
  // Sem @Roles o RolesGuard libera qualquer usuário logado: toda rota que não é
  // pública precisa declarar o papel.
  it.each([
    'findAll',
    'create',
    'findConsultants',
    'findOne',
    'update',
    'inviteConsultant',
    'inviteOffice',
    'remove',
  ] as const)('%s é só do ADMIN', (name) => {
    expect(Reflect.getMetadata(ROLES_KEY, handler(name))).toEqual([
      UserRole.ADMIN,
    ]);
  });

  it('findBySlug continua público (página /i/:slug do escritório)', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, handler('findBySlug'))).toBe(
      true,
    );
    expect(
      Reflect.getMetadata(ROLES_KEY, handler('findBySlug')),
    ).toBeUndefined();
  });
});
