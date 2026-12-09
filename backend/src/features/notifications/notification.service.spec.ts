import { ProductCurrency } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { SesService } from 'src/aws/ses.service';
import { EMAIL_FOOTER_TEXT } from 'src/aws/invite-email.layout';
import { NotificationService } from './notification.service';

describe('NotificationService proposal emails', () => {
  let service: NotificationService;
  let sendEmailSafely: jest.SpyInstance;

  beforeEach(() => {
    const sesService = { sesClient: {} } as unknown as SesService;
    const configService = {
      get: jest.fn((key: string, defaultValue: string) => {
        if (key === 'NOTIFICATIONS_ENABLED') return 'true';
        return defaultValue;
      }),
    } as unknown as ConfigService;

    service = new NotificationService(sesService, configService);
    sendEmailSafely = jest
      .spyOn(service as any, 'sendEmailSafely')
      .mockResolvedValue(undefined);
  });

  it('notifica só o comprador quando não há vendedor no contrato', async () => {
    const parties = {
      buyerEmail: 'buyer@example.test',
      buyerName: 'Comprador',
    };
    await service.sendContractGeneratedEmail({
      ...parties,
      contractId: 'contract-1',
      vehicleDetails: 'Carro 2026',
      processId: 'process-1',
    });
    await service.sendContractSentEmail({
      ...parties,
      contractId: 'contract-1',
      docusignLink: 'https://demo.docusign.net/view',
    });
    await service.sendContractSignedEmail({
      ...parties,
      contractId: 'contract-1',
      vehicleModel: 'Carro',
      finalPrice: 100000,
    });

    expect(sendEmailSafely).toHaveBeenCalledTimes(3);
    for (const [, recipient, , html, plainText] of sendEmailSafely.mock.calls) {
      expect(recipient).toBe('buyer@example.test');
      expect(html).not.toContain('<strong>Vendedor:</strong>');
      expect(plainText).not.toContain('Vendedor:');
    }
  });

  it('uses USD in the received proposal HTML and plain-text bodies', async () => {
    await service.sendProposalReceivedEmail({
      recipientEmail: 'buyer@example.com',
      recipientName: 'Buyer',
      proposerName: 'Seller',
      proposedValue: 90000,
      originalValue: 120000,
      currency: ProductCurrency.USD,
      processId: 'process-1',
    });

    const [, , , htmlBody, textBody] = sendEmailSafely.mock.calls[0];
    expect(htmlBody).toContain('US$');
    expect(textBody).toContain('US$');
    expect(JSON.stringify(sendEmailSafely.mock.calls[0])).not.toContain('R$');
  });

  it('uses USD in the contract signed HTML and plain-text bodies', async () => {
    await service.sendContractSignedEmail({
      buyerEmail: 'buyer@example.com',
      buyerName: 'Buyer',
      contractId: 'contract-1',
      vehicleModel: 'Carro',
      finalPrice: 250000,
      currency: ProductCurrency.USD,
    });

    const [, , , htmlBody, textBody] = sendEmailSafely.mock.calls[0];
    expect(htmlBody).toContain('US$');
    expect(textBody).toContain('US$');
    expect(JSON.stringify(sendEmailSafely.mock.calls[0])).not.toContain('R$');
  });

  it('uses USD in the accepted proposal HTML and plain-text bodies', async () => {
    await service.sendProposalAcceptedEmail({
      proposerEmail: 'seller@example.com',
      proposerName: 'Seller',
      recipientName: 'Buyer',
      acceptedValue: 90000,
      currency: ProductCurrency.USD,
      processId: 'process-1',
    });

    const [, , , htmlBody, textBody] = sendEmailSafely.mock.calls[0];
    expect(htmlBody).toContain('US$');
    expect(textBody).toContain('US$');
    expect(JSON.stringify(sendEmailSafely.mock.calls[0])).not.toContain('R$');
  });

  it('uses USD in the rejected proposal HTML and plain-text bodies', async () => {
    await service.sendProposalRejectedEmail({
      proposerEmail: 'seller@example.com',
      proposerName: 'Seller',
      recipientName: 'Buyer',
      rejectedValue: 90000,
      currency: ProductCurrency.USD,
      processId: 'process-1',
    });

    const [, , , htmlBody, textBody] = sendEmailSafely.mock.calls[0];
    expect(htmlBody).toContain('US$');
    expect(textBody).toContain('US$');
    expect(JSON.stringify(sendEmailSafely.mock.calls[0])).not.toContain('R$');
  });

  it('keeps BRL in received proposal HTML and plain-text bodies', async () => {
    await service.sendProposalReceivedEmail({
      recipientEmail: 'buyer@example.com',
      recipientName: 'Buyer',
      proposerName: 'Seller',
      proposedValue: 90000,
      originalValue: 120000,
      currency: ProductCurrency.BRL,
      processId: 'process-1',
    });

    const [, , , htmlBody, textBody] = sendEmailSafely.mock.calls[0];
    expect(htmlBody).toContain('R$');
    expect(textBody).toContain('R$');
  });

  it('describes the meeting without prematurely inviting negotiation', async () => {
    await service.sendAppointmentConfirmedEmail({
      clientEmail: 'client@example.com',
      clientName: 'Client',
      specialistName: 'Specialist',
      appointmentDate: new Date('2099-09-20T15:00:00.000Z'),
      productDetails: 'Porsche 911',
      processId: 'process-1',
    });

    const serialized = JSON.stringify(sendEmailSafely.mock.calls[0]);
    expect(serialized).toContain('reunião');
    expect(serialized).not.toContain('iniciar a negociação');
  });

  it('fecha o texto simples com o mesmo rodapé dos convites', async () => {
    await service.sendAppointmentConfirmedEmail({
      clientEmail: 'client@example.com',
      clientName: 'Client',
      specialistName: 'Specialist',
      appointmentDate: new Date('2099-09-20T15:00:00.000Z'),
      productDetails: 'Porsche 911',
      processId: 'process-1',
    });

    const textBody: string = sendEmailSafely.mock.calls[0][4];
    expect(textBody.endsWith(EMAIL_FOOTER_TEXT)).toBe(true);
    expect(textBody).not.toContain('©');
  });

  it('escapes user-controlled fields in confirmed appointment HTML', async () => {
    await service.sendAppointmentConfirmedEmail({
      clientEmail: 'client@example.com',
      clientName: '<img src=x onerror=alert(1)>',
      specialistName: '<b>Specialist</b>',
      appointmentDate: new Date('2099-09-20T15:00:00.000Z'),
      productDetails: '<script>alert(1)</script>',
      processId: 'process-1',
    });

    const htmlBody = sendEmailSafely.mock.calls[0][3];
    expect(htmlBody).toContain('&lt;img');
    expect(htmlBody).toContain('&lt;b&gt;Specialist&lt;/b&gt;');
    expect(htmlBody).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(htmlBody).not.toContain('<img src=x');
    expect(htmlBody).not.toContain('<script>alert(1)</script>');
  });

  it('escapes user-controlled fields in created appointment HTML', async () => {
    await service.sendAppointmentCreatedEmail({
      specialistEmail: 'specialist@example.com',
      specialistName: '<img src=x onerror=alert(1)>',
      clientName: '<b>Client</b>',
      appointmentDate: new Date('2099-09-20T15:00:00.000Z'),
      productDetails: '<script>alert(1)</script>',
      processId: 'process-1',
    });

    const htmlBody = sendEmailSafely.mock.calls[0][3];
    expect(htmlBody).toContain('&lt;img');
    expect(htmlBody).toContain('&lt;b&gt;Client&lt;/b&gt;');
    expect(htmlBody).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(htmlBody).not.toContain('<img src=x');
    expect(htmlBody).not.toContain('<script>alert(1)</script>');
  });

  it('includes previous and definitive datetimes in reschedule email', async () => {
    await (service as any).sendAppointmentRescheduledEmail({
      clientEmail: 'client@example.com',
      clientName: 'Client',
      specialistName: 'Specialist',
      previousAppointmentDate: new Date('2099-09-20T15:00:00.000Z'),
      appointmentDate: new Date('2099-09-21T16:00:00.000Z'),
      productDetails: 'Porsche 911',
      processId: 'process-1',
    });

    const serialized = JSON.stringify(sendEmailSafely.mock.calls[0]);
    expect(serialized).toContain('20/09/2099');
    expect(serialized).toContain('21/09/2099');
    expect(serialized).toContain('definitivo');
  });

  it('escapes user-controlled fields in reschedule email HTML', async () => {
    await service.sendAppointmentRescheduledEmail({
      clientEmail: 'client@example.com',
      clientName: '<img src=x onerror=alert(1)>',
      specialistName: '<b>Specialist</b>',
      previousAppointmentDate: new Date('2099-09-20T15:00:00.000Z'),
      appointmentDate: new Date('2099-09-21T16:00:00.000Z'),
      productDetails: '<script>alert(1)</script>',
      processId: 'process-1',
    });

    const htmlBody = sendEmailSafely.mock.calls[0][3];
    expect(htmlBody).toContain('&lt;img');
    expect(htmlBody).toContain('&lt;b&gt;Specialist&lt;/b&gt;');
    expect(htmlBody).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(htmlBody).not.toContain('<img src=x');
    expect(htmlBody).not.toContain('<script>alert(1)</script>');
    // Mesmo cabeçalho e rodapé da marca dos outros e-mails (#277).
    expect(htmlBody).toContain('BMF Lux Brokerage</h1>');
    expect(htmlBody).toContain('Marketplace de Bens de Luxo');
  });

  it('escapes user-controlled fields in process status HTML', async () => {
    await service.sendProcessStatusChangedEmail({
      recipientEmail: 'client@example.com',
      recipientName: '<img src=x onerror=alert(1)>',
      processId: 'process-1',
      previousStatus: 'SCHEDULING',
      currentStatus: 'REJECTED',
      changedByName: '<b>Actor</b>',
      productDetails: '<i>Product</i>',
      reason: '<script>alert(1)</script>',
    });

    const htmlBody = sendEmailSafely.mock.calls[0][3];
    expect(htmlBody).toContain('&lt;img');
    expect(htmlBody).toContain('&lt;b&gt;Actor&lt;/b&gt;');
    expect(htmlBody).toContain('&lt;i&gt;Product&lt;/i&gt;');
    expect(htmlBody).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(htmlBody).not.toContain('<script>alert(1)</script>');
  });
});

