/**
 * Dispara TODOS os e-mails transacionais da plataforma com dados fictícios
 * para um destinatário, usando o SES real configurado no ambiente (issue #277).
 *
 * Uso (a partir de backend/):
 *   npm run email:test -- destinatario@exemplo.com            # envia de verdade
 *   npm run email:test -- destinatario@exemplo.com --dry-run  # só renderiza
 *   npm run email:test -- destinatario@exemplo.com --only=welcome,password-reset
 *   npm run email:test -- destinatario@exemplo.com --dry-run --out=/tmp/emails
 *   npm run email:test -- --list                              # chaves e gatilhos
 *
 * --out=<pasta> salva o HTML e o texto de cada mensagem (útil para revisar sem
 * enviar). Sai com código 1 se alguma mensagem falhar.
 *
 * - Não acessa o banco: monta SesService/NotificationService à mão, sem Nest/Prisma.
 * - Envia em sequência e imprime sucesso/falha de cada mensagem (MessageId do SES).
 * - Carrega backend/.env se existir, sem sobrescrever variáveis já definidas
 *   (em produção, rode com as variáveis do ambiente, ex.: `railway run ...`).
 * - Variáveis usadas: AWS_REGION (ou SES_REGION), AWS_ACCESS_KEY_ID,
 *   AWS_SECRET_ACCESS_KEY, EMAIL_FROM, EMAIL_COPY_TO, FRONTEND_URL.
 * - Com EMAIL_COPY_TO definido, cada mensagem também vai em cópia oculta para a
 *   BMF, como em produção (exceto convites e recuperação de senha).
 * - Os tokens nos links (convite, recuperação de senha, assessor) são falsos ou
 *   assinados com um segredo descartável: não funcionam na plataforma real.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { randomBytes } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { SendEmailCommandInput } from '@aws-sdk/client-ses';
import { resolveSesRegion } from 'src/aws/email-sender.config';
import { SesService } from 'src/aws/ses.service';
import { NotificationService } from 'src/features/notifications/notification.service';
import { validateEmail } from 'src/shared/email-validator';
import { getFrontendUrl } from 'src/shared/utils/frontend-url';

type Sent = {
  source?: string;
  to?: string[];
  copy?: string[];
  subject?: string;
  html?: string;
  text?: string;
  ok: boolean;
  messageId?: string;
  error?: string;
};

type EmailCase = {
  key: string;
  label: string;
  trigger: string;
  run: () => Promise<unknown>;
};

const DEFAULT_ENV_FILE = resolve(__dirname, '..', '.env');

function parseArgs(argv: string[]) {
  const flags = argv.filter((a) => a.startsWith('--'));
  const positional = argv.filter((a) => !a.startsWith('--'));
  const only = flags
    .find((f) => f.startsWith('--only='))
    ?.slice('--only='.length)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    recipient: positional[0],
    dryRun: flags.includes('--dry-run'),
    list: flags.includes('--list'),
    outDir: flags.find((f) => f.startsWith('--out='))?.slice('--out='.length),
    only,
  };
}

/**
 * ConfigService mínimo lendo process.env, com overrides do script:
 * - NOTIFICATIONS_ENABLED forçado em 'true' (o teste é explícito);
 * - JWT_SECRET_REFERRAL descartável, para o link de convite não ser válido;
 * - no dry-run, credenciais AWS falsas se não houver (nada é enviado).
 */
function buildConfig(dryRun: boolean): ConfigService {
  const overrides: Record<string, string> = {
    NOTIFICATIONS_ENABLED: 'true',
    JWT_SECRET_REFERRAL: randomBytes(32).toString('hex'),
  };
  if (dryRun) {
    overrides.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID || 'dry-run';
    overrides.AWS_SECRET_ACCESS_KEY =
      process.env.AWS_SECRET_ACCESS_KEY || 'dry-run';
  }
  const read = (key: string) => overrides[key] ?? process.env[key];
  return {
    get: (key: string, defaultValue?: unknown) => read(key) ?? defaultValue,
    getOrThrow: (key: string) => {
      const value = read(key);
      if (value === undefined || value === '') {
        throw new Error(`Variável de ambiente obrigatória ausente: ${key}`);
      }
      return value;
    },
  } as unknown as ConfigService;
}

