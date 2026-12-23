import { UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { AuthService } from './auth.service';

/**
 * Fluxo de recuperação de senha: token de uso único e cooldown por usuário.
 */
describe('AuthService — recuperação de senha', () => {
  const originalSecret = process.env.JWT_SECRET_PASSWORD_RESET;
  let user: {
    id: string;
    email: string;
    name: string;
    surname: string;
    password_hash: string;
  };
  let prisma: any;
  let svc: AuthService;
  let queued: jest.Mock;

  beforeAll(() => {
    process.env.JWT_SECRET_PASSWORD_RESET = 'reset-secret-test';
  });
  afterAll(() => {
    if (originalSecret === undefined)
      delete process.env.JWT_SECRET_PASSWORD_RESET;
    else process.env.JWT_SECRET_PASSWORD_RESET = originalSecret;
  });

  beforeEach(() => {
    user = {
      id: 'u1',
      email: 'ana@gmail.com',
      name: 'Ana',
      surname: 'Silva',
      password_hash: '$2b$10$hash-original',
    };
    prisma = {
      user: {
        findFirst: jest.fn(async () => user),
        findUnique: jest.fn(async () => user),
        // Simula o WHERE do banco: só grava se o hash ainda é o esperado.
        updateMany: jest.fn(async ({ where, data }) => {
          if (
            where.id !== user.id ||
            where.password_hash !== user.password_hash
          )
            return { count: 0 };
          user = { ...user, ...data };
          return { count: 1 };
        }),
      },
      refreshToken: { deleteMany: jest.fn() },
    };
    svc = new AuthService(prisma, new JwtService({}), {} as any, {} as any);
    queued = jest.fn();
    (svc as any).queuePasswordResetEmail = queued;
  });

  afterEach(() => jest.restoreAllMocks());

  async function requestToken(): Promise<string> {
    await svc.forgotPassword({ email: user.email });
    return queued.mock.calls[queued.mock.calls.length - 1][1].resetToken;
  }

  it('gera token e redefine a senha', async () => {
    const token = await requestToken();
    await expect(
      svc.resetPassword({
        token,
        new_password: 'nova123',
        confirm_password: 'nova123',
      }),
    ).resolves.toEqual({ message: 'Senha redefinida com sucesso' });
    expect(prisma.refreshToken.deleteMany).toHaveBeenCalled();
  });

  it('o mesmo link não pode ser usado duas vezes', async () => {
    const token = await requestToken();
    await svc.resetPassword({
      token,
      new_password: 'nova123',
      confirm_password: 'nova123',
    });
    await expect(
      svc.resetPassword({
        token,
        new_password: 'outra123',
        confirm_password: 'outra123',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('token antigo deixa de valer quando a senha muda por outro caminho', async () => {
    const token = await requestToken();
    user.password_hash = '$2b$10$hash-trocado-no-perfil';
    await expect(
      svc.resetPassword({
        token,
        new_password: 'nova123',
        confirm_password: 'nova123',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('limita a 1 e-mail por minuto por usuário', async () => {
    await svc.forgotPassword({ email: user.email });
    await svc.forgotPassword({ email: user.email });
    expect(queued).toHaveBeenCalledTimes(1);
  });

  it('libera novo e-mail depois do cooldown', async () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await svc.forgotPassword({ email: user.email });
    now.mockReturnValue(1_000_000 + 61_000);
    await svc.forgotPassword({ email: user.email });
    expect(queued).toHaveBeenCalledTimes(2);
  });

  it('duas requisições simultâneas com o mesmo link: só uma troca a senha', async () => {
    const token = await requestToken();
    const reset = (password: string) =>
      svc.resetPassword({
        token,
        new_password: password,
        confirm_password: password,
      });
    const results = await Promise.allSettled([
      reset('nova123'),
      reset('outra123'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(
      (r) => r.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(UnauthorizedException);
  });

  it('libera o cooldown quando o e-mail não sai', async () => {
    const send = jest.fn(async () => false);
    const real = new AuthService(
      prisma,
      new JwtService({}),
      { sendPasswordResetEmail: send } as any,
      {} as any,
    );
    await real.forgotPassword({ email: user.email });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    await real.forgotPassword({ email: user.email });
    await new Promise((r) => setImmediate(r));
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('mantém o cooldown quando o e-mail sai', async () => {
    const send = jest.fn(async () => true);
    const real = new AuthService(
      prisma,
      new JwtService({}),
      { sendPasswordResetEmail: send } as any,
      {} as any,
    );
    await real.forgotPassword({ email: user.email });
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
    await real.forgotPassword({ email: user.email });
    await new Promise((r) => setImmediate(r));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('e-mail inexistente não enfileira nada', async () => {
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await svc.forgotPassword({ email: 'ninguem@gmail.com' });
    expect(queued).not.toHaveBeenCalled();
  });
});
