import { AuthService } from '../auth/auth.service';
import { ConsultantsService } from '../features/consultants/consultants.service';
import { SpecialistsService } from '../features/specialists/specialists.service';
import { PrismaService } from './prisma.service';

type Selection = Record<string, any>;

/**
 * Intercepta o motor do Prisma: a consulta é montada de verdade, com o omit
 * global, mas não chega a banco nenhum.
 */
function prismaSemBanco() {
  process.env.DATABASE_URL ??= 'postgresql://x:x@localhost:1/x';
  const prisma = new PrismaService();
  const selections: Selection[] = [];
  jest
    .spyOn((prisma as any)._engine, 'request')
    .mockImplementation((query: any) => {
      selections.push(query.query.selection);
      return Promise.reject(new Error('sem banco'));
    });
  return { prisma, selections };
}

async function selecaoDe(
  run: (prisma: PrismaService) => Promise<unknown>,
): Promise<Selection> {
  const { prisma, selections } = prismaSemBanco();
  await expect(run(prisma)).rejects.toThrow('sem banco');
  expect(selections).toHaveLength(1);
  return selections[0];
}

describe('PrismaService: password_hash fora das consultas', () => {
  it.each<[string, (prisma: PrismaService) => Promise<unknown>]>([
    ['findMany', (p) => p.user.findMany({ include: { company: true } })],
    ['findUnique', (p) => p.user.findUnique({ where: { id: 'u' } })],
    ['update', (p) => p.user.update({ where: { id: 'u' }, data: {} })],
  ])('omite em user.%s', async (_nome, run) => {
    expect((await selecaoDe(run)).password_hash).toBe(false);
  });

  it('omite no usuário carregado por relação', async () => {
    const selection = await selecaoDe((p) =>
      p.process.findMany({ include: { client: true, specialist: true } }),
    );
    expect(selection.client.selection.password_hash).toBe(false);
    expect(selection.specialist.selection.password_hash).toBe(false);
  });
});

describe('Rotas de admin que devolvem o usuário inteiro', () => {
  const especialistas = (p: PrismaService) =>
    new SpecialistsService(p, {} as any, {} as any, {} as any);
  const consultores = (p: PrismaService) =>
    new ConsultantsService(p, {} as any);

  it.each<[string, (prisma: PrismaService) => Promise<unknown>]>([
    ['especialistas, lista', (p) => especialistas(p).findAll()],
    ['especialistas, detalhe', (p) => especialistas(p).findOne('u')],
    ['consultores, lista', (p) => consultores(p).findAll()],
    ['consultores, detalhe', (p) => consultores(p).findOne('u')],
  ])('%s sem password_hash', async (_nome, run) => {
    expect((await selecaoDe(run)).password_hash).toBe(false);
  });
});

describe('AuthService: consultas que comparam a senha pedem o hash', () => {
  const auth = (prisma: PrismaService) => {
    const service = Object.create(AuthService.prototype) as AuthService;
    Object.assign(service, {
      prismaService: prisma,
      verifyPasswordResetToken: () => ({ sub: 'u', pwd: 'x' }),
    });
    return service;
  };

  it.each<[string, (service: AuthService) => Promise<unknown>]>([
    ['login', (s) => s.login({ email: 'a@b.co', password: 'x' })],
    [
      'changePassword',
      (s) =>
        s.changePassword('u', {
          current_password: 'atual1',
          new_password: 'nova12',
        }),
    ],
    ['forgotPassword', (s) => s.forgotPassword({ email: 'a@b.co' })],
    [
      'resetPassword',
      (s) =>
        s.resetPassword({
          token: 't',
          new_password: 'nova12',
          confirm_password: 'nova12',
        }),
    ],
  ])('%s', async (_nome, run) => {
    const selection = await selecaoDe((p) => run(auth(p)));
    expect(selection.password_hash).not.toBe(false);
    expect(selection.$scalars ?? selection.password_hash).toBe(true);
  });
});
