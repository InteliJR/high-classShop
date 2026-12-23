import { ProductCurrency } from '@prisma/client';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { SendEmailCommand } from '@aws-sdk/client-ses';
import { SesService } from 'src/aws/ses.service';
import { MeetingReminderService } from 'src/features/meetings/meeting-reminder.service';
import { NotificationService } from './notification.service';
import { docusignDocumentUrl } from 'src/providers/docusign/webhook/webhook.service';

/**
 * Auditoria do envio de e-mails (SES): exercita NotificationService,
 * SesService e MeetingReminderService com o client SES mockado.
 */

const VALID = 'cliente@gmail.com';

// getFrontendUrl() lê FRONTEND_URL direto de process.env.
const originalFrontendUrl = process.env.FRONTEND_URL;
beforeAll(() => {
  process.env.FRONTEND_URL = 'https://app.example.com';
});
afterAll(() => {
  if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
  else process.env.FRONTEND_URL = originalFrontendUrl;
});

function sesError(name: string, message = name): Error {
  const err = new Error(message);
  err.name = name;
  return err;
}

function makeConfig(overrides: Record<string, string> = {}): ConfigService {
  const values: Record<string, string> = {
    AWS_REGION: 'us-east-1',
    AWS_ACCESS_KEY_ID: 'test',
    AWS_SECRET_ACCESS_KEY: 'test',
    JWT_SECRET_REFERRAL: 'referral-secret',
    EMAIL_FROM: 'noreply@example.com',
    EMAIL_COPY_TO: 'copia@example.com',
    FRONTEND_URL: 'https://app.example.com',
    NOTIFICATIONS_ENABLED: 'true',
    ...overrides,
  };
  return {
    get: jest.fn((key: string, def?: string) => values[key] ?? def),
    getOrThrow: jest.fn((key: string) => {
      if (values[key] === undefined) throw new Error(`missing ${key}`);
      return values[key];
    }),
  } as unknown as ConfigService;
}

function makeNotification(
  send: jest.Mock,
  overrides: Record<string, string> = {},
): NotificationService {
  const sesService = { getClient: () => ({ send }) } as unknown as SesService;
  const service = new NotificationService(sesService, makeConfig(overrides));
  // Sem esperas reais de backoff nos testes
  jest.spyOn(service as any, 'delay').mockResolvedValue(undefined);
  return service;
}

function lastCommand(send: jest.Mock): SendEmailCommand {
  return send.mock.calls[send.mock.calls.length - 1][0] as SendEmailCommand;
}

