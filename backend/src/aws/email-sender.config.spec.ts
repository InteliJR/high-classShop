import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  DEFAULT_EMAIL_FROM,
  resolveEmailCopyTo,
  resolveEmailFrom,
  resolveSesRegion,
  withEmailCopy,
} from './email-sender.config';
import { SesService } from './ses.service';
import { EMAIL_FOOTER_TEXT } from './invite-email.layout';

function configWith(env: Record<string, string | undefined>) {
  return {
    get: jest.fn((key: string, defaultValue?: unknown) =>
      key in env ? env[key] : defaultValue,
    ),
    getOrThrow: jest.fn((key: string) => {
      const value = env[key];
      if (value === undefined) throw new Error(`missing ${key}`);
      return value;
    }),
  } as unknown as ConfigService;
}

describe('email-sender.config', () => {
  it('o remetente padrão é do domínio verificado no SES', () => {
    expect(DEFAULT_EMAIL_FROM).toBe('noreply@bmfbrokerage.com');
  });

  describe('resolveEmailFrom', () => {
    it('usa o padrão quando EMAIL_FROM não está definido', () => {
      expect(resolveEmailFrom(configWith({}))).toBe(DEFAULT_EMAIL_FROM);
    });

    it('usa o padrão quando EMAIL_FROM está vazio ou só com espaços', () => {
      expect(resolveEmailFrom(configWith({ EMAIL_FROM: '' }))).toBe(
        DEFAULT_EMAIL_FROM,
      );
      expect(resolveEmailFrom(configWith({ EMAIL_FROM: '   ' }))).toBe(
        DEFAULT_EMAIL_FROM,
      );
    });

    it('usa EMAIL_FROM quando definido', () => {
      expect(
        resolveEmailFrom(
          configWith({ EMAIL_FROM: 'contato@bmfbrokerage.com' }),
        ),
      ).toBe('contato@bmfbrokerage.com');
    });

    it('remove aspas literais e preserva nome de exibição', () => {
      expect(
        resolveEmailFrom(
          configWith({
            EMAIL_FROM: '"BMF Lux Brokerage <noreply@bmfbrokerage.com>"',
          }),
        ),
      ).toBe('BMF Lux Brokerage <noreply@bmfbrokerage.com>');
    });
  });

  describe('cópia para a BMF', () => {
    it('vai para EMAIL_COPY_TO', () => {
      expect(
        resolveEmailCopyTo(configWith({ EMAIL_COPY_TO: 'copia@example.com' })),
      ).toBe('copia@example.com');
    });

    it('sem EMAIL_COPY_TO válido, o e-mail sai sem cópia em vez de falhar', () => {
      for (const env of [{}, { EMAIL_COPY_TO: 'nao-e-email' }]) {
        const copyTo = resolveEmailCopyTo(configWith(env));
        expect(withEmailCopy('cliente@example.com', copyTo)).toEqual({
          ToAddresses: ['cliente@example.com'],
        });
      }
    });

    it('não duplica quando o destinatário já é a caixa da cópia', () => {
      expect(withEmailCopy('Bmf@Example.com', 'bmf@example.com')).toEqual({
        ToAddresses: ['Bmf@Example.com'],
      });
    });
  });

  describe('resolveSesRegion', () => {
    it('prioriza SES_REGION, depois AWS_REGION, depois us-east-1', () => {
      expect(
        resolveSesRegion(
          configWith({ SES_REGION: 'us-east-1', AWS_REGION: 'auto' }),
        ),
      ).toBe('us-east-1');
      expect(resolveSesRegion(configWith({ AWS_REGION: 'sa-east-1' }))).toBe(
        'sa-east-1',
      );
      expect(resolveSesRegion(configWith({}))).toBe('us-east-1');
    });
  });
});

