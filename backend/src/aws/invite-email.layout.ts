/**
 * Layout dos e-mails de convite (cliente, consultor, gerente de escritório,
 * especialista e assessor). Segue o padrão visual dos demais e-mails
 * transacionais em `notification.service.ts`: cabeçalho e botão `#1e293b`,
 * corpo branco e rodapé "BMF Lux Brokerage — Marketplace de Bens de Luxo".
 */

export const EMAIL_FOOTER_TEXT =
  'BMF Lux Brokerage — Marketplace de Bens de Luxo';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export interface InviteEmailContent {
  /** Título do corpo (texto simples, será escapado). */
  title: string;
  /** Parágrafos do corpo em HTML. Dados de usuário já devem vir escapados. */
  paragraphs: string[];
  /** Destaque opcional em caixa com borda lateral (HTML, já escapado). */
  highlight?: string;
  buttonLabel: string;
  url: string;
  /** Observações em letra menor abaixo do link (texto simples). */
  notes: string[];
}

export function renderInviteEmailHtml(content: InviteEmailContent): string {
  const url = escapeHtml(content.url);
  const paragraphs = content.paragraphs
    .map(
      (html) =>
        `<p style="font-size: 16px; color: #334155; line-height: 1.6;">${html}</p>`,
    )
    .join('\n          ');
  const highlight = content.highlight
    ? `<div style="background-color: #f8fafc; border-left: 4px solid #1e293b; border-radius: 4px; padding: 16px 20px; margin: 24px 0; font-size: 14px; color: #475569;">${content.highlight}</div>`
    : '';
  const notes = content.notes
    .map(
      (note) =>
        `<p style="margin: 4px 0; font-size: 13px; color: #64748b;">${escapeHtml(note)}</p>`,
    )
    .join('\n          ');

  return `<!DOCTYPE html>
      <html lang="pt-BR">
      <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
      </head>
      <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; background-color: #f5f5f5;">
        <div style="background-color: #1e293b; color: #fff; padding: 30px; text-align: center;">
          <h1 style="margin: 0; font-size: 24px; font-weight: 600; letter-spacing: 0.5px;">BMF Lux Brokerage</h1>
        </div>
        <div style="padding: 40px 30px; background-color: #ffffff;">
          <h2 style="color: #1e293b; margin-top: 0;">${escapeHtml(content.title)}</h2>
          ${paragraphs}
          ${highlight}
          <div style="text-align: center; margin: 30px 0;">
            <a href="${url}"
               style="display: inline-block; background-color: #1e293b; color: #fff;
                      padding: 14px 32px; text-decoration: none; border-radius: 6px;
                      font-weight: 600; font-size: 16px;">
              ${escapeHtml(content.buttonLabel)}
            </a>
          </div>
          <p style="font-size: 13px; color: #64748b;">
            Se o botão não funcionar, copie e cole este link no navegador:<br>
            <a href="${url}" style="color: #1e293b; word-break: break-all;">${url}</a>
          </p>
          ${notes}
        </div>
        <div style="background-color: #f8fafc; padding: 20px; text-align: center; font-size: 13px; color: #64748b; border-top: 1px solid #e2e8f0;">
          <p style="margin: 0;">BMF Lux Brokerage &mdash; Marketplace de Bens de Luxo</p>
        </div>
      </body>
      </html>`;
}