/** Envolve o SESClient para registrar cada envio (ou só capturar no dry-run). */
function instrumentSesClient(
  ses: SesService,
  dryRun: boolean,
  record: (s: Sent) => void,
) {
  const realClient = (ses as any).sesClient;
  const wrapper = {
    send: async (
      command: { input: SendEmailCommandInput },
      options?: { abortSignal?: AbortSignal },
    ) => {
      const input = command.input;
      const base = {
        source: input.Source,
        to: input.Destination?.ToAddresses,
        copy: input.Destination?.BccAddresses,
        subject: input.Message?.Subject?.Data,
        html: input.Message?.Body?.Html?.Data,
        text: input.Message?.Body?.Text?.Data,
      };
      if (dryRun) {
        const messageId = `dry-run-${randomBytes(4).toString('hex')}`;
        record({ ...base, ok: true, messageId });
        return { MessageId: messageId };
      }
      try {
        const result = await realClient.send(command, options);
        record({ ...base, ok: true, messageId: result.MessageId });
        return result;
      } catch (error) {
        record({
          ...base,
          ok: false,
          error:
            error instanceof Error
              ? `${error.name}: ${error.message}`
              : String(error),
        });
        throw error;
      }
    },
  };
  (ses as any).sesClient = wrapper;
}

function buildCases(
  to: string,
  ses: SesService,
  notifications: NotificationService,
): EmailCase[] {
  const frontendUrl = getFrontendUrl();
  const processId = '00000000-0000-4000-8000-000000000277';
  const contractId = '00000000-0000-4000-8000-0000000c0277';
  const meetingUrl = `${frontendUrl}/processes/${processId}/meeting`;
  const inTwoDays = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
  inTwoDays.setUTCHours(17, 0, 0, 0); // 14:00 em Brasília
  const previousDate = new Date(inTwoDays.getTime() - 24 * 60 * 60 * 1000);
  const in15Min = new Date(Date.now() + 15 * 60 * 1000);
  const product = 'Porsche 911 Carrera S 2024 (exemplo)';
  const client = 'Cliente Exemplo';
  const specialist = 'Especialista Exemplo';
  const consultant = 'Consultor Exemplo';
  const contractStatus = {
    specialistEmail: to,
    specialistName: specialist,
    clientEmail: to,
    clientName: client,
    declinedBy: client,
    contractId,
    vehicleDetails: product,
  };
  const parties = {
    buyerEmail: to,
    buyerName: client,
    sellerEmail: to,
    sellerName: specialist,
  };

  return [
    {
      key: 'welcome',
      label: 'Boas-vindas',
      trigger:
        'cadastro concluído (auth/register, criação de consultor/especialista)',
      run: () =>
        notifications.sendWelcomeEmail({
          email: to,
          name: 'Cliente',
          surname: 'Exemplo',
          role: 'CUSTOMER',
        }),
    },
    {
      key: 'password-reset',
      label: 'Recuperação de senha',
      trigger: 'POST /auth/forgot-password',
      run: () =>
        notifications.sendPasswordResetEmail({
          email: to,
          name: client,
          resetToken: 'token-de-teste-invalido',
          expiresInMinutes: 30,
        }),
    },
    {
      key: 'client-invite',
      label: 'Convite de cliente (pelo consultor)',
      trigger: 'consultor convida cliente (individual ou em lote)',
      run: () =>
        ses.sendRegistrationEmail(to, 'consultor-de-teste', consultant),
    },
    {
      key: 'consultant-invite',
      label: 'Convite de consultor',
      trigger: 'admin/escritório convida consultor',
      run: () =>
        ses.sendConsultantInviteEmail(
          to,
          `${frontendUrl}/register-consultant?invite=token-de-teste-invalido`,
          'Escritório Exemplo',
        ),
    },
    {
      key: 'office-invite',
      label: 'Convite de gerente de escritório',
      trigger: 'admin convida gerente de escritório',
      run: () =>
        ses.sendOfficeInviteEmail(
          to,
          `${frontendUrl}/register-office?invite=token-de-teste-invalido`,
          'Escritório Exemplo',
        ),
    },
    {
      key: 'specialist-invite',
      label: 'Convite de especialista',
      trigger: 'admin convida especialista',
      run: () =>
        ses.sendSpecialistInviteEmail(
          to,
          `${frontendUrl}/register-specialist?invite=token-de-teste-invalido`,
          'CAR',
        ),
    },
    {
      key: 'advisor-invite',
      label: 'Convite de assessor',
      trigger: 'cliente convida assessor pessoal',
      run: () =>
        notifications.sendAdvisorInviteEmail({
          advisorEmail: to,
          customerName: client,
          acceptUrl: `${frontendUrl}/advisor/accept?token=token-de-teste-invalido`,
        }),
    },
    {
      key: 'appointment-created',
      label: 'Agendamento criado (para o especialista)',
      trigger:
        'NENHUM no fluxo atual (template sem chamada desde o fluxo pendente por e-mail/Calendly)',
      run: () =>
        notifications.sendAppointmentCreatedEmail({
          specialistEmail: to,
          specialistName: specialist,
          clientName: client,
          appointmentDate: inTwoDays,
          productDetails: product,
          processId,
        }),
    },
    {
      key: 'appointment-confirmed',
      label: 'Agendamento confirmado',
      trigger: 'especialista confirma a reunião',
      run: () =>
        notifications.sendAppointmentConfirmedEmail({
          clientEmail: to,
          clientName: client,
          specialistName: specialist,
          appointmentDate: inTwoDays,
          productDetails: product,
          processId,
        }),
    },
    {
      key: 'appointment-rescheduled',
      label: 'Agendamento remarcado',
      trigger: 'especialista altera o horário da reunião',
      run: () =>
        notifications.sendAppointmentRescheduledEmail({
          clientEmail: to,
          clientName: client,
          specialistName: specialist,
          previousAppointmentDate: previousDate,
          appointmentDate: inTwoDays,
          productDetails: product,
          processId,
        }),
    },
    {
      key: 'appointment-cancelled',
      label: 'Agendamento cancelado',
      trigger: 'cliente ou especialista cancela o agendamento',
      run: () =>
        notifications.sendAppointmentCancelledEmail({
          recipientEmail: to,
          recipientName: specialist,
          cancellerName: client,
          wasClient: true,
          appointmentDate: inTwoDays,
          productDetails: product,
        }),
    },
    {
      key: 'meeting-reminder-15',
      label: 'Lembrete de reunião (15 min)',
      trigger: 'job de lembrete, 15 min antes',
      run: () =>
        notifications.sendMeetingReminderEmail({
          recipientEmail: to,
          recipientName: client,
          counterpartName: specialist,
          appointmentDate: in15Min,
          processId,
        }),
    },
    {
      key: 'meeting-reminder-now',
      label: 'Lembrete de reunião (começando agora)',
      trigger: 'job de lembrete, no horário',
      run: () =>
        notifications.sendMeetingReminderEmail({
          recipientEmail: to,
          recipientName: client,
          counterpartName: specialist,
          appointmentDate: new Date(),
          processId,
          isStartingNow: true,
        }),
    },
    {
      key: 'meeting-started',
      label: 'Reunião iniciada (cliente + cópia ao consultor)',
      trigger: 'especialista inicia a reunião no horário',
      run: () =>
        notifications.sendMeetingStartedEmail({
          clientEmail: to,
          clientName: client,
          specialistName: specialist,
          processId,
          platformMeetingUrl: meetingUrl,
          consultantEmail: to,
          consultantName: consultant,
        }),
    },
    {
      key: 'meeting-advanced',
      label: 'Reunião adiantada (cliente + cópia ao consultor)',
      trigger: 'especialista inicia a reunião antes do horário',
      run: () =>
        notifications.sendMeetingAdvancedEmail({
          clientEmail: to,
          clientName: client,
          specialistName: specialist,
          processId,
          platformMeetingUrl: meetingUrl,
          consultantEmail: to,
          consultantName: consultant,
        }),
    },
    {
      key: 'proposal-received',
      label: 'Proposta recebida',
      trigger: 'proposta ou contraproposta criada',
      run: () =>
        notifications.sendProposalReceivedEmail({
          recipientEmail: to,
          recipientName: specialist,
          proposerName: client,
          proposedValue: 950000,
          originalValue: 1000000,
          currency: 'BRL',
          message: 'Mensagem de exemplo enviada junto com a proposta.',
          processId,
        }),
    },
    {
      key: 'proposal-accepted',
      label: 'Proposta aceita',
      trigger: 'proposta aceita pela outra parte',
      run: () =>
        notifications.sendProposalAcceptedEmail({
          proposerEmail: to,
          proposerName: client,
          recipientName: specialist,
          acceptedValue: 950000,
          currency: 'BRL',
          processId,
        }),
    },
    {
      key: 'proposal-rejected',
      label: 'Proposta não aceita',
      trigger: 'proposta recusada pela outra parte',
      run: () =>
        notifications.sendProposalRejectedEmail({
          proposerEmail: to,
          proposerName: client,
          recipientName: specialist,
          rejectedValue: 800000,
          currency: 'BRL',
          processId,
        }),
    },
    {
      key: 'process-status',
      label: 'Atualização de status do processo',
      trigger: 'mudança de etapa do processo (reunião, proposta, rejeição)',
      run: () =>
        notifications.sendProcessStatusChangedEmail({
          recipientEmail: to,
          recipientName: client,
          processId,
          previousStatus: 'SCHEDULING',
          currentStatus: 'NEGOTIATION',
          changedByName: specialist,
          productDetails: product,
        }),
    },
    {
      key: 'contract-generated',
      label: 'Contrato gerado (comprador + vendedor)',
      trigger: 'especialista gera o contrato',
      run: () =>
        notifications.sendContractGeneratedEmail({
          ...parties,
          contractId,
          vehicleDetails: product,
          processId,
        }),
    },
    {
      key: 'contract-sent',
      label: 'Contrato enviado para assinatura (comprador + vendedor)',
      trigger: 'webhook DocuSign: envelope SENT',
      run: () =>
        notifications.sendContractSentEmail({
          ...parties,
          contractId,
          docusignLink: 'https://demo.docusign.net/exemplo-de-link',
        }),
    },
    {
      key: 'contract-signed',
      label: 'Contrato assinado (comprador + vendedor)',
      trigger: 'webhook DocuSign: envelope COMPLETED',
      run: () =>
        notifications.sendContractSignedEmail({
          ...parties,
          contractId,
          vehicleModel: product,
          finalPrice: 950000,
        }),
    },
    {
      key: 'contract-declined',
      label: 'Contrato recusado (especialista + cliente)',
      trigger: 'webhook DocuSign: envelope DECLINED',
      run: () => notifications.sendContractDeclinedEmail(contractStatus),
    },
    {
      key: 'contract-voided',
      label: 'Contrato anulado (especialista + cliente)',
      trigger: 'webhook DocuSign: envelope VOIDED',
      run: () => notifications.sendContractVoidedEmail(contractStatus),
    },
    {
      key: 'contract-timeout',
      label: 'Contrato expirado (especialista + cliente)',
      trigger: 'webhook DocuSign: envelope expirado',
      run: () => notifications.sendContractTimeoutEmail(contractStatus),
    },
  ];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (existsSync(DEFAULT_ENV_FILE)) loadEnvFile(DEFAULT_ENV_FILE);
  // Só avisos dos serviços; o resultado de cada envio é impresso pelo script.
  Logger.overrideLogger(['warn']);

  const args = parseArgs(process.argv.slice(2));
  if (!args.recipient && !args.list) {
    console.error(
      'Uso: npm run email:test -- <destinatario@email> [--dry-run] [--only=chave1,chave2] [--out=pasta] [--list]',
    );
    process.exit(2);
  }
  const recipient = args.recipient ?? 'listagem@example.com';
  const validation = validateEmail(recipient);
  if (!validation.isValid) {
    console.error(`Destinatário inválido: ${validation.error}`);
    process.exit(2);
  }

  const config = buildConfig(args.dryRun || args.list);
  const ses = new SesService(config, new JwtService({}));
  const sent: Sent[] = [];
  instrumentSesClient(ses, args.dryRun || args.list, (s) => sent.push(s));
  const notifications = new NotificationService(ses, config);
  // Sem retry: cada mensagem é tentada uma vez e o erro do SES aparece direto
  // (uma falha transitória pode ser reenviada com --only=<chave>).
  (notifications as any).MAX_RETRIES = 1;

  let cases = buildCases(recipient, ses, notifications);
  if (args.list) {
    for (const c of cases) {
      console.log(
        `${c.key.padEnd(24)} ${c.label}\n${''.padEnd(24)} gatilho: ${c.trigger}`,
      );
    }
    return;
  }
  if (args.only?.length) {
    const unknown = args.only.filter((k) => !cases.some((c) => c.key === k));
    if (unknown.length) {
      console.error(
        `Chaves desconhecidas em --only: ${unknown.join(', ')} (veja --list)`,
      );
      process.exit(2);
    }
    cases = cases.filter((c) => args.only!.includes(c.key));
  }

  console.log(
    [
      `Modo:          ${args.dryRun ? 'DRY-RUN (nada é enviado)' : 'ENVIO REAL via SES'}`,
      `Destinatário:  ${recipient}`,
      `Remetente:     ${(ses as any).fromEmail}`,
      `Região SES:    ${resolveSesRegion(config)}`,
      `FRONTEND_URL:  ${getFrontendUrl()}`,
      `Templates:     ${cases.length}`,
      ...(args.outDir ? [`HTML salvo em: ${resolve(args.outDir)}`] : []),
      '',
    ].join('\n'),
  );

  if (args.outDir) mkdirSync(args.outDir, { recursive: true });
  let failures = 0;
  let total = 0;
  for (const [index, emailCase] of cases.entries()) {
    // Cada template começa com o circuit breaker zerado, para uma falha não
    // bloquear silenciosamente os seguintes.
    (notifications as any).failureCount = 0;
    const before = sent.length;
    try {
      const result = (await emailCase.run()) as
        | { success?: boolean; error?: string }
        | undefined;
      if (result && result.success === false && sent.length === before) {
        sent.push({ ok: false, error: result.error ?? 'falha sem detalhe' });
      }
    } catch (error) {
      sent.push({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const attempts = sent.slice(before);
    if (attempts.length === 0) {
      attempts.push({
        ok: false,
        error: 'nenhuma chamada ao SES (e-mail bloqueado antes do envio)',
      });
    }

    const prefix = `[${String(index + 1).padStart(2, '0')}/${cases.length}] ${emailCase.key}`;
    for (const [n, message] of attempts.entries()) {
      total++;
      if (args.outDir && message.html) {
        const base = join(
          args.outDir,
          `${String(index + 1).padStart(2, '0')}-${emailCase.key}-${n + 1}`,
        );
        writeFileSync(`${base}.html`, message.html);
        writeFileSync(`${base}.txt`, message.text ?? '');
      }
      if (!message.ok) failures++;
      const status = message.ok ? 'OK  ' : 'FAIL';
      console.log(
        `${status} ${prefix} — "${message.subject ?? '?'}" de ${message.source ?? '?'}, cópia: ${message.copy?.join(', ') ?? 'nenhuma'}` +
          (message.ok
            ? ` (MessageId ${message.messageId})`
            : ` — ${message.error}`),
      );
    }
    if (!args.dryRun && index < cases.length - 1) await sleep(1000);
  }

  console.log(
    `\n${total - failures}/${total} mensagens ${args.dryRun ? 'renderizadas' : 'aceitas pelo SES'}; ${failures} falha(s).`,
  );
  if (!args.dryRun && failures === 0) {
    console.log(
      'Confira a caixa de entrada (e a pasta de spam) do destinatário: remetente, conteúdo e links.',
    );
  }
  process.exitCode = failures ? 1 : 0;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
