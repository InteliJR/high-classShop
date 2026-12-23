import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

describe('POST /auth/register — limite por cliente', () => {
  let app: INestApplication;

  afterEach(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  it('barra o 11º cadastro do mesmo IP sem afetar outro cliente', async () => {
    // O guard cria um setInterval de limpeza que nunca é encerrado.
    jest.spyOn(global, 'setInterval').mockReturnValue(0 as any);
    const register = jest.fn().mockResolvedValue({ user: { id: 'u1' } });
    const moduleRef = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: { register } }],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    // Todas as requisições chegam do mesmo socket, como atrás do proxy.
    const signUp = (clientIp: string) =>
      request(app.getHttpServer())
        .post('/auth/register')
        .set('X-Real-IP', clientIp)
        .send({});

    for (let i = 0; i < 10; i++) {
      await signUp('203.0.113.1').expect(201);
    }
    await signUp('203.0.113.1').expect(429);
    await signUp('203.0.113.2').expect(201);
    expect(register).toHaveBeenCalledTimes(11);
  });
});

describe('AuthController.registerSpecialist — auto-login', () => {
  it('seta o cookie de refresh token e retorna o access_token', async () => {
    const authService = {
      registerSpecialist: jest.fn().mockResolvedValue({
        user: { id: 'u1' },
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
      }),
    } as any;
    const controller = new AuthController(authService);
    const response = { cookie: jest.fn() } as any;

    const result = await controller.registerSpecialist({} as any, response);

    expect(response.cookie).toHaveBeenCalledWith(
      'refreshToken',
      'refresh-token',
      expect.objectContaining({ httpOnly: true }),
    );
    expect(result.data.access_token).toBe('access-token');
    expect(result.data.user).toEqual({ id: 'u1' });
  });
});
