import {
  Injectable,
  InternalServerErrorException,
  Logger,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  SESClient,
  SendEmailCommand,
  SendEmailCommandInput,
  SendEmailCommandOutput,
} from '@aws-sdk/client-ses';
import { validateEmail } from '../shared/email-validator';
import {
  EMAIL_FOOTER_TEXT,
  escapeHtml,
  renderInviteEmailHtml,
} from './invite-email.layout';
import { getFrontendUrl } from '../shared/utils/frontend-url';
import {
  resolveEmailCopyTo,
  resolveEmailFrom,
  resolveSesRegion,
  withEmailCopy,
} from './email-sender.config';
import {
  isRetryableSesError,
  sanitizeSubject,
  SesTimeoutError,
  withAbortTimeout,
} from './ses-errors';

type SendResult = { success: boolean; messageId?: string; error?: string };

interface ReferralPayload {
  consultantId: string;
  email: string;
}

@Injectable()
export class SesService {
  private readonly sesClient: SESClient;
  private readonly logger = new Logger(SesService.name);
  private readonly fromEmail: string;
  private readonly copyToEmail?: string;
  private readonly frontendUrl: string;

  private static readonly MAX_ATTEMPTS = 3;
  private static readonly RETRY_DELAYS_MS = [1000, 2000];
  private static readonly SEND_TIMEOUT_MS = 5000;

  constructor(
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
  ) {
    this.sesClient = new SESClient({
      region: resolveSesRegion(this.configService),
      // SES_ACCESS_KEY_ID/SES_SECRET_ACCESS_KEY permitem credenciais próprias
      // do SES quando AWS_* aponta para um storage S3-compatível (ex.: R2),
      // cujas chaves não valem no SES. Sem elas, mantém AWS_*.
      credentials: {
        accessKeyId:
          this.configService.get<string>('SES_ACCESS_KEY_ID') ||
          this.configService.getOrThrow<string>('AWS_ACCESS_KEY_ID'),
        secretAccessKey:
          this.configService.get<string>('SES_SECRET_ACCESS_KEY') ||
          this.configService.getOrThrow<string>('AWS_SECRET_ACCESS_KEY'),
      },
    });

    this.fromEmail = resolveEmailFrom(this.configService);
    this.copyToEmail = resolveEmailCopyTo(this.configService);
    if (!this.copyToEmail) {
      this.logger.warn(
        'EMAIL_COPY_TO ausente ou inválido: e-mails saem SEM cópia para a BMF',
      );
    }
    this.frontendUrl = getFrontendUrl();
  }

  /** Client SES compartilhado (usado pelo NotificationService). */
  getClient(): SESClient {
    return this.sesClient;
  }