describe('Auditoria SES — NotificationService.sendEmailSafely', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('envia com Source, destinatário, HTML e texto corretos', async () => {
    const send = jest.fn().mockResolvedValue({ MessageId: 'm-1' });
    const service = makeNotification(send);

    await service.sendWelcomeEmail({
      email: VALID,
      name: 'Ana',
      role: 'CUSTOMER',
    });

    expect(send).toHaveBeenCalledTimes(1);
    const input = lastCommand(send).input;
    expect(input.Source).toBe('noreply@example.com');
    expect(input.Destination?.ToAddresses).toEqual([VALID]);
    expect(input.Destination?.BccAddresses).toEqual(['copia@example.com']);
    expect(input.Message?.Body?.Html?.Data).toContain(
      'https://app.example.com/catalog/cars',
    );
    expect(input.Message?.Body?.Text?.Data).toContain('Ana');
  });

  it('bloqueia e-mail inválido antes de chamar o SES', async () => {
    const send = jest.fn();
    const service = makeNotification(send);
    await service.sendWelcomeEmail({
      email: 'nao-e-email',
      name: 'X',
      role: 'CUSTOMER',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('faz retry (3 tentativas) em erro transitório e nunca lança', async () => {
    const send = jest.fn().mockRejectedValue(sesError('Throttling'));
    const service = makeNotification(send);
    await expect(
      service.sendWelcomeEmail({ email: VALID, name: 'Ana', role: 'CUSTOMER' }),
    ).resolves.toBeUndefined();
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('abre o circuit breaker após 5 falhas consecutivas', async () => {
    const send = jest.fn().mockRejectedValue(sesError('ServiceUnavailable'));
    const service = makeNotification(send);
    for (let i = 0; i < 5; i++) {
      await service.sendWelcomeEmail({
        email: VALID,
        name: 'A',
        role: 'CUSTOMER',
      });
    }
    send.mockClear();
    await service.sendWelcomeEmail({
      email: VALID,
      name: 'A',
      role: 'CUSTOMER',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('NÃO faz retry em erro permanente do SES (MessageRejected)', async () => {
    const send = jest
      .fn()
      .mockRejectedValue(
        sesError('MessageRejected', 'Email address is not verified.'),
      );
    const service = makeNotification(send);
    await service.sendWelcomeEmail({
      email: VALID,
      name: 'A',
      role: 'CUSTOMER',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('erro permanente da mensagem não derruba o envio para todos (breaker)', async () => {
    const send = jest
      .fn()
      .mockRejectedValue(sesError('InvalidParameterValue', 'Illegal address'));
    const service = makeNotification(send);
    for (let i = 0; i < 5; i++) {
      await service.sendWelcomeEmail({
        email: VALID,
        name: 'A',
        role: 'CUSTOMER',
      });
    }
    send.mockReset().mockResolvedValue({ MessageId: 'ok' });
    await service.sendWelcomeEmail({
      email: 'outro@gmail.com',
      name: 'B',
      role: 'CUSTOMER',
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('MessageRejected (remetente sem verificação) abre o breaker', async () => {
    const send = jest
      .fn()
      .mockRejectedValue(
        sesError('MessageRejected', 'Email address is not verified.'),
      );
    const service = makeNotification(send);
    for (let i = 0; i < 5; i++) {
      await service.sendWelcomeEmail({
        email: VALID,
        name: 'A',
        role: 'CUSTOMER',
      });
    }
    send.mockReset().mockResolvedValue({ MessageId: 'ok' });
    await service.sendWelcomeEmail({
      email: 'outro@gmail.com',
      name: 'B',
      role: 'CUSTOMER',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('limpa o timer de timeout após envio bem-sucedido', async () => {
    jest.useFakeTimers();
    const send = jest.fn().mockResolvedValue({ MessageId: 'm' });
    const service = makeNotification(send);
    await service.sendWelcomeEmail({
      email: VALID,
      name: 'A',
      role: 'CUSTOMER',
    });
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe('Auditoria SES — conteúdo dos templates', () => {
  let send: jest.Mock;
  let service: NotificationService;

  beforeEach(() => {
    send = jest.fn().mockResolvedValue({ MessageId: 'm' });
    service = makeNotification(send);
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  const html = () => lastCommand(send).input.Message?.Body?.Html?.Data ?? '';

  it('recuperação de senha é enviada mesmo com NOTIFICATIONS_ENABLED=false', async () => {
    const sendOff = jest.fn().mockResolvedValue({ MessageId: 'm' });
    const disabled = makeNotification(sendOff, {
      NOTIFICATIONS_ENABLED: 'false',
    });
    await disabled.sendPasswordResetEmail({
      email: VALID,
      name: 'Ana',
      resetToken: 'tok en',
      expiresInMinutes: 15,
    });
    expect(sendOff).toHaveBeenCalledTimes(1);
    const body = lastCommand(sendOff).input.Message?.Body?.Text?.Data ?? '';
    expect(body).toContain(
      'https://app.example.com/reset-password?token=tok%20en',
    );
  });

  it('recuperação de senha não vai em cópia para a BMF', async () => {
    await service.sendPasswordResetEmail({
      email: VALID,
      name: 'Ana',
      resetToken: 't',
      expiresInMinutes: 15,
    });
    expect(lastCommand(send).input.Destination).toEqual({
      ToAddresses: [VALID],
    });
  });

  it('convite de assessor não vai em cópia para a BMF', async () => {
    await service.sendAdvisorInviteEmail({
      advisorEmail: VALID,
      customerName: 'Ana',
      acceptUrl: 'https://app.example.com/advisor/accept?token=t',
    });
    expect(lastCommand(send).input.Destination).toEqual({
      ToAddresses: [VALID],
    });
  });

  it('demais notificações continuam respeitando NOTIFICATIONS_ENABLED=false', async () => {
    const sendOff = jest.fn();
    const disabled = makeNotification(sendOff, {
      NOTIFICATIONS_ENABLED: 'false',
    });
    await disabled.sendWelcomeEmail({
      email: VALID,
      name: 'A',
      role: 'CUSTOMER',
    });
    expect(sendOff).not.toHaveBeenCalled();
  });

  it('escapa a mensagem livre da proposta (HTML injection)', async () => {
    await service.sendProposalReceivedEmail({
      recipientEmail: VALID,
      recipientName: 'Ana',
      proposerName: 'Bob',
      proposedValue: 100,
      originalValue: 200,
      currency: ProductCurrency.BRL,
      message: '<a href="https://phishing.example">Pague aqui</a>',
      processId: 'p1',
    });
    expect(html()).not.toContain('<a href="https://phishing.example">');
    expect(html()).toContain('&lt;a href=');
  });

  it('escapa o nome do usuário no e-mail de boas-vindas', async () => {
    await service.sendWelcomeEmail({
      email: VALID,
      name: '<img src=x>',
      role: 'CUSTOMER',
    });
    expect(html()).not.toContain('<img src=x>');
  });

  it('escapa o nome do cliente no convite de assessor', async () => {
    await service.sendAdvisorInviteEmail({
      advisorEmail: VALID,
      customerName: '<b>Fake</b>',
      acceptUrl: 'https://app.example.com/accept?t=1',
    });
    expect(html()).not.toContain('<b>Fake</b>');
  });

  it('convite de assessor respeita NOTIFICATIONS_ENABLED=false', async () => {
    const off = jest.fn();
    const disabled = makeNotification(off, { NOTIFICATIONS_ENABLED: 'false' });
    await disabled.sendAdvisorInviteEmail({
      advisorEmail: VALID,
      customerName: 'C',
      acceptUrl: 'https://x',
    });
    expect(off).not.toHaveBeenCalled();
  });

  // Verifica que toda formatação de data/hora fixa America/Sao_Paulo: sem isso
  // um servidor em UTC (containers) mostra o horário 3h adiantado.
  function spyDateFormatting() {
    const calls: Array<Intl.DateTimeFormatOptions | undefined> = [];
    for (const m of [
      'toLocaleDateString',
      'toLocaleTimeString',
      'toLocaleString',
    ] as const) {
      const orig = Date.prototype[m];
      jest.spyOn(Date.prototype, m).mockImplementation(function (
        this: Date,
        l?: any,
        o?: any,
      ) {
        calls.push(o);
        return orig.call(this, l, o);
      });
    }
    return calls;
  }

  it('lembrete formata horário no fuso de Brasília', async () => {
    const calls = spyDateFormatting();
    await service.sendMeetingReminderEmail({
      recipientEmail: VALID,
      recipientName: 'Ana',
      counterpartName: 'Esp',
      appointmentDate: new Date('2026-12-07T13:00:00Z'), // 10:00 em São Paulo
      processId: 'p1',
    });
    expect(calls.length).toBeGreaterThan(0);
    for (const o of calls) expect(o?.timeZone).toBe('America/Sao_Paulo');
    expect(html()).toContain('10:00');
  });

  it.each([
    'sendAppointmentConfirmedEmail',
    'sendAppointmentCreatedEmail',
    'sendAppointmentCancelledEmail',
  ])('%s formata horário no fuso de Brasília', async (method) => {
    const calls = spyDateFormatting();
    await (service as any)[method]({
      clientEmail: VALID,
      specialistEmail: VALID,
      recipientEmail: VALID,
      clientName: 'Ana',
      specialistName: 'Esp',
      recipientName: 'Ana',
      cancellerName: 'Esp',
      appointmentDate: new Date('2026-12-07T13:00:00Z'),
      productDetails: 'Carro',
      processId: 'p1',
    });
    expect(calls.length).toBeGreaterThan(0);
    for (const o of calls) expect(o?.timeZone).toBe('America/Sao_Paulo');
    expect(html()).toContain('10:00');
  });
});

describe('Auditoria SES — SesService (convites)', () => {
  let send: jest.Mock;
  let ses: SesService;

  beforeEach(() => {
    ses = new SesService(makeConfig(), new JwtService({}));
    send = jest.fn().mockResolvedValue({ MessageId: 'm' });
    (ses as any).sesClient = { send };
    jest.spyOn(ses as any, 'delay').mockResolvedValue(undefined);
  });

  it('faz retry em erro transitório do SES (ex.: throttling em jobs de lote)', async () => {
    send
      .mockRejectedValueOnce(sesError('Throttling'))
      .mockResolvedValueOnce({ MessageId: 'ok' });
    await expect(
      ses.sendConsultantInviteEmail(VALID, 'https://l', 'Esc'),
    ).resolves.toEqual({ success: true, messageId: 'ok' });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('não faz retry em erro permanente do SES', async () => {
    send.mockRejectedValue(sesError('MessageRejected'));
    const r = await ses.sendSpecialistInviteEmail(VALID, 'https://l', 'CAR');
    expect(r.success).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('não faz retry em timeout (o SES pode já ter aceitado o envio)', async () => {
    jest.useFakeTimers();
    send.mockImplementation(() => new Promise(() => {}));
    const result = ses.sendConsultantInviteEmail(VALID, 'https://l', 'Esc');
    await jest.advanceTimersByTimeAsync(60_000);
    await expect(result).resolves.toEqual(
      expect.objectContaining({ success: false }),
    );
    expect(send).toHaveBeenCalledTimes(1);
    jest.useRealTimers();
  });

  it('remove quebras de linha do assunto (header injection)', async () => {
    const crlf = String.fromCharCode(13, 10);
    await ses.sendOfficeInviteEmail(
      VALID,
      'https://l',
      `Esc${crlf}Bcc: x@y.com`,
    );
    const subject = lastCommand(send).input.Message?.Subject?.Data ?? '';
    expect(subject).not.toContain(String.fromCharCode(13));
    expect(subject).not.toContain(String.fromCharCode(10));
    expect(subject).toBe(
      'Convite para gerenciar Esc Bcc: x@y.com — BMF Lux Brokerage',
    );
  });

  const html = () => lastCommand(send).input.Message?.Body?.Html?.Data ?? '';

  it('rejeita e-mail inválido com BadRequest sem chamar SES', async () => {
    await expect(
      ses.sendRegistrationEmail('x@', 'c1', 'Cons'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(send).not.toHaveBeenCalled();
  });

  it('retorna success:false (sem lançar) quando o SES falha', async () => {
    send.mockRejectedValue(sesError('Throttling'));
    await expect(
      ses.sendConsultantInviteEmail(VALID, 'https://l', 'Esc'),
    ).resolves.toEqual(expect.objectContaining({ success: false }));
  });

  it('escapa o nome do consultor no convite de cliente', async () => {
    await ses.sendRegistrationEmail(VALID, 'c1', '<script>x</script>');
    expect(html()).not.toContain('<script>x</script>');
  });

  it('escapa o nome do escritório no convite de consultor', async () => {
    await ses.sendConsultantInviteEmail(
      VALID,
      'https://l',
      '<img src=x onerror=1>',
    );
    expect(html()).not.toContain('<img src=x onerror=1>');
  });

  it('valida o e-mail também nos convites de consultor/escritório/especialista', async () => {
    await ses.sendConsultantInviteEmail('invalido', 'https://l', 'Esc');
    await ses.sendOfficeInviteEmail('invalido', 'https://l', 'Esc');
    await ses.sendSpecialistInviteEmail('invalido', 'https://l', 'CAR');
    expect(send).not.toHaveBeenCalled();
  });
});

describe('Auditoria SES — MeetingReminderService', () => {
  it('falha do banco no scan não vira unhandled rejection', async () => {
    const prisma = {
      appointment: {
        findMany: jest.fn().mockRejectedValue(new Error('db down')),
      },
    };
    const svc = new MeetingReminderService(prisma as any, {} as any);
    await expect((svc as any).scanAndNotify()).resolves.toBeUndefined();
  });

  it('envia lembrete de 15 min para cliente e especialista uma única vez', async () => {
    const appt = {
      id: 'a1',
      appointment_datetime: new Date(Date.now() + 15 * 60 * 1000),
      client: { email: 'c@gmail.com', name: 'C', surname: null },
      specialist: { email: 's@gmail.com', name: 'S', surname: null },
      process: { id: 'p1' },
    };
    const prisma = {
      appointment: { findMany: jest.fn().mockResolvedValue([appt]) },
    };
    const notif = {
      sendMeetingReminderEmail: jest.fn().mockResolvedValue(undefined),
    };
    const svc = new MeetingReminderService(prisma as any, notif as any);
    await (svc as any).scanAndNotify();
    await (svc as any).scanAndNotify();
    expect(notif.sendMeetingReminderEmail).toHaveBeenCalledTimes(2);
  });
});

describe('Auditoria SES — credenciais e links', () => {
  it('usa SES_* quando definidas (AWS_* pode ser de um storage como R2)', async () => {
    const ses = new SesService(
      makeConfig({
        SES_REGION: 'sa-east-1',
        SES_ACCESS_KEY_ID: 'ses-key',
        SES_SECRET_ACCESS_KEY: 'ses-secret',
      }),
      new JwtService({}),
    );
    const client = ses.getClient();
    expect(await client.config.region()).toBe('sa-east-1');
    const creds = await (client.config.credentials as any)();
    expect(creds.accessKeyId).toBe('ses-key');
  });

  it('sem SES_*, mantém AWS_* (compatível com a configuração atual)', async () => {
    const ses = new SesService(makeConfig(), new JwtService({}));
    expect(await ses.getClient().config.region()).toBe('us-east-1');
  });

  it('link do DocuSign respeita DOCUSIGN_ENV', () => {
    const original = process.env.DOCUSIGN_ENV;
    try {
      delete process.env.DOCUSIGN_ENV;
      expect(docusignDocumentUrl('env-1')).toBe(
        'https://appdemo.docusign.com/documents/details/env-1',
      );
      process.env.DOCUSIGN_ENV = 'prod';
      expect(docusignDocumentUrl('env-1')).toBe(
        'https://app.docusign.com/documents/details/env-1',
      );
    } finally {
      if (original === undefined) delete process.env.DOCUSIGN_ENV;
      else process.env.DOCUSIGN_ENV = original;
    }
  });
});
