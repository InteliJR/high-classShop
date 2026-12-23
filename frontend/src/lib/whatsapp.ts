import { toBrazilianLocalPhone } from "../utils/mask";

/**
 * Link wa.me para um telefone salvo. Aceita o número com ou sem +55 (a
 * mesma regra de `formatPhone`, então o link sempre aponta para o número
 * exibido). Retorna `null` para valores que não são telefone brasileiro —
 * melhor não mostrar o botão do que abrir conversa com o número errado.
 */
export function buildWhatsAppHref(phone: string): string | null {
  const local = toBrazilianLocalPhone(phone);
  return local ? `https://wa.me/55${local}` : null;
}
