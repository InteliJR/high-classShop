import { Destination } from '@aws-sdk/client-ses';
import { ConfigService } from '@nestjs/config';
import { validateEmail } from '../shared/email-validator';
import { stripEnvQuotes } from '../shared/utils/frontend-url';

/**
 * Remetente padrão dos e-mails transacionais. No AWS SES (us-east-1 / N. Virginia)
 * a identidade verificada é o domínio `bmfbrokerage.com`. Não use
 * `mail.bmfbrokerage.com` como remetente: ele é o MAIL FROM do SES (recebe os
 * bounces), e a AWS recomenda não enviar a partir dele.
 * Usado apenas quando `EMAIL_FROM` não está definido no ambiente.
 */
export const DEFAULT_EMAIL_FROM = 'noreply@bmfbrokerage.com';

/** Região onde o domínio de envio está verificado no SES. */
export const DEFAULT_SES_REGION = 'us-east-1';

type EnvReader = Pick<ConfigService, 'get'>;

function readEnv(config: EnvReader, key: string): string | undefined {
  const raw = config.get<string>(key);
  if (typeof raw !== 'string') return undefined;
  const value = stripEnvQuotes(raw);
  return value || undefined;
}

/** Remetente (`Source` do SES): `EMAIL_FROM` ou o padrão verificado. */
export function resolveEmailFrom(config: EnvReader): string {
  return readEnv(config, 'EMAIL_FROM') ?? DEFAULT_EMAIL_FROM;
}

/**
 * Caixa da BMF que recebe cópia dos e-mails enviados (`EMAIL_COPY_TO`). Fica
 * só no ambiente porque é o endereço de uma pessoa e o repositório é público.
 * Valor malformado é ignorado: o SES recusaria a mensagem inteira por causa dele.
 */
export function resolveEmailCopyTo(config: EnvReader): string | undefined {
  const copyTo = readEnv(config, 'EMAIL_COPY_TO');
  return copyTo && validateEmail(copyTo).isValid ? copyTo : undefined;
}

/**
 * Acrescenta a cópia oculta da BMF (o destinatário não vê). Todo envio pelo SES
 * deve passar por aqui. Única exceção à cópia: recuperação de senha, porque o
 * link dá acesso à conta (ver NotificationService.sendEmailSafely).
 */
export function withEmailCopy(to: string, copyTo?: string): Destination {
  const needsCopy = copyTo && to.trim().toLowerCase() !== copyTo.toLowerCase();
  return {
    ToAddresses: [to],
    ...(needsCopy ? { BccAddresses: [copyTo] } : {}),
  };
}

/**
 * Região do SES: `SES_REGION` (opcional) > `AWS_REGION` > us-east-1.
 * `SES_REGION` existe para quando o S3 roda em outra região/provedor (ex.: R2
 * com `AWS_REGION=auto`) e o SES precisa continuar em us-east-1.
 */
export function resolveSesRegion(config: EnvReader): string {
  return (
    readEnv(config, 'SES_REGION') ??
    readEnv(config, 'AWS_REGION') ??
    DEFAULT_SES_REGION
  );
}
