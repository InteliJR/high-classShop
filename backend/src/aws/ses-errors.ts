/**
 * Classificação de erros do AWS SES, compartilhada por SesService e
 * NotificationService.
 */

/** Erros que não se resolvem com retry. */
export const NON_RETRYABLE_SES_ERRORS = new Set([
  'MessageRejected',
  'InvalidParameterValue',
  'ValidationError',
  'MailFromDomainNotVerifiedException',
  'ConfigurationSetDoesNotExistException',
  'AccountSendingPausedException',
  'InvalidClientTokenId',
  'UnrecognizedClientException',
  'SignatureDoesNotMatch',
  'AccessDenied',
  'AccessDeniedException',
]);

/**
 * Subconjunto dos permanentes que é específico da mensagem (parâmetro
 * inválido). Não deve abrir circuit breaker, senão uma única mensagem ruim
 * bloqueia todos os e-mails. MessageRejected fica de fora: fora do sandbox ele
 * aparece sobretudo quando o remetente perde a verificação, um problema que
 * afeta todos os envios.
 */
export const RECIPIENT_SCOPED_SES_ERRORS = new Set([
  'InvalidParameterValue',
  'ValidationError',
]);

export function isRetryableSesError(error: unknown): boolean {
  const name = error instanceof Error ? error.name : '';
  return !NON_RETRYABLE_SES_ERRORS.has(name);
}

/**
 * Assunto é um header: CR/LF vindos de nomes de usuário quebram o envio
 * (InvalidParameterValue) ou permitem header injection.
 */
export function sanitizeSubject(subject: string): string {
  return subject.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Timeout do envio. O SES pode ter aceitado a mensagem antes do abort, então
 * repetir o envio pode duplicar o e-mail.
 */
export class SesTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`Timeout after ${timeoutMs}ms`);
    this.name = 'SesTimeoutError';
  }
}

/** Executa `run` com timeout que de fato aborta a requisição HTTP. */
export async function withAbortTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      run(controller.signal),
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new SesTimeoutError(timeoutMs));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