describe('SesService remetente', () => {
  const baseEnv = {
    AWS_REGION: 'us-east-1',
    AWS_ACCESS_KEY_ID: 'test',
    AWS_SECRET_ACCESS_KEY: 'test',
  };

  async function sourceOfInvite(env: Record<string, string | undefined>) {
    const service = new SesService(configWith(env), new JwtService({}));
    const send = jest.fn().mockResolvedValue({ MessageId: 'm-1' });
    (service as any).sesClient = { send };
    await service.sendSpecialistInviteEmail(
      'especialista@example.com',
      'https://app.example.com/register-specialist?invite=t',
      'CAR',
    );
    return send.mock.calls[0][0].input.Source as string;
  }

  it('envia com o remetente padrão quando EMAIL_FROM não está definido', async () => {
    await expect(sourceOfInvite(baseEnv)).resolves.toBe(DEFAULT_EMAIL_FROM);
  });

  it('envia com EMAIL_FROM quando definido', async () => {
    await expect(
      sourceOfInvite({ ...baseEnv, EMAIL_FROM: 'outro@bmfbrokerage.com' }),
    ).resolves.toBe('outro@bmfbrokerage.com');
  });

  it('todo convite sai com cópia oculta para a BMF', async () => {
    const service = new SesService(
      configWith({
        ...baseEnv,
        JWT_SECRET_REFERRAL: 'segredo',
        EMAIL_COPY_TO: 'copia@example.com',
      }),
      new JwtService({}),
    );
    const send = jest.fn().mockResolvedValue({ MessageId: 'm-1' });
    (service as any).sesClient = { send };
    const to = 'convidado@example.com';
    const link = 'https://app.example.com/convite';
    await service.sendRegistrationEmail(to, 'c-1', 'Consultor');
    await service.sendConsultantInviteEmail(to, link, 'Escritório');
    await service.sendOfficeInviteEmail(to, link, 'Escritório');
    await service.sendSpecialistInviteEmail(to, link, 'CAR');

    expect(send.mock.calls.map(([c]) => c.input.Destination)).toEqual(
      Array(4).fill({ ToAddresses: [to], BccAddresses: ['copia@example.com'] }),
    );
  });

  it('nenhum template de convite cita a Inteli', async () => {
    const service = new SesService(
      configWith({ ...baseEnv, JWT_SECRET_REFERRAL: 'segredo' }),
      new JwtService({}),
    );
    const send = jest.fn().mockResolvedValue({ MessageId: 'm-1' });
    (service as any).sesClient = { send };
    await service.sendRegistrationEmail('a@example.com', 'c-1', 'Consultor');
    await service.sendConsultantInviteEmail('a@example.com', 'https://x', 'E');
    await service.sendOfficeInviteEmail('a@example.com', 'https://x', 'E');
    await service.sendSpecialistInviteEmail(
      'a@example.com',
      'https://x',
      'BOAT',
    );

    expect(send).toHaveBeenCalledTimes(4);
    for (const [command] of send.mock.calls) {
      const serialized = JSON.stringify(command.input);
      expect(serialized).not.toMatch(/inteli/i);
    }
  });

  it('todos os convites usam o layout padrão dos e-mails, sem emoji', async () => {
    const service = new SesService(
      configWith({ ...baseEnv, JWT_SECRET_REFERRAL: 'segredo' }),
      new JwtService({}),
    );
    const send = jest.fn().mockResolvedValue({ MessageId: 'm-1' });
    (service as any).sesClient = { send };
    await service.sendRegistrationEmail('a@example.com', 'c-1', 'Consultor');
    await service.sendConsultantInviteEmail('a@example.com', 'https://x', 'E');
    await service.sendOfficeInviteEmail('a@example.com', 'https://x', 'E');
    await service.sendSpecialistInviteEmail(
      'a@example.com',
      'https://x',
      'BOAT',
    );

    expect(send).toHaveBeenCalledTimes(4);
    for (const [command] of send.mock.calls) {
      const html: string = command.input.Message.Body.Html.Data;
      const text: string = command.input.Message.Body.Text.Data;
      expect(html).toContain('background-color: #1e293b');
      expect(html).toContain(
        'BMF Lux Brokerage &mdash; Marketplace de Bens de Luxo',
      );
      expect(html).not.toMatch(/#1a1a1a|#007bff/i);
      expect(text).toContain(EMAIL_FOOTER_TEXT);
      expect(html + text).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });

  it('escapa o nome do escritório no HTML do convite', async () => {
    const service = new SesService(configWith(baseEnv), new JwtService({}));
    const send = jest.fn().mockResolvedValue({ MessageId: 'm-1' });
    (service as any).sesClient = { send };
    await service.sendOfficeInviteEmail(
      'a@example.com',
      'https://x',
      '<b>Escritório</b>',
    );

    const html: string = send.mock.calls[0][0].input.Message.Body.Html.Data;
    expect(html).toContain('&lt;b&gt;Escritório&lt;/b&gt;');
    expect(html).not.toContain('<b>Escritório</b>');
  });
});