describe('NotificationService remetente, links e conteúdo (#277)', () => {
  const originalFrontendUrl = process.env.FRONTEND_URL;

  function build(env: Record<string, string | undefined> = {}) {
    const send = jest.fn().mockResolvedValue({ MessageId: 'm-1' });
    const sesService = { sesClient: { send } } as unknown as SesService;
    const configService = {
      get: jest.fn((key: string, defaultValue?: unknown) => {
        if (key === 'NOTIFICATIONS_ENABLED') return 'true';
        return key in env ? env[key] : defaultValue;
      }),
    } as unknown as ConfigService;
    const service = new NotificationService(sesService, configService);
    // Sem o timer de 5s do timeout, para não deixar handle aberto no Jest.
    jest
      .spyOn(service as any, 'withTimeout')
      .mockImplementation((promise) => promise);
    return { service, send };
  }

  afterEach(() => {
    if (originalFrontendUrl === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = originalFrontendUrl;
  });

  it('envia com noreply@mail.bmfbrokerage.com quando EMAIL_FROM não está definido', async () => {
    const { service, send } = build();
    await service.sendWelcomeEmail({
      email: 'cliente@example.com',
      name: 'Cliente',
      role: 'CUSTOMER',
    });
    expect(send.mock.calls[0][0].input.Source).toBe(
      'noreply@mail.bmfbrokerage.com',
    );
  });

  it('envia com EMAIL_FROM quando definido', async () => {
    const { service, send } = build({
      EMAIL_FROM: 'BMF Lux Brokerage <noreply@mail.bmfbrokerage.com>',
    });
    await service.sendWelcomeEmail({
      email: 'cliente@example.com',
      name: 'Cliente',
      role: 'CUSTOMER',
    });
    expect(send.mock.calls[0][0].input.Source).toBe(
      'BMF Lux Brokerage <noreply@mail.bmfbrokerage.com>',
    );
  });

  it('formata o horário da reunião em America/Sao_Paulo, independente do fuso do servidor', async () => {
    const { service } = build();
    const spy = jest
      .spyOn(service as any, 'sendEmailSafely')
      .mockResolvedValue(undefined);
    const appointmentDate = new Date('2099-09-20T17:00:00.000Z'); // 14:00 BRT

    await service.sendAppointmentConfirmedEmail({
      clientEmail: 'c@example.com',
      clientName: 'C',
      specialistName: 'S',
      appointmentDate,
      productDetails: 'P',
      processId: 'process-1',
    });
    await service.sendMeetingReminderEmail({
      recipientEmail: 'c@example.com',
      recipientName: 'C',
      counterpartName: 'S',
      appointmentDate,
      processId: 'process-1',
    });

    expect(spy).toHaveBeenCalledTimes(2);
    for (const [, , , html, text] of spy.mock.calls) {
      expect(html).toContain('14:00');
      expect(html).not.toContain('17:00');
      expect(`${text}`).not.toContain('17:00');
    }
  });

  it('monta links com FRONTEND_URL normalizado (sem aspas nem barra dupla)', async () => {
    process.env.FRONTEND_URL = '"https://app.example.com/"';
    const { service } = build();
    const spy = jest
      .spyOn(service as any, 'sendEmailSafely')
      .mockResolvedValue(undefined);

    await service.sendAppointmentConfirmedEmail({
      clientEmail: 'c@example.com',
      clientName: 'C',
      specialistName: 'S',
      appointmentDate: new Date('2099-09-20T17:00:00.000Z'),
      productDetails: 'P',
      processId: 'process-1',
    });

    const [, , , html, text] = spy.mock.calls[0];
    expect(html).toContain(
      'href="https://app.example.com/processes/process-1"',
    );
    expect(text).toContain('https://app.example.com/processes/process-1');
    expect(`${html}${text}`).not.toContain('.com//');
  });

  it('boas-vindas do gerente de escritório leva ao dashboard do escritório', async () => {
    process.env.FRONTEND_URL = 'https://app.example.com';
    const { service } = build();
    const spy = jest
      .spyOn(service as any, 'sendEmailSafely')
      .mockResolvedValue(undefined);
    await service.sendWelcomeEmail({
      email: 'office@example.com',
      name: 'Gerente',
      role: 'OFFICE',
    });
    expect(spy.mock.calls[0][3]).toContain(
      'https://app.example.com/office/dashboard',
    );
  });

  it('texto simples da reunião adiantada vai acentuado', async () => {
    const { service } = build();
    const spy = jest
      .spyOn(service as any, 'sendEmailSafely')
      .mockResolvedValue(undefined);

    await service.sendMeetingAdvancedEmail({
      clientEmail: 'x@example.com',
      clientName: 'C',
      specialistName: 'S',
      processId: 'p-1',
      platformMeetingUrl: 'https://app.example.com/processes/p-1/meeting',
    });

    const plainText = spy.mock.calls[0][4] as string;
    expect(plainText).toContain('Reunião Adiantada');
    expect(plainText).toContain('adiantou sua reunião');
    expect(plainText).toContain('começará em breve');
    expect(plainText).not.toMatch(/reuniao|comecara/i);
  });

  it('nenhum e-mail cita a Inteli nem aponta para localhost', async () => {
    process.env.FRONTEND_URL = 'https://app.example.com';
    const { service } = build();
    const spy = jest
      .spyOn(service as any, 'sendEmailSafely')
      .mockResolvedValue(undefined);
    const date = new Date('2099-09-20T17:00:00.000Z');
    const to = 'x@example.com';
    const contractStatus = {
      specialistEmail: to,
      specialistName: 'S',
      clientEmail: to,
      clientName: 'C',
      contractId: 'k-1',
      vehicleDetails: 'P',
    };
    const parties = {
      buyerEmail: to,
      buyerName: 'C',
      sellerEmail: to,
      sellerName: 'S',
    };
    const meeting = {
      clientEmail: to,
      clientName: 'C',
      specialistName: 'S',
      processId: 'p-1',
      platformMeetingUrl: 'https://app.example.com/processes/p-1/meeting',
      consultantEmail: to,
      consultantName: 'K',
    };

    await service.sendWelcomeEmail({ email: to, name: 'C', role: 'CUSTOMER' });
    await service.sendPasswordResetEmail({
      email: to,
      name: 'C',
      resetToken: 't',
      expiresInMinutes: 30,
    });
    await service.sendAdvisorInviteEmail({
      advisorEmail: to,
      customerName: 'C',
      acceptUrl: 'https://app.example.com/advisor/accept?token=t',
    });
    await service.sendAppointmentCreatedEmail({
      specialistEmail: to,
      specialistName: 'S',
      clientName: 'C',
      appointmentDate: date,
      productDetails: 'P',
      processId: 'p-1',
    });
    await service.sendAppointmentConfirmedEmail({
      clientEmail: to,
      clientName: 'C',
      specialistName: 'S',
      appointmentDate: date,
      productDetails: 'P',
      processId: 'p-1',
    });
    await service.sendAppointmentRescheduledEmail({
      clientEmail: to,
      clientName: 'C',
      specialistName: 'S',
      previousAppointmentDate: date,
      appointmentDate: date,
      productDetails: 'P',
      processId: 'p-1',
    });
    await service.sendAppointmentCancelledEmail({
      recipientEmail: to,
      recipientName: 'S',
      cancellerName: 'C',
      wasClient: true,
      appointmentDate: date,
      productDetails: 'P',
    });
    await service.sendMeetingReminderEmail({
      recipientEmail: to,
      recipientName: 'C',
      counterpartName: 'S',
      appointmentDate: date,
      processId: 'p-1',
    });
    await service.sendMeetingStartedEmail(meeting);
    await service.sendMeetingAdvancedEmail(meeting);
    await service.sendProposalReceivedEmail({
      recipientEmail: to,
      recipientName: 'S',
      proposerName: 'C',
      proposedValue: 90,
      originalValue: 100,
      currency: ProductCurrency.BRL,
      processId: 'p-1',
    });
    await service.sendProposalAcceptedEmail({
      proposerEmail: to,
      proposerName: 'C',
      recipientName: 'S',
      acceptedValue: 90,
      currency: ProductCurrency.BRL,
      processId: 'p-1',
    });
    await service.sendProposalRejectedEmail({
      proposerEmail: to,
      proposerName: 'C',
      recipientName: 'S',
      rejectedValue: 90,
      currency: ProductCurrency.BRL,
      processId: 'p-1',
    });
    await service.sendProcessStatusChangedEmail({
      recipientEmail: to,
      recipientName: 'C',
      processId: 'p-1',
      currentStatus: 'NEGOTIATION',
    });
    await service.sendContractGeneratedEmail({
      ...parties,
      contractId: 'k-1',
      vehicleDetails: 'P',
      processId: 'p-1',
    });
    await service.sendContractSentEmail({
      ...parties,
      contractId: 'k-1',
      docusignLink: 'https://demo.docusign.net/x',
    });
    await service.sendContractSignedEmail({
      ...parties,
      contractId: 'k-1',
      vehicleModel: 'P',
      finalPrice: 90,
    });
    await service.sendContractDeclinedEmail(contractStatus);
    await service.sendContractVoidedEmail(contractStatus);
    await service.sendContractTimeoutEmail(contractStatus);

    // 20 chamadas; reunião (2x) e contratos (6x) mandam uma cópia extra.
    expect(spy).toHaveBeenCalledTimes(28);
    for (const [, , subject, html, text] of spy.mock.calls) {
      const content = `${subject}\n${html}\n${text}`;
      expect(content).not.toMatch(/inteli/i);
      expect(content).not.toContain('localhost');
      expect(content).toContain('BMF Lux Brokerage');
    }
  });
});