  /**
   * Envia com timeout (abortável) e retry com backoff apenas para erros
   * transitórios (throttling, 5xx, rede). Erros permanentes falham na hora.
   * Importante para os jobs de convite em lote, que rodam perto do limite
   * de envios/segundo da conta.
   */
  private async sendWithRetry(
    input: SendEmailCommandInput,
  ): Promise<SendEmailCommandOutput> {
    if (input.Message?.Subject?.Data) {
      input.Message.Subject.Data = sanitizeSubject(input.Message.Subject.Data);
    }
    let lastError: unknown;
    for (let attempt = 1; attempt <= SesService.MAX_ATTEMPTS; attempt++) {
      try {
        return await withAbortTimeout(
          (abortSignal) =>
            this.sesClient.send(new SendEmailCommand(input), { abortSignal }),
          SesService.SEND_TIMEOUT_MS,
        );
      } catch (error) {
        lastError = error;
        // Timeout não é repetido: o SES pode já ter aceitado o envio, e o
        // convite chegaria duplicado.
        if (
          !isRetryableSesError(error) ||
          error instanceof SesTimeoutError ||
          attempt === SesService.MAX_ATTEMPTS
        ) {
          break;
        }
        await this.delay(SesService.RETRY_DELAYS_MS[attempt - 1]);
      }
    }
    throw lastError;
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  /** Valida o destinatário antes de gastar envio no SES (evita bounce). */
  private invalidRecipient(recipientEmail: string): SendResult | null {
    const result = validateEmail(recipientEmail);
    if (result.isValid) return null;
    this.logger.warn(
      `Email validation failed for ${recipientEmail}: ${result.error}`,
    );
    return { success: false, error: result.error ?? 'E-mail inválido' };
  }

  /**
   * Generate a JWT token for referral link
   * @param consultantId - ID of the consultant sending the invitation
   * @param email - Email of the potential client
   * @returns JWT token
   */
  private generateReferralToken(consultantId: string, email: string): string {
    const payload: ReferralPayload = {
      consultantId,
      email,
    };

    // Token expires in 7 days
    return this.jwtService.sign(payload, {
      secret: this.configService.getOrThrow('JWT_SECRET_REFERRAL'),
      expiresIn: '7d',
    });
  }

  /**
   * Send a registration/referral link to a potential client
   * @param recipientEmail - Email address of the potential client
   * @param consultantId - ID of the consultant sending the invitation
   * @param consultantName - Name of the consultant for personalization
   * @returns Object with success status and messageId
   * @throws BadRequestException if email is invalid
   */
  async sendRegistrationEmail(
    recipientEmail: string,
    consultantId: string,
    consultantName: string,
  ): Promise<{ success: boolean; messageId?: string; error?: string }> {
    try {
      // Validate email format before attempting to send (bounce prevention)
      const validationResult = validateEmail(recipientEmail);

      if (!validationResult.isValid) {
        const errorMessage = validationResult.suggestion
          ? `${validationResult.error}. Você quis dizer: ${validationResult.suggestion}?`
          : validationResult.error;

        this.logger.warn(
          `Email validation failed for ${recipientEmail}: ${errorMessage}`,
        );
        throw new BadRequestException(errorMessage);
      }

      // Generate JWT token with consultant ID and email
      const referralToken = this.generateReferralToken(
        consultantId,
        recipientEmail,
      );
      const registrationUrl = `${this.frontendUrl}/register?ref=${referralToken}`;
      const emailParams = {
        Source: this.fromEmail,
        Destination: withEmailCopy(recipientEmail, this.copyToEmail),
        Message: {
          Subject: {
            Data: `Convite para BMF Lux Brokerage - ${consultantName}`,
            Charset: 'UTF-8',
          },
          Body: {
            Html: {
              Data: this.generateRegistrationEmailHtml(
                consultantName,
                registrationUrl,
              ),
              Charset: 'UTF-8',
            },
            Text: {
              Data: this.generateRegistrationEmailText(
                consultantName,
                registrationUrl,
              ),
              Charset: 'UTF-8',
            },
          },
        },
      };

      const response = await this.sendWithRetry(emailParams);

      this.logger.log(
        `Registration email sent to ${recipientEmail} from consultant ${consultantId}`,
      );

      return {
        success: true,
        messageId: response.MessageId,
      };
    } catch (error) {
      // Re-throw BadRequestException (invalid email)
      if (error instanceof BadRequestException) {
        throw error;
      }

      // For SES errors, log and return error instead of throwing
      this.logger.error(
        `Failed to send registration email to ${recipientEmail}`,
        error,
      );

      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Generate HTML version of the registration email
   */
  private generateRegistrationEmailHtml(
    consultantName: string,
    registrationUrl: string,
  ): string {
    const name = escapeHtml(consultantName);
    return renderInviteEmailHtml({
      title: 'Você foi convidado!',
      paragraphs: [
        'Olá,',
        `<strong>${name}</strong> enviou um convite para você se cadastrar na <strong>BMF Lux Brokerage</strong>, a plataforma premium para aquisição de veículos, embarcações e aeronaves de luxo.`,
        'Clique no botão abaixo para criar sua conta e começar a explorar nosso catálogo exclusivo.',
      ],
      highlight: `<strong>Link seguro:</strong> este convite é válido por 7 dias e foi gerado especificamente para você. Ao se cadastrar, você será vinculado automaticamente ao assessor ${name}.`,
      buttonLabel: 'Criar Minha Conta',
      url: registrationUrl,
      notes: ['Se você não solicitou este convite, ignore este e-mail.'],
    });
  }

  /**
   * Generate plain text version of the registration email
   */
  private generateRegistrationEmailText(
    consultantName: string,
    registrationUrl: string,
  ): string {
    return `
BMF Lux Brokerage - Convite para Cadastro

Olá,

${consultantName} enviou um convite para você se cadastrar na BMF Lux Brokerage,
a plataforma premium para aquisição de veículos, embarcações e aeronaves de luxo.

Acesse o link abaixo para criar sua conta:
${registrationUrl}

Link seguro: este convite é válido por 7 dias e foi gerado especificamente
para você. Ao se cadastrar, você será vinculado automaticamente ao assessor
${consultantName}.

Se você não solicitou este convite, ignore este e-mail.

${EMAIL_FOOTER_TEXT}
    `.trim();
  }

  /**
   * Send a consultant invite email from admin/company
   */
  async sendConsultantInviteEmail(
    recipientEmail: string,
    inviteLink: string,
    companyName: string,
  ): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const invalid = this.invalidRecipient(recipientEmail);
    if (invalid) return invalid;

    try {
      const emailParams = {
        Source: this.fromEmail,
        Destination: withEmailCopy(recipientEmail, this.copyToEmail),
        Message: {
          Subject: {
            Data: `Convite para ser Consultor — ${companyName} | BMF Lux Brokerage`,
            Charset: 'UTF-8',
          },
          Body: {
            Html: {
              Data: renderInviteEmailHtml({
                title: 'Você foi convidado como Consultor',
                paragraphs: [
                  'Olá,',
                  `Você recebeu um convite para se cadastrar como <strong>Consultor</strong> na plataforma <strong>BMF Lux Brokerage</strong>, vinculado ao escritório <strong>${escapeHtml(companyName)}</strong>.`,
                  'Clique no botão abaixo para criar sua conta.',
                ],
                buttonLabel: 'Criar Minha Conta',
                url: inviteLink,
                notes: ['Este convite é válido por 7 dias.'],
              }),
              Charset: 'UTF-8',
            },
            Text: {
              Data: `BMF Lux Brokerage — Convite de Consultor\n\nVocê foi convidado como Consultor no escritório ${companyName}.\n\nAcesse: ${inviteLink}\n\nLink válido por 7 dias.\n\n${EMAIL_FOOTER_TEXT}`,
              Charset: 'UTF-8',
            },
          },
        },
      };

      const response = await this.sendWithRetry(emailParams);
      this.logger.log(`Consultant invite email sent to ${recipientEmail}`);
      return { success: true, messageId: response.MessageId };
    } catch (error) {
      this.logger.error(
        `Failed to send consultant invite email to ${recipientEmail}`,
        error,
      );
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Send an office (gerente do escritório) invite email — sent by ADMIN.
   */
  async sendOfficeInviteEmail(
    recipientEmail: string,
    inviteLink: string,
    companyName: string,
  ): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const invalid = this.invalidRecipient(recipientEmail);
    if (invalid) return invalid;

    try {
      const htmlBody = renderInviteEmailHtml({
        title: 'Você foi convidado(a) como Gerente de Escritório',
        paragraphs: [
          'Olá,',
          `Você recebeu um convite para gerenciar o escritório <strong>${escapeHtml(companyName)}</strong> na plataforma <strong>BMF Lux Brokerage</strong>. Como gerente, você poderá convidar e administrar consultores, visualizar clientes e configurar a marca do escritório.`,
          'Clique no botão abaixo para completar seu cadastro.',
        ],
        buttonLabel: 'Criar minha conta de Gerente',
        url: inviteLink,
        notes: [
          'Este convite é válido por 7 dias e foi gerado especificamente para você.',
          'Se você não esperava este convite, ignore esta mensagem.',
        ],
      });
      const textBody = `BMF Lux Brokerage — Convite de Gerente de Escritório\n\nVocê foi convidado(a) para gerenciar o escritório ${companyName}.\n\nAcesse: ${inviteLink}\n\nO link expira em 7 dias.\n\n${EMAIL_FOOTER_TEXT}`;

      const emailParams = {
        Source: this.fromEmail,
        Destination: withEmailCopy(recipientEmail, this.copyToEmail),
        Message: {
          Subject: {
            Data: `Convite para gerenciar ${companyName} — BMF Lux Brokerage`,
            Charset: 'UTF-8',
          },
          Body: {
            Html: { Data: htmlBody, Charset: 'UTF-8' },
            Text: { Data: textBody, Charset: 'UTF-8' },
          },
        },
      };

      const response = await this.sendWithRetry(emailParams);
      this.logger.log(`Office invite email sent to ${recipientEmail}`);
      return { success: true, messageId: response.MessageId };
    } catch (error) {
      this.logger.error(
        `Failed to send office invite email to ${recipientEmail}`,
        error,
      );
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Send a specialist invite email from admin
   */
  async sendSpecialistInviteEmail(
    recipientEmail: string,
    inviteLink: string,
    speciality: 'CAR' | 'BOAT' | 'AIRCRAFT',
  ): Promise<{ success: boolean; messageId?: string; error?: string }> {
    const invalid = this.invalidRecipient(recipientEmail);
    if (invalid) return invalid;

    try {
      const specialityLabels: Record<string, string> = {
        CAR: 'Carros',
        BOAT: 'Embarcações',
        AIRCRAFT: 'Aeronaves',
      };
      const specialityLabel = specialityLabels[speciality] ?? speciality;

      const htmlBody = renderInviteEmailHtml({
        title: 'Você foi convidado(a) para ser Especialista!',
        paragraphs: [
          'Olá,',
          `Você recebeu um convite para se tornar <strong>Especialista em ${specialityLabel}</strong> na plataforma <strong>BMF Lux Brokerage</strong>.`,
          'Clique no botão abaixo para completar seu cadastro.',
        ],
        buttonLabel: 'Criar minha conta de Especialista',
        url: inviteLink,
        notes: [
          'Este convite é válido por 7 dias.',
          'Se você não esperava este convite, ignore esta mensagem.',
        ],
      });
      const textBody = `BMF Lux Brokerage — Convite de Especialista\n\nVocê recebeu um convite para se tornar Especialista em ${specialityLabel} na BMF Lux Brokerage.\n\nAcesse: ${inviteLink}\n\nO link expira em 7 dias.\n\n${EMAIL_FOOTER_TEXT}`;

      const emailParams = {
        Source: this.fromEmail,
        Destination: withEmailCopy(recipientEmail, this.copyToEmail),
        Message: {
          Subject: {
            Data: `Convite para se tornar Especialista na BMF Lux Brokerage`,
            Charset: 'UTF-8',
          },
          Body: {
            Html: { Data: htmlBody, Charset: 'UTF-8' },
            Text: { Data: textBody, Charset: 'UTF-8' },
          },
        },
      };

      const response = await this.sendWithRetry(emailParams);
      this.logger.log(`Specialist invite email sent to ${recipientEmail}`);
      return { success: true, messageId: response.MessageId };
    } catch (error) {
      this.logger.error(
        `Failed to send specialist invite email to ${recipientEmail}`,
        error,
      );
      return {
        success: false,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }
}
