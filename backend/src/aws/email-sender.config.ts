import { ConfigService } from '@nestjs/config';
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
